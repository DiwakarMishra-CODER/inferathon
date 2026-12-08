import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { IsoDate, StoreId } from "@/types";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";
import { getPromises, getOutstanding } from "@/lib/promises";

/**
 * lib/monitor: autonomous monitoring infrastructure.
 *
 * - Leases: compare-and-swap lease claims so two workers can't run the same sweep.
 * - Sweeps: per-store promise verification.
 *
 * Public API: claimLease, renewLease, releaseLease, failRun, sweepStore, verifyPromise
 * (each also has a `...With(db, ...)` variant for tests and injected clients).
 */

export const LEASE_DURATION_MS = 30_000;

export type MonitorRunType = "SCHEDULED" | "EVENT";
export type MonitorRunStatus = "STARTED" | "DONE" | "FAILED";

export interface SweepSummary {
  storeId: StoreId;
  today: IsoDate;
  checked: number;
  transitioned: number;
  transitionedIds: string[];
}

// ---------------------------------------------------------------------------
// Argument helpers (db may be injected as first or last argument)
// ---------------------------------------------------------------------------

function isDb(x: unknown): x is PrismaClient {
  return !!x && typeof x === "object" && typeof (x as { $transaction?: unknown }).$transaction === "function";
}

function parseDb(args: unknown[]): { db?: PrismaClient; rest: unknown[] } {
  const rest = [...args];
  let db: PrismaClient | undefined;
  if (rest.length > 0 && isDb(rest[0])) db = rest.shift() as PrismaClient;
  if (rest.length > 0 && isDb(rest[rest.length - 1])) db = rest.pop() as PrismaClient;
  return { db, rest };
}

function resolveDb(db?: PrismaClient): PrismaClient | undefined {
  if (db) return db;
  if (isDatabaseConfigured()) return getDb();
  return undefined;
}

function normRunType(x: unknown): MonitorRunType {
  return String(x ?? "SCHEDULED").toUpperCase() === "EVENT" ? "EVENT" : "SCHEDULED";
}

// ---------------------------------------------------------------------------
// Leases
// ---------------------------------------------------------------------------

export async function claimLease(...args: unknown[]): Promise<string | null> {
  const { db: dbArg, rest } = parseDb(args);
  const [storeId, demoRunId, runType, eventId] = rest;
  const db = resolveDb(dbArg);
  if (!db) return null;
  return claimLeaseWith(db, storeId as StoreId, String(demoRunId ?? ""), runType, (eventId ?? null) as string | null);
}

export async function claimLeaseWith(
  db: PrismaClient,
  storeId: StoreId,
  demoRunId: string,
  runType: unknown,
  eventId: string | null = null,
): Promise<string | null> {
  const normalized: MonitorRunType = normRunType(runType);
  const now = realNow();
  const workerId = crypto.randomUUID();
  const leaseToken = crypto.randomUUID();
  const leaseExpiry = new Date(now.getTime() + LEASE_DURATION_MS);
  const eventIdVal = eventId ?? null;

  // Find an existing run for dedup.
  let existing: Awaited<ReturnType<typeof db.monitorRun.findFirst>> = null;

  if (normalized === "EVENT" && eventIdVal != null) {
    existing = await db.monitorRun.findFirst({ where: { storeId, eventId: eventIdVal } });
  } else {
    existing = await db.monitorRun.findFirst({
      where: { storeId, demoRunId, runType: "SCHEDULED" },
      orderBy: { startedAt: "desc" },
    });
    // Only treat as the same sweep if it happened recently (daily dedup).
    if (existing) {
      const ageMs = now.getTime() - new Date(existing.startedAt).getTime();
      if (ageMs > 23 * 60 * 60 * 1000) existing = null;
    }
  }

  if (existing) {
    if (existing.status === "DONE") return null;
    if (existing.leaseToken && existing.leaseExpiry && new Date(existing.leaseExpiry).getTime() >= now.getTime()) {
      return null; // active lease
    }
    // Compare-and-swap on the lease token.
    const res = await db.monitorRun.updateMany({
      where: { id: existing.id, leaseToken: existing.leaseToken ?? null },
      data: {
        status: "STARTED",
        leaseToken,
        leaseExpiry,
        workerId,
        startedAt: now,
        completedAt: null,
        error: null,
        retryCount: (existing.retryCount ?? 0) + 1,
      },
    });
    if (res.count === 0) return null;
    return leaseToken;
  }

  try {
    await db.monitorRun.create({
      data: {
        id: crypto.randomUUID(),
        storeId,
        demoRunId,
        runType: normalized,
        eventId: eventIdVal,
        status: "STARTED",
        leaseToken,
        leaseExpiry,
        workerId,
        retryCount: 0,
        startedAt: now,
      },
    });
    return leaseToken;
  } catch {
    return null;
  }
}

export async function renewLease(...args: unknown[]): Promise<boolean> {
  const { db: dbArg, rest } = parseDb(args);
  const [leaseToken] = rest;
  const db = resolveDb(dbArg);
  if (!db || !leaseToken) return false;
  return renewLeaseWith(db, String(leaseToken));
}

export async function renewLeaseWith(db: PrismaClient, leaseToken: string): Promise<boolean> {
  const run = await db.monitorRun.findFirst({ where: { leaseToken } });
  if (!run) return false;
  const res = await db.monitorRun.updateMany({
    where: { id: run.id, leaseToken },
    data: { leaseExpiry: new Date(realNow().getTime() + LEASE_DURATION_MS) },
  });
  return res.count > 0;
}

/**
 * A lease heartbeat: renews the lease every `intervalMs` (default 10s, a third of the 30s lease) while long
 * work runs, and records the first renewal failure in `lost`/`reason`. The caller checks between steps and
 * aborts remaining work when `lost` is set, and always calls `stop()` in a finally. This is the smallest
 * correct place for both lease-claiming paths: the cron route uses it around its 60s budget, and the
 * event-trigger path (lib/monitor/trigger.ts, not edited here) can adopt the same helper around its sweep.
 */
export interface LeaseHeartbeat {
  readonly lost: boolean;
  readonly reason: string | null;
  stop(): void;
}

export function startLeaseHeartbeat(leaseToken: string, db?: PrismaClient, intervalMs = 10_000): LeaseHeartbeat {
  const state = { lost: false, reason: null as string | null };
  const timer = setInterval(() => {
    const client = resolveDb(db);
    if (!client) return;
    renewLeaseWith(client, leaseToken)
      .then((ok) => {
        if (!ok && !state.lost) {
          state.lost = true;
          state.reason = "Lease renewal failed; another worker may have taken over.";
        }
      })
      .catch(() => {
        if (!state.lost) {
          state.lost = true;
          state.reason = "Lease renewal errored; stopping before the lease expires.";
        }
      });
  }, intervalMs);
  // A heartbeat must never keep a serverless function alive on its own.
  timer.unref?.();
  let stopped = false;
  return {
    get lost() {
      return state.lost;
    },
    get reason() {
      return state.reason;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
  };
}

export async function releaseLease(...args: unknown[]): Promise<boolean> {
  const { db: dbArg, rest } = parseDb(args);
  const [leaseToken] = rest;
  const db = resolveDb(dbArg);
  if (!db || !leaseToken) return false;
  return releaseLeaseWith(db, String(leaseToken));
}

export async function releaseLeaseWith(db: PrismaClient, leaseToken: string): Promise<boolean> {
  const res = await db.monitorRun.updateMany({
    where: { leaseToken },
    data: { status: "DONE", completedAt: realNow() },
  });
  return res.count > 0;
}

export async function failRun(...args: unknown[]): Promise<boolean> {
  const { db: dbArg, rest } = parseDb(args);
  // failRun(leaseToken, error) but db may be first/last
  const [leaseToken, error] = rest;
  const db = resolveDb(dbArg);
  if (!db || !leaseToken) return false;
  return failRunWith(db, String(leaseToken), error);
}

export async function failRunWith(db: PrismaClient, leaseToken: string, error: unknown): Promise<boolean> {
  const res = await db.monitorRun.updateMany({
    where: { leaseToken },
    data: { status: "FAILED", completedAt: realNow(), error: String(error ?? "") },
  });
  return res.count > 0;
}

// ---------------------------------------------------------------------------
// Promise verification
// ---------------------------------------------------------------------------

export async function verifyPromise(...args: unknown[]): Promise<boolean> {
  const { db: dbArg, rest } = parseDb(args);
  const [promiseId, storeId, today] = rest;
  const db = resolveDb(dbArg);
  if (!db) return false;
  return verifyPromiseWith(db, String(promiseId), storeId as StoreId, String(today) as IsoDate);
}

export async function verifyPromiseWith(
  db: PrismaClient,
  promiseId: string,
  storeId: StoreId,
  today: IsoDate,
): Promise<boolean> {
  // Load promise.
  let p: {
    id: string;
    storeId: string;
    promisedAmountCents: number;
    promisedDate: string;
    status: string;
    version?: number;
  } | null = null;

  if (db.promise && typeof db.promise.findFirst === "function") {
    p = (await db.promise.findFirst({ where: { id: promiseId, storeId } })) as typeof p;
  } else {
    const list = await getPromises(storeId);
    const found = list.find((x) => x.id === promiseId);
    if (found) p = { id: found.id, storeId: found.storeId, promisedAmountCents: found.promisedAmountCents, promisedDate: found.promisedDate, status: found.status, version: found.version };
  }

  if (!p) return false;
  if (p.promisedDate >= today) return false;
  // An overdue promise still waiting on money: OPEN (nothing allocated yet) or PARTIALLY_FULFILLED (some
  // allocated, the rest overdue). A partially fulfilled promise used to vanish here: its allocations made
  // "payment found" true forever, so it was never marked missed even though money was still owed.
  if (p.status !== "OPEN" && p.status !== "PARTIALLY_FULFILLED") return false;

  // How much is still owed? Allocated cents if the client can sum them; when only a count is available, an
  // allocation on an OPEN promise still counts as found (as before), and a PARTIALLY_FULFILLED promise with
  // an unknown remainder is left alone rather than guessed at.
  // Only VERIFIED settlements count as money found: an unverified allocation is not yet proof of payment, so it
  // must not stop an overdue promise being marked missed (or shrink what is still owed).
  let allocatedCents: number | null = null;
  if (db.settlementAllocation && typeof db.settlementAllocation.aggregate === "function") {
    const res = await db.settlementAllocation.aggregate({ where: { promiseId, storeId, Settlement: { verified: true } }, _sum: { amountCents: true } });
    allocatedCents = res?._sum?.amountCents ?? 0;
  } else if (db.settlementAllocation && typeof db.settlementAllocation.findMany === "function") {
    const rows = await db.settlementAllocation.findMany({ where: { promiseId, storeId, Settlement: { verified: true } } });
    const verifiedRows = Array.isArray(rows) ? rows.filter((r) => (r as { Settlement?: { verified?: unknown } }).Settlement?.verified !== false) : rows;
    if (Array.isArray(verifiedRows) && verifiedRows.every((r) => typeof (r as { amountCents?: unknown }).amountCents === "number")) {
      allocatedCents = verifiedRows.reduce((sum, r) => sum + ((r as { amountCents: number }).amountCents ?? 0), 0);
    } else if (Array.isArray(verifiedRows) && verifiedRows.length > 0) {
      allocatedCents = p.status === "PARTIALLY_FULFILLED" ? null : p.promisedAmountCents;
    } else {
      allocatedCents = 0;
    }
  } else if (db.settlementAllocation && typeof db.settlementAllocation.count === "function") {
    // A bare count cannot tell verified from unverified money, so any allocation leaves the remainder unknown
    // (fail closed: leave the promise alone) rather than guessing it was covered.
    const c = await db.settlementAllocation.count({ where: { promiseId, storeId } });
    allocatedCents = c > 0 ? null : 0;
  } else {
    try {
      const outstanding = await getOutstanding(promiseId, storeId);
      allocatedCents = p.promisedAmountCents - outstanding;
    } catch {
      allocatedCents = null;
    }
  }

  if (allocatedCents === null) return false;
  if (p.promisedAmountCents - allocatedCents <= 0) return false;

  // Transition to NOT_SEEN_YET, guarded by the version loaded above: if the promise changed since the load
  // (a settlement landed, the owner edited it), this writes nothing and records no history. Allocations are
  // kept either way; only the status moves. The guarded update and its history row are ONE transaction: if the
  // history write fails, the transition rolls back with it (a missed deadline with no history is not a
  // transition at all), and this returns false instead of swallowing the failure.
  const historyData = () => ({
    id: `${promiseId}_mon_${crypto.randomUUID().slice(0, 8)}`,
    promiseId,
    storeId,
    revisionType: "MISSED_DEADLINE" as const,
    previousAmountCents: p.promisedAmountCents,
    newAmountCents: p.promisedAmountCents,
    previousDate: p.promisedDate,
    newDate: p.promisedDate,
    reason: "Overdue: no payment found by monitor",
    evidence: null,
  });

  if (db.promise?.updateMany && typeof db.promise.updateMany === "function" && typeof db.$transaction === "function") {
    const applyTransition = async (tx: Prisma.TransactionClient): Promise<boolean> => {
      const res = await tx.promise.updateMany({
        where: { id: promiseId, storeId, status: { in: ["OPEN", "PARTIALLY_FULFILLED"] }, ...(p.version !== undefined ? { version: p.version } : {}) },
        data: { status: "NOT_SEEN_YET", version: { increment: 1 }, updatedAt: realNow() },
      });
      if ((res?.count ?? 0) !== 1) return false;
      if (tx.promiseHistory && typeof tx.promiseHistory.create === "function") {
        await tx.promiseHistory.create({ data: historyData() });
      }
      return true;
    };
    try {
      return await db.$transaction(applyTransition);
    } catch {
      return false;
    }
  }

  // Clients without an interactive transaction (test fakes): still no success-swallow - a history failure
  // fails the transition here too, even though the earlier write cannot be rolled back on such a client.
  let updatedCount = 0;
  if (db.promise && typeof db.promise.updateMany === "function") {
    const res = await db.promise.updateMany({
      where: { id: promiseId, storeId, status: { in: ["OPEN", "PARTIALLY_FULFILLED"] }, ...(p.version !== undefined ? { version: p.version } : {}) },
      data: { status: "NOT_SEEN_YET", version: { increment: 1 }, updatedAt: realNow() },
    });
    updatedCount = res?.count ?? 0;
  } else if (db.promise && typeof db.promise.update === "function") {
    await db.promise.update({
      where: { id: promiseId },
      data: { status: "NOT_SEEN_YET", version: { increment: 1 }, updatedAt: realNow() },
    });
    updatedCount = 1;
  }
  if (updatedCount !== 1) return false;

  if (db.promiseHistory && typeof db.promiseHistory.create === "function") {
    try {
      await db.promiseHistory.create({ data: historyData() });
    } catch {
      return false;
    }
  }

  return true;
}

export async function sweepStore(...args: unknown[]): Promise<SweepSummary> {
  const { db: dbArg, rest } = parseDb(args);
  const [storeId, today] = rest;
  const db = resolveDb(dbArg);
  const sid = storeId as StoreId;
  const t = String(today) as IsoDate;

  if (!db) {
    return { storeId: sid, today: t, checked: 0, transitioned: 0, transitionedIds: [] };
  }

  let rows: { id: string }[] = [];
  if (db.promise && typeof db.promise.findMany === "function") {
    rows = (await db.promise.findMany({ where: { storeId: sid } })) as { id: string }[];
  } else {
    const list = await getPromises(sid);
    rows = list.map((x) => ({ id: x.id }));
  }

  const transitionedIds: string[] = [];
  let transitioned = 0;
  for (const row of rows) {
    const did = await verifyPromiseWith(db, row.id, sid, t);
    if (did) {
      transitioned += 1;
      transitionedIds.push(row.id);
    }
  }

  return { storeId: sid, today: t, checked: rows.length, transitioned, transitionedIds };
}

export async function sweepStoreWith(db: PrismaClient, storeId: StoreId, today: IsoDate): Promise<SweepSummary> {
  return sweepStore(db, storeId, today);
}

export { triggerMonitor } from "./trigger";
