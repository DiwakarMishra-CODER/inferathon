/* eslint-disable no-restricted-imports */
import { describe, it, expect } from "vitest";
import { normalizeEvent, handleCallback, simulatePaymentCallback, verifyCallback } from "@/lib/upi";
import type { UpiEvent } from "@/lib/upi";

describe("Partial payment received", () => {
  it("normalizes a payment-success event carrying a partial amount", () => {
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-PART", amountCents: 2700000, outcome: "SUCCESS" });
    const event = normalizeEvent(JSON.parse(cb.rawBody));
    expect(event).toMatchObject({ kind: "PAYMENT_SUCCESS", payment: { grossCents: 2700000, feeCents: 0, netCents: 2700000 } });
  });

  it("a partial payment callback is applied once", async () => {
    const recorded: UpiEvent[] = [];
    const deps = {
      verify: (h: Headers, b: string) => verifyCallback(h, b),
      apply: async (e: UpiEvent) => (recorded.some((r) => r.eventId === e.eventId) ? "duplicate" : (recorded.push(e), "applied")) as "applied" | "duplicate",
    };
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-PART2", amountCents: 2700000, outcome: "SUCCESS" });
    expect(await handleCallback(cb, deps)).toEqual({ status: 200, body: { result: "applied" } });
    expect(recorded).toHaveLength(1);
  });
});
