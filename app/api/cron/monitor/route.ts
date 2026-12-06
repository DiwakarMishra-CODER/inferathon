import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { getEnv } from "@/lib/shared/env";
import { todayForStore } from "@/lib/shared/clock";
import { claimLease, releaseLease, failRun, sweepStore } from "@/lib/monitor";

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

  for (const store of stores) {
    const today = await todayForStore(db, store.id);
    const token = await claimLease(store.id, store.demoRunId, "SCHEDULED", null, db);
    if (!token) {
      results.push({ storeId: store.id, skipped: true, reason: "lease not acquired" });
      continue;
    }
    try {
      const summary = await sweepStore(store.id, today, db);
      await releaseLease(token, db);
      results.push(summary);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await failRun(token, message, db);
      results.push({ storeId: store.id, error: message });
    }
  }

  return NextResponse.json({ ok: true, stores: stores.length, results }, { headers: { "Cache-Control": "no-store" } });
}
