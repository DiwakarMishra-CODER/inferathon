import { describe, it, expect } from "vitest";
import { deduplicatePromises } from "@/lib/forecast";

/**
 * Commitment identity is the Promise.id. Distinct promises for one order are instalments and
 * both count; the same promise listed twice (a stale row and its revision) counts once, and
 * the revision — the later row — wins even when its promised day moved earlier. Rows without
 * ids (seed/test rows) fall back to orderId, last row wins.
 */
describe("Promise double-counting prevention", () => {
  it("counts two instalments for the same order on their own days", () => {
    const promises = [
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-01", amountCents: 2000000 },
      { promiseId: "prm_2", orderId: "ord_1", date: "2026-12-05", amountCents: 2800000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(2);
    expect(result.map((p) => [p.promiseId, p.date, p.amountCents])).toEqual([
      ["prm_1", "2026-12-01", 2000000],
      ["prm_2", "2026-12-05", 2800000],
    ]);
  });

  it("an earlier-dated revision wins over the stale later-dated row for the same promise", () => {
    const promises = [
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-10", amountCents: 4800000 },
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-05", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(1);
    expect(result[0].amountCents).toBe(3000000);
    expect(result[0].date).toBe("2026-12-05");
  });

  it("keeps distinct promises for different orders", () => {
    const promises = [
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-01", amountCents: 4800000 },
      { promiseId: "prm_2", orderId: "ord_2", date: "2026-12-05", amountCents: 1200000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(2);
  });

  it("without ids, seed/test rows fall back to orderId (last row wins)", () => {
    const promises = [
      { orderId: "ord_1", date: "2026-12-01", amountCents: 4800000 },
      { orderId: "ord_1", date: "2026-12-01", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(1);
    expect(result[0].amountCents).toBe(3000000);
  });

  it("caps one order's instalments at what is still owed, earliest first", () => {
    const promises = [
      { promiseId: "prm_1", orderId: "ord_1", date: "2026-12-01", amountCents: 3000000 },
      { promiseId: "prm_2", orderId: "ord_1", date: "2026-12-05", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises, new Map([["ord_1", 4800000]]));
    expect(result.map((p) => p.amountCents)).toEqual([3000000, 1800000]);
  });
});
