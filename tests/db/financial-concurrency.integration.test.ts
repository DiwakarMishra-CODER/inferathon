/**
 * DB integration tests (Task G contract): real Postgres, unique store ids per
 * run, rows deleted afterwards. Skipped unless TEST_DATABASE_URL points at a
 * disposable database AND DATABASE_URL points at the same database.
 * Never run these against a shared/production database.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "";
// The operator must point BOTH at the same disposable database (see header);
// require exact equality so a stray prod DATABASE_URL can never run these.
const RUN = Boolean(TEST_URL) && process.env.DATABASE_URL === TEST_URL;

describe.skipIf(!RUN)("financial concurrency (real Postgres)", () => {
  // Dynamic imports: lib/shared/db reads DATABASE_URL at import time.
  let db: typeof import("@/lib/shared/db")["getDb"] extends never ? never : ReturnType<typeof import("@/lib/shared/db")["getDb"]>;
  let promises: typeof import("@/lib/promises");
  let monitor: typeof import("@/lib/monitor");
  const storeId = `st_dbtest_${randomUUID().replace(/-/g, "").slice(0, 10)}` as never;
  const otherStoreId = `st_dbtest_${randomUUID().replace(/-/g, "").slice(0, 10)}` as never;
  const created: string[] = [];

  async function makeStore(id: string) {
    await db.store.create({
      data: {
        id, name: "DB Test", minimumBalanceCents: 5_000_000, tightMarginCents: 1_000_000,
        openingBalanceCents: 10_000_000, openingBalanceOn: "2026-12-03", whatYouSell: "test",
        busySeasons: [], demoRunId: `run_${randomUUID().slice(0, 8)}`, isDemo: true,
      },
    });
    created.push(id);
  }

  beforeAll(async () => {
    const shared = await import("@/lib/shared/db");
    db = shared.getDb();
    promises = await import("@/lib/promises");
    monitor = await import("@/lib/monitor");
    await makeStore(storeId as string);
    await makeStore(otherStoreId as string);
  });

  afterAll(async () => {
    for (const id of created) {
      await db.settlementAllocation.deleteMany({ where: { storeId: id } }).catch(() => {});
      await db.settlement.deleteMany({ where: { storeId: id } }).catch(() => {});
      await db.promiseHistory.deleteMany({ where: { storeId: id } }).catch(() => {});
      await db.promise.deleteMany({ where: { storeId: id } }).catch(() => {});
      await db.monitorRun.deleteMany({ where: { storeId: id } }).catch(() => {});
      await db.store.delete({ where: { id } }).catch(() => {});
    }
  });

  function newPromise(amount = 3_000_000) {
    return promises.createPromise({
      storeId, counterpartyName: "Shubh Vivah Caterers", counterpartyType: "CUSTOMER",
      obligationId: `${storeId}_ord_48000`, obligationType: "ORDER",
      promisedAmountCents: amount as never, promisedDate: "2026-12-05",
    });
  }

  it("narrative: ₹48,000 obligation, ₹30,000 promise, ₹25,000 verified → ₹5,000 left under promise", async () => {
    const promiseId = await newPromise();
    const settlementId = await promises.recordSettlement({
      storeId, amountCents: 2_500_000 as never, method: "UPI",
      transactionRef: `UTR${randomUUID().slice(0, 8)}`, sourceType: "UPI_CALLBACK",
      verified: true, occurredOn: "2026-12-04",
    });
    await promises.allocateSettlement({ storeId, settlementId, allocations: [{ promiseId, amountCents: 2_500_000 as never }] });
    expect(await promises.getOutstanding(promiseId, storeId)).toBe(500_000);
    const row = await db.promise.findUnique({ where: { id: promiseId } });
    expect(row?.status).toBe("PARTIALLY_FULFILLED");
  });

  it("concurrent recordSettlement with same UTR creates exactly one row", async () => {
    const ref = `UTR${randomUUID().slice(0, 8)}`;
    const input = { storeId, amountCents: 1_000_000 as never, method: "UPI" as const, transactionRef: ref, sourceType: "UPI_CALLBACK", verified: true, occurredOn: "2026-12-04" as const };
    const ids = await Promise.all(Array.from({ length: 8 }, () => promises.recordSettlement(input)));
    expect(new Set(ids).size).toBe(1);
    expect(await db.settlement.count({ where: { storeId, transactionRef: ref } })).toBe(1);
  });

  it("concurrent allocateSettlement same pair never double-allocates", async () => {
    const promiseId = await newPromise();
    const settlementId = await promises.recordSettlement({
      storeId, amountCents: 2_500_000 as never, method: "UPI",
      transactionRef: `UTR${randomUUID().slice(0, 8)}`, sourceType: "UPI_CALLBACK", verified: true, occurredOn: "2026-12-04",
    });
    const alloc = { storeId, settlementId, allocations: [{ promiseId, amountCents: 1_000_000 as never }] };
    await Promise.allSettled([promises.allocateSettlement(alloc), promises.allocateSettlement(alloc)]);
    const sum = await db.settlementAllocation.aggregate({ where: { storeId, settlementId, promiseId }, _sum: { amountCents: true } });
    expect(sum._sum.amountCents ?? 0).toBeLessThanOrEqual(1_000_000);
  });

  it("concurrent allocations from two settlements never exceed the promise cap", async () => {
    const promiseId = await newPromise(); // ₹30,000 cap
    const mk = () => promises.recordSettlement({
      storeId, amountCents: 2_500_000 as never, method: "UPI",
      transactionRef: `UTR${randomUUID().slice(0, 8)}`, sourceType: "UPI_CALLBACK", verified: true, occurredOn: "2026-12-04",
    });
    const [a, b] = await Promise.all([mk(), mk()]);
    await Promise.allSettled([
      promises.allocateSettlement({ storeId, settlementId: a, allocations: [{ promiseId, amountCents: 2_500_000 as never }] }),
      promises.allocateSettlement({ storeId, settlementId: b, allocations: [{ promiseId, amountCents: 2_500_000 as never }] }),
    ]);
    const sum = await db.settlementAllocation.aggregate({ where: { storeId, promiseId }, _sum: { amountCents: true } });
    expect(sum._sum.amountCents ?? 0).toBeLessThanOrEqual(3_000_000);
  });

  it("concurrent revisePromise with same version: exactly one wins", async () => {
    const promiseId = await newPromise();
    const attempt = (date: string) => promises.revisePromise({
      promiseId, storeId, expectedVersion: 1, newDate: date as never, reason: "test", revisionType: "DATE_REVISION",
    }).then((v) => v).catch(() => null);
    const results = await Promise.all([attempt("2026-12-06"), attempt("2026-12-07")]);
    expect(results.filter((v) => v === 2)).toHaveLength(1);
    const history = await db.promiseHistory.count({ where: { storeId, promiseId, revisionType: { not: "ORIGINAL" } } });
    expect(history).toBe(1);
  });

  it("concurrent claimLease for same event: exactly one token", async () => {
    const eventId = `evt_${randomUUID().slice(0, 10)}`;
    const tokens = await Promise.all([
      monitor.claimLease(storeId, "run_test", "EVENT", eventId),
      monitor.claimLease(storeId, "run_test", "EVENT", eventId),
      monitor.claimLease(storeId, "run_test", "EVENT", eventId),
    ]);
    expect(tokens.filter(Boolean)).toHaveLength(1);
  });

  it("owner-confirmed outcomes: cash settlement allocates; NOT_SEEN_YET can be confirmed BROKEN", async () => {
    const promiseId = await newPromise();
    const settlementId = await promises.recordSettlement({
      storeId, amountCents: 1_000_000 as never, method: "CASH",
      sourceType: "OWNER_CONFIRMED_CASH", verified: true, occurredOn: "2026-12-03",
    });
    await promises.allocateSettlement({ storeId, settlementId, allocations: [{ promiseId, amountCents: 1_000_000 as never }] });
    expect(await promises.getOutstanding(promiseId, storeId)).toBe(2_000_000);

    const p2 = await newPromise();
    await promises.updatePromiseStatus(p2, storeId, "NOT_SEEN_YET", "monitor sweep");
    await promises.updatePromiseStatus(p2, storeId, "BROKEN", "Owner confirmed not paid");
    const row = await db.promise.findUnique({ where: { id: p2 } });
    expect(row?.status).toBe("BROKEN");
    expect(await db.promiseHistory.count({ where: { storeId, promiseId: p2 } })).toBeGreaterThanOrEqual(3);
  });

  it("cross-store allocation is rejected", async () => {
    const promiseId = await newPromise();
    const settlementId = await promises.recordSettlement({
      storeId, amountCents: 1_000_000 as never, method: "UPI",
      transactionRef: `UTR${randomUUID().slice(0, 8)}`, sourceType: "UPI_CALLBACK", verified: true, occurredOn: "2026-12-04",
    });
    await expect(promises.allocateSettlement({
      storeId: otherStoreId, settlementId, allocations: [{ promiseId, amountCents: 1_000_000 as never }],
    })).rejects.toThrow();
  });
});
