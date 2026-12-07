import { describe, expect, it } from "vitest";
import type { UpiPayment } from "@/types";
import {
  afterDeclined,
  afterFailed,
  afterPaid,
  afterRefunded,
  isValidPaymentAmount,
  shouldSkipAllocationForUtrConflict,
  upiRequestIdFromEvidence,
  type PaymentState,
} from "./transitions";

const START: PaymentState = {
  attempt: { status: "CREATED", utr: null, grossCents: null, feeCents: null, netCents: null },
  order: { status: "ABANDONED", totalCents: 4_800_000, failedAttempts: 0, feeCents: null, netCents: null, upiRequestId: "UPIREQ_1", utr: null },
  ledger: { sales: [], refunds: [] },
};
// Shubh Vivah Caterers pay ₹40,000 of their ₹48,000 order. UPI to a shop carries no fee.
const PAYMENT: UpiPayment = { requestId: "UPIREQ_1", utr: "412345678901", grossCents: 4_000_000, feeCents: 0, netCents: 4_000_000 };
const pay = (s: PaymentState) => afterPaid(s, "UPIREQ_1", PAYMENT);

describe("payment state", () => {
  it("ends the same whether the customer's return or the payment event arrives first, or twice", () => {
    expect(pay(pay(START))).toEqual(pay(START));
    const paid = pay(START);
    expect(paid.order).toMatchObject({ status: "PARTIALLY_PAID", feeCents: 0, netCents: 4_000_000, utr: "412345678901" });
    expect(paid.ledger.sales).toEqual([{ utr: "412345678901", netCents: 4_000_000 }]);
  });

  it("keeps a short payment open with the cumulative amount received", () => {
    const partial = afterPaid(START, "UPIREQ_1", PAYMENT);
    expect(partial.order).toMatchObject({ status: "PARTIALLY_PAID", netCents: 4_000_000 });
    const remainder: UpiPayment = { requestId: "UPIREQ_2", utr: "412345678902", grossCents: 800_000, feeCents: 0, netCents: 800_000 };
    const nextAttempt: PaymentState = {
      ...partial,
      attempt: { status: "CREATED", utr: null, grossCents: null, feeCents: null, netCents: null },
    };
    expect(afterPaid(nextAttempt, "UPIREQ_2", remainder).order).toMatchObject({ status: "PAID", netCents: 4_800_000 });
    expect(afterFailed(nextAttempt).order).toMatchObject({ status: "PARTIALLY_PAID", netCents: 4_000_000 });
  });

  it("accepts only positive payments up to the remaining balance", () => {
    expect(isValidPaymentAmount(2_700_000, 3_000_000, 0)).toBe(true);
    expect(isValidPaymentAmount(300_000, 3_000_000, 2_700_000)).toBe(true);
    expect(isValidPaymentAmount(300_001, 3_000_000, 2_700_000)).toBe(false);
    expect(isValidPaymentAmount(0, 3_000_000, 0)).toBe(false);
    expect(isValidPaymentAmount(1.5, 3_000_000, 0)).toBe(false);
  });

  it("caps the received amount at the order total even when a payment overshoots it", () => {
    const oversized: UpiPayment = { requestId: "UPIREQ_1", utr: "412345678909", grossCents: 5_000_000, feeCents: 0, netCents: 5_000_000 };
    const paid = afterPaid(START, "UPIREQ_1", oversized);
    expect(paid.order).toMatchObject({ status: "PAID", netCents: 4_800_000 });

    // A second payment that would take the cumulative received amount past the total is capped too.
    const partial = pay(START);
    const nextAttempt: PaymentState = { ...partial, attempt: { status: "CREATED", utr: null, grossCents: null, feeCents: null, netCents: null } };
    const overshoot: UpiPayment = { requestId: "UPIREQ_2", utr: "412345678910", grossCents: 1_000_000, feeCents: 0, netCents: 1_000_000 };
    expect(afterPaid(nextAttempt, "UPIREQ_2", overshoot).order).toMatchObject({ status: "PAID", netCents: 4_800_000 });
  });

  it("skips allocation when a UTR was reused under a different payment request, or the settlement amount differs", () => {
    const base = { currentUpiRequestId: "UPIREQ_1", amountCents: 2_500_000, existingSettlement: null, otherAttemptUpiRequestId: null };
    expect(shouldSkipAllocationForUtrConflict(base)).toBe(false);
    expect(shouldSkipAllocationForUtrConflict({ ...base, otherAttemptUpiRequestId: "UPIREQ_9" })).toBe(true);
    expect(shouldSkipAllocationForUtrConflict({ ...base, otherAttemptUpiRequestId: "UPIREQ_1" })).toBe(false);
    expect(
      shouldSkipAllocationForUtrConflict({ ...base, existingSettlement: { amountCents: 2_400_000, evidence: "upiRequestId=UPIREQ_1" } }),
    ).toBe(true);
    expect(
      shouldSkipAllocationForUtrConflict({ ...base, existingSettlement: { amountCents: 2_500_000, evidence: "upiRequestId=UPIREQ_1" } }),
    ).toBe(false);
    expect(
      shouldSkipAllocationForUtrConflict({ ...base, existingSettlement: { amountCents: 2_500_000, evidence: "upiRequestId=UPIREQ_9" } }),
    ).toBe(true);
    expect(shouldSkipAllocationForUtrConflict({ ...base, existingSettlement: { amountCents: 2_500_000, evidence: null } })).toBe(false);
    expect(upiRequestIdFromEvidence("upiRequestId=UPIREQ_1")).toBe("UPIREQ_1");
    expect(upiRequestIdFromEvidence("manual entry")).toBeNull();
    expect(upiRequestIdFromEvidence(null)).toBeNull();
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
