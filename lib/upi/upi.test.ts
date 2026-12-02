import { describe, expect, it } from "vitest";
import {
  createPaymentRequest,
  fromUpiAmount,
  handleCallback,
  isSimulatedUpiId,
  normalizeEvent,
  payToUpiId,
  refundPayment,
  shopUpiId,
  signCallback,
  simulatePaymentCallback,
  simulateRefundCallback,
  toUpiAmount,
  verifyCallback,
  type UpiEvent,
} from "@/lib/upi";

const KEY = "run_a:SEND_REMINDER:st_x_ord_1090:1";
const request = () => createPaymentRequest({ storeId: "st_x", orderId: "st_x_ord_1090", orderNumber: 1090, amountCents: 48_000_00, shopName: "Chashni Sweets", idempotencyKey: KEY });

describe("the simulated UPI gateway", () => {
  it("writes amounts the way UPI links do, both ways", () => {
    expect([toUpiAmount(48_000_00), toUpiAmount(499_50), toUpiAmount(5)]).toEqual(["48000.00", "499.50", "0.05"]);
    expect([fromUpiAmount("48000.00"), fromUpiAmount("499.5"), fromUpiAmount("12")]).toEqual([48_000_00, 499_50, 12_00]);
    expect(() => toUpiAmount(0)).toThrow();
    expect(() => fromUpiAmount("1,000")).toThrow();
  });

  it("makes a payment link with the amount fixed, and the same link for the same request", async () => {
    const r = await request();
    expect(r).toMatchObject({ status: "CREATED", payUrl: `http://localhost:3000/store/pay/${r.id}` });
    expect(r.id).toMatch(/^SIM-UPI-[0-9A-F]{10}$/);
    expect(r.intentUri).toBe(`upi://pay?pa=chashni.sweets%40sim&pn=Chashni+Sweets&am=48000.00&cu=INR&tn=Order+%231090&tr=${r.id}`);
    expect((await request()).id).toBe(r.id);
    const other = await createPaymentRequest({ storeId: "st_x", orderId: "st_x_ord_1090", orderNumber: 1090, amountCents: 48_000_00, shopName: "Chashni Sweets", idempotencyKey: `${KEY}2` });
    expect(other.id).not.toBe(r.id);
  });

  it("only ever pays a simulated UPI ID, and gives the same payment back for the same key", async () => {
    expect([isSimulatedUpiId("doodhwala.dairy@sim"), isSimulatedUpiId("someone@okhdfcbank"), isSimulatedUpiId("@sim")]).toEqual([true, false, false]);
    expect(shopUpiId("Chashni Sweets")).toBe("chashni.sweets@sim");
    const pay = { upiId: "doodhwala.dairy@sim", amountCents: 60_000_00, note: "Milk bill", idempotencyKey: "run_a:PAY_SUPPLIER:milk:1" };
    const first = await payToUpiId(pay);
    expect(first.utr).toMatch(/^\d{12}$/);
    expect(await payToUpiId(pay)).toEqual(first);
    await expect(payToUpiId({ ...pay, upiId: "real.person@okaxis" })).rejects.toThrow("isn't a simulated UPI ID");
    await expect(payToUpiId({ ...pay, amountCents: 1_20_000_00 })).rejects.toThrow("₹1,00,000 limit");
  });

  it("refunds a payment by its 12-digit UTR", async () => {
    expect((await refundPayment({ utr: "612345678901", amountCents: 420_00, idempotencyKey: "k" })).refundId).toMatch(/^SIM-RFND-/);
    await expect(refundPayment({ utr: "CAP1", amountCents: 420_00, idempotencyKey: "k" })).rejects.toThrow();
  });
});

describe("payment callbacks", () => {
  it("are signed, and a changed body or a wrong key fails the check", () => {
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-1", amountCents: 48_000_00, outcome: "SUCCESS" });
    expect(verifyCallback(cb.headers, cb.rawBody)).toBe(true);
    expect(verifyCallback(cb.headers, cb.rawBody.replace("48000.00", "1.00"))).toBe(false);
    expect(verifyCallback(cb.headers, cb.rawBody, "another-key")).toBe(false);
    expect(verifyCallback(new Headers(), cb.rawBody)).toBe(false);
    expect(signCallback("x", "k")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("read a paid callback as the full amount with no fee, and the same try twice as one event", () => {
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-1", amountCents: 48_000_00, outcome: "SUCCESS" });
    const event = normalizeEvent(JSON.parse(cb.rawBody));
    expect(event).toMatchObject({ kind: "PAYMENT_SUCCESS", storeId: "st_x", upiRequestId: "SIM-UPI-1", payment: { requestId: "SIM-UPI-1", grossCents: 48_000_00, feeCents: 0, netCents: 48_000_00 } });
    const again = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-1", amountCents: 48_000_00, outcome: "SUCCESS" });
    expect(normalizeEvent(JSON.parse(again.rawBody))!.eventId).toBe(event!.eventId);
  });

  it("count two failed tries as two events", () => {
    const tries = [1, 2].map((attempt) => normalizeEvent(JSON.parse(simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-2", amountCents: 9_750_00, outcome: "FAILED", attempt }).rawBody))!);
    expect(tries.map((e) => e.kind)).toEqual(["PAYMENT_FAILED", "PAYMENT_FAILED"]);
    expect(tries[0]!.eventId).not.toBe(tries[1]!.eventId);
  });

  it("read refunds, ignore event types we don't act on, and reject broken bodies", () => {
    const refund = simulateRefundCallback({ storeId: "st_x", utr: "612345678901", refundId: "SIM-RFND-1", amountCents: 420_00 });
    expect(normalizeEvent(JSON.parse(refund.rawBody))).toMatchObject({ kind: "REFUND_SUCCESS", utr: "612345678901", refundId: "SIM-RFND-1", amountCents: 420_00 });
    expect(normalizeEvent({ id: "e1", type: "mandate.created", data: {} })).toMatchObject({ kind: "OTHER" });
    expect(normalizeEvent({ id: "e1", type: "payment.success", data: { request_id: "R", amount: "10.00", currency: "USD", utr: "612345678901" } })).toBeNull();
    expect(normalizeEvent({ nope: true })).toBeNull();
  });
});

describe("the callback flow", () => {
  const recorded: UpiEvent[] = [];
  const deps = {
    verify: (h: Headers, b: string) => verifyCallback(h, b),
    apply: async (e: UpiEvent) => (recorded.some((r) => r.eventId === e.eventId) ? "duplicate" : (recorded.push(e), "applied")) as "applied" | "duplicate",
  };

  it("changes nothing on a bad signature, and records an event once", async () => {
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-3", amountCents: 560_00, outcome: "SUCCESS" });
    expect(await handleCallback({ rawBody: cb.rawBody, headers: new Headers({ "x-upi-signature": "0".repeat(64) }) }, deps)).toEqual({ status: 400, body: { result: "bad signature" } });
    expect(recorded).toHaveLength(0);
    expect(await handleCallback(cb, deps)).toEqual({ status: 200, body: { result: "applied" } });
    expect(await handleCallback(cb, deps)).toEqual({ status: 200, body: { result: "duplicate" } });
    expect(recorded).toHaveLength(1);
  });

  it("asks the provider to retry when recording fails", async () => {
    const cb = simulatePaymentCallback({ storeId: "st_x", upiRequestId: "SIM-UPI-4", amountCents: 560_00, outcome: "DECLINED" });
    const failing = { ...deps, apply: async () => Promise.reject(new Error("db down")) };
    expect((await handleCallback(cb, failing)).status).toBe(500);
  });
});
