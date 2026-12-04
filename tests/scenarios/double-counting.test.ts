import { describe, it, expect } from "vitest";
import { deduplicatePromises } from "@/lib/forecast";

describe("Promise double-counting prevention", () => {
  it("deduplicates two promises for the same order", () => {
    const promises = [
      { orderId: "ord_1", date: "2026-12-01", amountCents: 4800000 },
      { orderId: "ord_1", date: "2026-12-05", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(1);
    expect(result[0].amountCents).toBe(3000000);
    expect(result[0].date).toBe("2026-12-05");
  });

  it("keeps distinct promises for different orders", () => {
    const promises = [
      { orderId: "ord_1", date: "2026-12-01", amountCents: 4800000 },
      { orderId: "ord_2", date: "2026-12-05", amountCents: 1200000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(2);
  });

  it("keeps the latest when dates are equal", () => {
    const promises = [
      { orderId: "ord_1", date: "2026-12-01", amountCents: 4800000 },
      { orderId: "ord_1", date: "2026-12-01", amountCents: 3000000 },
    ];
    const result = deduplicatePromises(promises);
    expect(result).toHaveLength(1);
    expect(result[0].amountCents).toBe(3000000);
  });
});