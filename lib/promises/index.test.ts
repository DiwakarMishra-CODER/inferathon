import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The db module is replaced with fakes so the DB-touching guards (unverified settlements,
 * the zero-row revision) can be unit-tested without a database, in the same style as the
 * pure planner tests below. The fake transaction client is the same object, so a
 * $transaction callback simply runs against the fakes.
 */
const fakes = vi.hoisted(() => ({
  promiseFindFirst: vi.fn(),
  promiseUpdateMany: vi.fn(),
  promiseHistoryCreate: vi.fn(),
  settlementFindFirst: vi.fn(),
  settlementAllocationCreate: vi.fn(),
  settlementAllocationAggregate: vi.fn(),
}));

vi.mock("@/lib/shared/db", () => {
  const client = {
    promise: { findFirst: fakes.promiseFindFirst, updateMany: fakes.promiseUpdateMany },
    promiseHistory: { create: fakes.promiseHistoryCreate },
    settlement: { findFirst: fakes.settlementFindFirst },
    settlementAllocation: { aggregate: fakes.settlementAllocationAggregate, create: fakes.settlementAllocationCreate },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(client),
  };
  return { getDb: () => client, isDatabaseConfigured: () => true };
});

import { allocateSettlement, getOutstanding, planSettlementAllocations, revisePromise } from "./index";

const C = (n: number) => n as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("planSettlementAllocations (pure caps + idempotency)", () => {
  const base = {
    settlementAmountCents: C(2_500_000),
    existingForSettlement: [],
    priorByPromise: new Map<string, number>(),
    promisedByPromise: new Map<string, number>([["p1", 3_000_000]]),
  };

  it("accepts an allocation within both caps", () => {
    const out = planSettlementAllocations({ ...base, requested: [{ promiseId: "p1", amountCents: C(2_500_000) }] });
    expect(out).toHaveLength(1);
  });

  it("rejects when prior allocations push the promise over its promised amount", () => {
    expect(() =>
      planSettlementAllocations({
        ...base,
        priorByPromise: new Map([["p1", 2_000_000]]),
        requested: [{ promiseId: "p1", amountCents: C(2_000_000) }],
      }),
    ).toThrow(/exceed/i);
  });

  it("rejects when prior allocations push the settlement over its amount", () => {
    expect(() =>
      planSettlementAllocations({
        ...base,
        existingForSettlement: [{ promiseId: "p0", amountCents: 1_000_000 }],
        promisedByPromise: new Map([["p1", 3_000_000], ["p0", 3_000_000]]),
        requested: [{ promiseId: "p1", amountCents: C(2_000_000) }],
      }),
    ).toThrow(/exceed/i);
  });

  it("skips an already-allocated (settlement, promise) pair instead of double-allocating", () => {
    const out = planSettlementAllocations({
      ...base,
      existingForSettlement: [{ promiseId: "p1", amountCents: 2_500_000 }],
      requested: [{ promiseId: "p1", amountCents: C(2_500_000) }],
    });
    expect(out).toHaveLength(0);
  });

  it("skips a pair repeated within the same request", () => {
    const out = planSettlementAllocations({
      ...base,
      requested: [
        { promiseId: "p1", amountCents: C(1_000_000) },
        { promiseId: "p1", amountCents: C(1_000_000) },
      ],
    });
    expect(out).toHaveLength(1);
  });

  it("rejects non-positive amounts", () => {
    expect(() => planSettlementAllocations({ ...base, requested: [{ promiseId: "p1", amountCents: C(0) }] })).toThrow();
  });

  it("rejects an unverified settlement outright", () => {
    expect(() =>
      planSettlementAllocations({ ...base, settlementVerified: false, requested: [{ promiseId: "p1", amountCents: C(1_000_000) }] }),
    ).toThrow(/not verified/i);
  });
});

describe("planSettlementAllocations (per-obligation cap + ownership)", () => {
  const obligationBase = {
    settlementAmountCents: C(6_000_000),
    existingForSettlement: [],
    priorByPromise: new Map<string, number>([["p1", 0], ["p2", 0]]),
    promisedByPromise: new Map<string, number>([["p1", 3_000_000], ["p2", 3_000_000]]),
    priorByObligation: new Map<string, number>([["ord_1", 0]]),
    obligationTotalCents: new Map<string, number>([["ord_1", 4_800_000]]),
    obligationByPromise: new Map<string, string | null>([["p1", "ord_1"], ["p2", "ord_1"]]),
  };

  it("two ₹30,000 promises cannot allocate ₹60,000 against a ₹48,000 order", () => {
    expect(() =>
      planSettlementAllocations({
        ...obligationBase,
        requested: [
          { promiseId: "p1", amountCents: C(3_000_000) },
          { promiseId: "p2", amountCents: C(3_000_000) },
        ],
      }),
    ).toThrow(/exceed obligation/i);
  });

  it("counts verified prior allocations against the obligation cap", () => {
    expect(() =>
      planSettlementAllocations({
        ...obligationBase,
        priorByObligation: new Map([["ord_1", 2_000_000]]),
        requested: [
          { promiseId: "p1", amountCents: C(2_000_000) },
          { promiseId: "p2", amountCents: C(1_000_000) },
        ],
      }),
    ).toThrow(/exceed obligation/i);
  });

  it("fills the obligation from the promise when the allocation names none, and accepts it within the cap", () => {
    const out = planSettlementAllocations({
      ...obligationBase,
      requested: [{ promiseId: "p1", amountCents: C(3_000_000) }],
    });
    expect(out).toHaveLength(1);
  });

  it("rejects an allocation whose obligation is not its promise's obligation", () => {
    expect(() =>
      planSettlementAllocations({
        ...obligationBase,
        requested: [{ promiseId: "p1", obligationId: "ord_other", obligationType: "ORDER", amountCents: C(1_000_000) }],
      }),
    ).toThrow(/does not match/i);
  });
});

describe("allocateSettlement and friends against a fake db", () => {
  it("rejects allocating an unverified settlement and writes nothing", async () => {
    fakes.settlementFindFirst.mockResolvedValue({ id: "set_1", storeId: "st_1", verified: false, amountCents: 1_000_000 });
    await expect(
      allocateSettlement({ storeId: "st_1", settlementId: "set_1", allocations: [{ promiseId: "p1", amountCents: C(500_000) }] }),
    ).rejects.toThrow(/not verified/i);
    expect(fakes.settlementAllocationCreate).not.toHaveBeenCalled();
  });

  it("getOutstanding counts verified allocations only", async () => {
    fakes.promiseFindFirst.mockResolvedValue({ id: "p1", storeId: "st_1", promisedAmountCents: 3_000_000 });
    fakes.settlementAllocationAggregate.mockResolvedValue({ _sum: { amountCents: 1_000_000 } });
    await expect(getOutstanding("p1", "st_1")).resolves.toBe(2_000_000);
    expect(fakes.settlementAllocationAggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ Settlement: { verified: true } }) }),
    );
  });

  it("revisePromise returns null and writes no history when the guarded update lands on zero rows", async () => {
    fakes.promiseFindFirst.mockResolvedValue({ id: "p1", storeId: "st_1", version: 2, promisedAmountCents: 3_000_000, promisedDate: "2026-12-10", status: "OPEN" });
    fakes.promiseUpdateMany.mockResolvedValue({ count: 0 });
    const result = await revisePromise({
      promiseId: "p1",
      storeId: "st_1",
      expectedVersion: 2,
      newDate: "2026-12-12",
      reason: "moved",
      revisionType: "DATE_REVISION",
    });
    expect(result).toBeNull();
    expect(fakes.promiseHistoryCreate).not.toHaveBeenCalled();
  });

  it("revisePromise records history and returns the new version when the update lands", async () => {
    fakes.promiseFindFirst.mockResolvedValue({ id: "p1", storeId: "st_1", version: 2, promisedAmountCents: 3_000_000, promisedDate: "2026-12-10", status: "OPEN" });
    fakes.promiseUpdateMany.mockResolvedValue({ count: 1 });
    const result = await revisePromise({
      promiseId: "p1",
      storeId: "st_1",
      expectedVersion: 2,
      newDate: "2026-12-12",
      reason: "moved",
      revisionType: "DATE_REVISION",
    });
    expect(result).toBe(3);
    expect(fakes.promiseHistoryCreate).toHaveBeenCalledTimes(1);
  });
});
