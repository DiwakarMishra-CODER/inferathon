import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { DemoStoreStatus, StoreId } from "@/types";
import { STORE_TIME_ZONE, today } from "@/lib/shared/clock";
import { addDays } from "@/lib/shared/dates";
import { getEnv } from "@/lib/shared/env";
import { LOCAL_STORE_ID } from "@/lib/shared/visitor";
import { buildDemoSeed, type DemoSeed } from "./seed";

/** Database operations for per-visitor demo copies. Every function takes the Prisma client. */

type Tx = Prisma.TransactionClient;

export function newDemoRunId(): string {
  return `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
}

async function writeSeed(tx: Tx, seed: DemoSeed): Promise<void> {
  await tx.store.create({ data: seed.store });
  await tx.product.createMany({ data: seed.products });
  await tx.customer.createMany({ data: seed.customers });
  await tx.payee.createMany({ data: seed.payees });
  await tx.order.createMany({ data: seed.orders });
  await tx.orderItem.createMany({ data: seed.orderItems });
  await tx.ledgerEntry.createMany({ data: seed.ledgerEntries });
  await tx.due.createMany({ data: seed.dues });
  await tx.goal.createMany({ data: seed.goals });
  await tx.teamRequest.createMany({ data: seed.requests });
}

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

/** Delete this store's copy (everything cascades) and write a fresh one with a new demo run id. */
export async function resetStoreWith(db: PrismaClient, storeId: StoreId): Promise<string> {
  const existing = await db.store.findUnique({
    where: { id: storeId },
    select: { isDemo: true },
  });
  if (existing && !existing.isDemo) {
    throw new Error(`Store ${storeId} is a real merchant store and cannot be reset as a demo.`);
  }

  const runId = newDemoRunId();
  const seed = buildDemoSeed(storeId, today(), runId);
  await db.$transaction(async (tx) => {
    await tx.store.deleteMany({ where: { id: storeId } });
    await writeSeed(tx, seed);
  }, TX_OPTIONS);
  return runId;
}

/** Initialize a clean real merchant store with real parameters and 0 sample data */
export async function createRealMerchantStoreWith(
  db: PrismaClient,
  storeId: StoreId,
  config: {
    name: string;
    whatYouSell: string;
    openingBalanceCents: number;
    minimumBalanceCents: number;
    tightMarginCents?: number;
    timezone?: string;
  }
): Promise<string> {
  const runId = newDemoRunId();
  await db.$transaction(async (tx) => {
    await tx.store.deleteMany({ where: { id: storeId } });
    await tx.store.create({
      data: {
        id: storeId,
        name: config.name,
        currency: "INR",
        timezone: config.timezone ?? STORE_TIME_ZONE,
        minimumBalanceCents: config.minimumBalanceCents,
        tightMarginCents: config.tightMarginCents ?? Math.round(config.minimumBalanceCents * 0.5),
        openingBalanceCents: config.openingBalanceCents,
        openingBalanceOn: today(),
        demoDate: today(),
        whatYouSell: config.whatYouSell,
        supplierPaymentMethod: "UPI",
        busySeasons: [],
        demoRunId: runId,
        isDemo: false,
      },
    });
  }, TX_OPTIONS);
  return runId;
}

/** Create the visitor's copy if it does not exist yet; otherwise just note the visit. */
export async function ensureStoreWith(db: PrismaClient, storeId: StoreId): Promise<"created" | "existing"> {
  const touched = await db.store.updateMany({ where: { id: storeId }, data: { lastSeenAt: new Date() } });
  if (touched.count > 0) return "existing";
  try {
    const seed = buildDemoSeed(storeId, today(), newDemoRunId());
    await db.$transaction((tx) => writeSeed(tx, seed), TX_OPTIONS);
    return "created";
  } catch (error) {
    // Two requests from the same new visitor can race; the loser finds the copy already there.
    const exists = await db.store.count({ where: { id: storeId } });
    if (exists > 0) return "existing";
    throw error;
  }
}

/** Wipe every copy and recreate the local one. Used by `npm run db:reset`. */
export async function resetAllStoresWith(db: PrismaClient): Promise<{ deleted: number; runId: string }> {
  const { count } = await db.store.deleteMany({ where: { isDemo: true } });
  const runId = await resetStoreWith(db, LOCAL_STORE_ID);
  return { deleted: count, runId };
}

/** Delete copies nobody has opened for `idleDays` days (keeps the database small). */
export async function cleanupIdleStoresWith(db: PrismaClient, idleDays = 7): Promise<number> {
  const cutoff = new Date(Date.now() - idleDays * 86_400_000);
  const { count } = await db.store.deleteMany({ where: { isDemo: true, lastSeenAt: { lt: cutoff }, id: { not: LOCAL_STORE_ID } } });
  return count;
}

/** Read a store's per-visitor business date (memory-db friendly). */
export async function todayForStoreWith(db: PrismaClient, storeId: StoreId): Promise<string> {
  const store = await db.store.findUnique({ where: { id: storeId }, select: { demoDate: true } });
  return (store as { demoDate?: string } | null)?.demoDate ?? getEnv().DEMO_TODAY;
}

/** Advance a store's per-visitor business date by one day (memory-db friendly). */
export async function advanceStoreDateWith(db: PrismaClient, storeId: StoreId): Promise<string> {
  const current = await todayForStoreWith(db, storeId);
  const next = addDays(current, 1);
  await db.store.updateMany({ where: { id: storeId }, data: { demoDate: next } });
  try {
    const { triggerMonitor } = await import("@/lib/monitor/trigger");
    await triggerMonitor(storeId);
  } catch {
    // monitoring is best-effort; the date already advanced
  }
  return next;
}

export async function getStoreStatusWith(db: PrismaClient, storeId: StoreId): Promise<DemoStoreStatus> {
  const store = await db.store.findUnique({
    where: { id: storeId },
    select: {
      demoRunId: true,
      createdAt: true,
      lastResetAt: true,
      _count: { select: { products: true, orders: true, ledgerEntries: true, dues: true } },
    },
  });
  if (!store) {
    return { storeId, exists: false, demoRunId: null, createdAt: null, lastResetAt: null, counts: { products: 0, orders: 0, ledgerEntries: 0, dues: 0 } };
  }
  return {
    storeId,
    exists: true,
    demoRunId: store.demoRunId,
    createdAt: store.createdAt.toISOString(),
    lastResetAt: store.lastResetAt.toISOString(),
    counts: store._count,
  };
}
