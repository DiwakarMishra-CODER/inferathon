import { describe, expect, it } from "vitest";
import type { UpiPayment } from "@/types";
import { afterDeclined, afterFailed, afterPaid, afterRefunded, type PaymentState } from "./transitions";

const START: PaymentState = {
  attempt: { status: "CREATED", utr: null, grossCents: null, feeCents: null, netCents: null },
  order: { status: "ABANDONED", failedAttempts: 0, feeCents: null, netCents: null, upiRequestId: "UPIREQ_1", utr: null },
  ledger: { sales: [], refunds: [] },
};
// Shubh Vivah Caterers pay ₹40,000 of their ₹48,000 order. UPI to a shop carries no fee.
const PAYMENT: UpiPayment = { requestId: "UPIREQ_1", utr: "412345678901", grossCents: 4_000_000, feeCents: 0, netCents: 4_000_000 };
const pay = (s: PaymentState) => afterPaid(s, "UPIREQ_1", PAYMENT);

describe("payment state", () => {
  it("ends the same whether the customer's return or the payment event arrives first, or twice", () => {
    expect(pay(pay(START))).toEqual(pay(START));
    const paid = pay(START);
    expect(paid.order).toMatchObject({ status: "PAID", feeCents: 0, netCents: 4_000_000, utr: "412345678901" });
    expect(paid.ledger.sales).toEqual([{ utr: "412345678901", netCents: 4_000_000 }]);
  });

  it("changes nothing when the payment has already happened", () => {
    const paid = pay(START);
    expect(pay(paid)).toBe(paid);
    expect(afterFailed(paid)).toBe(paid);
    expect(afterDeclined(paid)).toBe(paid);
  });

  it("marks the order failed once a payment fails, counting the attempt once", () => {
    const failed = afterFailed(START);
    expect(failed.order).toMatchObject({ status: "FAILED", failedAttempts: 1 });
    expect(afterFailed(failed)).toBe(failed);
  });

  it("leaves the order unpaid when the customer declines the request", () => {
    const declined = afterDeclined(START);
    expect(declined.attempt.status).toBe("DECLINED");
    expect(declined.order.status).toBe("ABANDONED");
  });

  it("records a refund once", () => {
    const refunded = afterRefunded(pay(START), "RFND_1", 4_000_000);
    expect(refunded.order.status).toBe("REFUNDED");
    expect(refunded.ledger.refunds).toEqual([{ refundId: "RFND_1", amountCents: 4_000_000 }]);
    expect(afterRefunded(refunded, "RFND_1", 4_000_000)).toBe(refunded);
  });
});
