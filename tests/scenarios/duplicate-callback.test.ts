/* eslint-disable no-restricted-imports */
import { describe, it, expect } from "vitest";
import { handleCallback, simulatePaymentCallback, verifyCallback, normalizeEvent } from "@/lib/upi";
import type { UpiEvent } from "@/lib/upi";

describe("Duplicate callback handling", () => {
  it("records an event once and reports the second as duplicate", async () => {
    const recorded: UpiEvent[] = [];
    const deps = {
      verify: (h: Headers, b: string) => verifyCallback(h, b),
      apply: async (e: UpiEvent) => (recorded.some((r) => r.eventId === e.eventId) ? "duplicate" : (recorded.push(e), "applied")) as "applied" | "duplicate",
    };
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-DUP", amountCents: 56000, outcome: "SUCCESS" });
    expect(await handleCallback(cb, deps)).toEqual({ status: 200, body: { result: "applied" } });
    expect(await handleCallback(cb, deps)).toEqual({ status: 200, body: { result: "duplicate" } });
    expect(recorded).toHaveLength(1);
  });

  it("a bad signature changes nothing", async () => {
    const recorded: UpiEvent[] = [];
    const deps = {
      verify: (h: Headers, b: string) => verifyCallback(h, b),
      apply: async (e: UpiEvent) => (recorded.push(e), "applied") as "applied" | "duplicate",
    };
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-BAD", amountCents: 56000, outcome: "SUCCESS" });
    expect(await handleCallback({ rawBody: cb.rawBody, headers: new Headers({ "x-upi-signature": "0".repeat(64) }) }, deps)).toEqual({ status: 400, body: { result: "bad signature" } });
    expect(recorded).toHaveLength(0);
  });

  it("two failed tries are two distinct events", () => {
    const tries = [1, 2].map((attempt) =>
      normalizeEvent(JSON.parse(simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-FAIL", amountCents: 97500, outcome: "FAILED", attempt }).rawBody))!,
    );
    expect(tries.map((e) => e.kind)).toEqual(["PAYMENT_FAILED", "PAYMENT_FAILED"]);
    expect(tries[0].eventId).not.toBe(tries[1].eventId);
  });
});
