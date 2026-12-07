import { describe, expect, it } from "vitest";
import { planSettlementAllocations } from "@/lib/promises";

/**
 * The allocation caps behind allocateSettlement, at the pure planning level (the same planner the
 * writer runs before its transaction; the transaction re-checks the caps against freshly read sums).
 * Canonical case: a ₹48,000 obligation, a ₹30,000 promise commitment and a verified ₹25,000 receipt.
 */
describe("settlement allocation caps", () => {
  it("allows the canonical ₹25,000 allocation against a ₹30,000 promise from a ₹25,000 settlement", () => {
    const effective = planSettlementAllocations({
      settlementAmountCents: 2_500_000,
      existingForSettlement: [],
      priorByPromise: new Map([["prm_1", 0]]),
      promisedByPromise: new Map([["prm_1", 3_000_000]]),
      requested: [{ promiseId: "prm_1", amountCents: 2_500_000 }],
    });
    expect(effective).toEqual([{ promiseId: "prm_1", amountCents: 2_500_000 }]);
  });

  it("counts prior allocations against the settlement cap, not just this request", () => {
    expect(() =>
      planSettlementAllocations({
        settlementAmountCents: 2_500_000,
        existingForSettlement: [{ promiseId: "prm_other", amountCents: 2_000_000 }],
        priorByPromise: new Map([["prm_1", 0]]),
        promisedByPromise: new Map([["prm_1", 3_000_000]]),
        requested: [{ promiseId: "prm_1", amountCents: 1_000_000 }],
      }),
    ).toThrow("exceed settlement amount");
  });

  it("counts prior allocations against the promise cap", () => {
    expect(() =>
      planSettlementAllocations({
        settlementAmountCents: 2_500_000,
        existingForSettlement: [],
        priorByPromise: new Map([["prm_1", 2_500_000]]),
        promisedByPromise: new Map([["prm_1", 3_000_000]]),
        requested: [{ promiseId: "prm_1", amountCents: 1_000_000 }],
      }),
    ).toThrow("exceed promise amount");
  });

  it("skips a settlement-to-promise pair that already has an allocation instead of double-allocating", () => {
    const effective = planSettlementAllocations({
      settlementAmountCents: 2_500_000,
      existingForSettlement: [{ promiseId: "prm_1", amountCents: 2_500_000 }],
      priorByPromise: new Map([["prm_1", 2_500_000]]),
      promisedByPromise: new Map([["prm_1", 3_000_000]]),
      requested: [{ promiseId: "prm_1", amountCents: 2_500_000 }],
    });
    expect(effective).toEqual([]);
  });

  it("skips the second occurrence of a pair repeated within one request", () => {
    const effective = planSettlementAllocations({
      settlementAmountCents: 2_500_000,
      existingForSettlement: [],
      priorByPromise: new Map([["prm_1", 0]]),
      promisedByPromise: new Map([["prm_1", 3_000_000]]),
      requested: [
        { promiseId: "prm_1", amountCents: 2_500_000 },
        { promiseId: "prm_1", amountCents: 2_500_000 },
      ],
    });
    expect(effective).toEqual([{ promiseId: "prm_1", amountCents: 2_500_000 }]);
  });

  it("rejects zero and fractional allocation amounts", () => {
    for (const amountCents of [0, -500, 1.5]) {
      expect(() =>
        planSettlementAllocations({
          settlementAmountCents: 2_500_000,
          existingForSettlement: [],
          priorByPromise: new Map(),
          promisedByPromise: new Map(),
          requested: [{ promiseId: "prm_1", amountCents }],
        }),
      ).toThrow("positive whole cents");
    }
  });
});
