import { describe, expect, it } from "vitest";
import { planSettlementAllocations } from "./index";

const C = (n: number) => n as never;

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
});
