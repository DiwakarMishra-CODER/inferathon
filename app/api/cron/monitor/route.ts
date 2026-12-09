import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { getEnv } from "@/lib/shared/env";
import { todayForStore } from "@/lib/shared/clock";
import { claimLease, releaseLease, failRun, sweepStore, startLeaseHeartbeat } from "@/lib/monitor";
import { expireStaleRecoveryActions, replan } from "@/lib/recovery";
import { cleanupIdleStores } from "@/lib/demo";

/** The daily check goes through every copy of the shop: more than a host's default limit allows. */
export const maxDuration = 60;

export const dynamic = "force-dynamic";

function authorized(request: Request): boolean {
  const secret = getEnv().CRON_SECRET;
  if (!secret) return false;
  const fromHeader = request.headers.get("x-cron-secret");
  const fromAuth = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const provided = fromHeader ?? fromAuth ?? "";
  if (provided.length !== secret.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(secret));
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ok: true, stores: 0, results: [] }, { headers: { "Cache-Control": "no-store" } });
  }

  const db = getDb();
  const stores = await db.store.findMany({ select: { id: true, demoRunId: true } });
  const results: unknown[] = [];

  // Stale supplier asks expire here; a store whose asks expired replans so its options drop the dead ask.
  // Best-effort throughout: expiry or replanning trouble never fails the sweep or the cron.
  const expireAndReplan = async (storeId: string): Promise<number> => {
    try {
      const expired = await expireStaleRecoveryActions(storeId);
      if (expired > 0) await replan(storeId, "cron-expiry");
      return expired;
    } catch {
      return 0;
    }
  };

  for (const store of stores) {
    const today = await todayForStore(db, store.id);
    const token = await claimLease(store.id, store.demoRunId, "SCHEDULED", null, db);
    if (!token) {
      await expireAndReplan(store.id);
      results.push({ storeId: store.id, skipped: true, reason: "lease not acquired" });
      continue;
    }
    // The lease lasts 30s but this route may run for 60s across many stores: heartbeat it while the sweep,
    // expiry and any replan run, and abort the remaining work for this store if a renewal fails (another
    // worker may hold the lease now, so releasing or failing this token would be wrong).
    const heartbeat = startLeaseHeartbeat(token, db);
    try {
      const summary = await sweepStore(store.id, today, db);
      if (heartbeat.lost) {
        console.error(`[cron/monitor] ${store.id}: ${heartbeat.reason}`);
        results.push({ storeId: store.id, aborted: true, reason: heartbeat.reason });
        continue;
      }
      const expiredRecoveryActions = await expireAndReplan(store.id);
      if (heartbeat.lost) {
        console.error(`[cron/monitor] ${store.id}: ${heartbeat.reason}`);
        results.push({ storeId: store.id, aborted: true, reason: heartbeat.reason });
        continue;
      }
      await releaseLease(token, db);
      results.push({ ...summary, expiredRecoveryActions });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await failRun(token, message, db);
      results.push({ storeId: store.id, error: message });
    } finally {
      heartbeat.stop();
    }
  }

  // Idle demo copies pile up without bound; tidy them here so the cron never fails because of it. Two idle days, not
  // seven: each copy is about 0.8 MB, and every first visit (a judge in a private window, a link preview) makes one.
  // A visitor whose copy was tidied away gets a fresh one on their next visit.
  try {
    await cleanupIdleStores(2);
  } catch {
    // best-effort housekeeping; the sweep above already reported
  }

  return NextResponse.json({ ok: true, stores: stores.length, results }, { headers: { "Cache-Control": "no-store" } });
}
