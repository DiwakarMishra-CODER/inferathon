import type { Cents, OrderStatus, UpiPayment } from "@/types";

/**
 * What a UPI payment event does to a payment request, its order and the ledger. Pure, so the order things arrive in
 * can't change the result: the customer's return from the payment page and the payment event can come in either
 * order, or twice, and the final state is the same. A change that has already happened returns the state unchanged.
 */

export type AttemptStatus = "CREATED" | "PAID" | "FAILED" | "DECLINED" | "REFUNDED";

export interface PaymentState {
  attempt: { status: AttemptStatus; utr: string | null; grossCents: Cents | null; feeCents: Cents | null; netCents: Cents | null };
  order: { status: OrderStatus; totalCents: Cents; failedAttempts: number; feeCents: Cents | null; netCents: Cents | null; upiRequestId: string | null; utr: string | null };
  /** Money already in the ledger for this order: sales by UTR, refunds by refund id. */
  ledger: { sales: { utr: string; netCents: Cents }[]; refunds: { refundId: string; amountCents: Cents }[] };
}

const settled = (s: AttemptStatus) => s === "PAID" || s === "REFUNDED";

export function isValidPaymentAmount(paymentCents: Cents, totalCents: Cents, receivedCents: Cents): boolean {
  const remainingCents = totalCents - receivedCents;
  return Number.isSafeInteger(paymentCents) && paymentCents > 0 && remainingCents > 0 && paymentCents <= remainingCents;
}

/** The settlement already recorded for a UTR, as far as UTR-reuse checks need it. */
export interface UtrSettlementRecord {
  amountCents: Cents;
  evidence: string | null;
}

/** The payment request id recorded in a settlement's evidence (`upiRequestId=...`), or null when absent. */
export function upiRequestIdFromEvidence(evidence: string | null): string | null {
  const match = /upiRequestId=([^\s;]+)/.exec(evidence ?? "");
  return match?.[1] ?? null;
}

/**
 * Whether allocating against this UTR must be skipped because the UTR is already tied to something else:
 * another payment attempt used the same UTR under a different request id, an existing settlement for the
 * UTR is for a different amount, or its evidence names a different payment request. The ledger entry is
 * not affected by this check (it is already deduplicated by UTR in afterPaid); this only stops a second
 * allocation being built on a reused or mismatched reference.
 */
export function shouldSkipAllocationForUtrConflict(input: {
  currentUpiRequestId: string;
  amountCents: Cents;
  existingSettlement: UtrSettlementRecord | null;
  otherAttemptUpiRequestId: string | null;
}): boolean {
  if (input.otherAttemptUpiRequestId && input.otherAttemptUpiRequestId !== input.currentUpiRequestId) return true;
  const settlement = input.existingSettlement;
  if (!settlement) return false;
  if (settlement.amountCents !== input.amountCents) return true;
  const evidenceRequestId = upiRequestIdFromEvidence(settlement.evidence);
  return evidenceRequestId !== null && evidenceRequestId !== input.currentUpiRequestId;
}

/** The customer paid: the order is paid, and what arrived goes in the ledger once (UPI to a shop has no fee). */
export function afterPaid(s: PaymentState, upiRequestId: string, payment: UpiPayment): PaymentState {
  if (settled(s.attempt.status)) return s;
  const sales = s.ledger.sales.some((x) => x.utr === payment.utr) ? s.ledger.sales : [...s.ledger.sales, { utr: payment.utr, netCents: payment.netCents }];
  // Received never exceeds the order total, even if a caller bypasses the payment amount validation in
  // lib/store/payments.ts: the order is PAID once the capped received amount reaches the total.
  const receivedCents = Math.min(s.order.totalCents, sales.reduce((total, sale) => total + sale.netCents, 0)) as Cents;
  return {
    attempt: { status: "PAID", utr: payment.utr, grossCents: payment.grossCents, feeCents: payment.feeCents, netCents: payment.netCents },
    order: {
      ...s.order,
      status: s.order.status === "REFUNDED" ? "REFUNDED" : receivedCents >= s.order.totalCents ? "PAID" : "PARTIALLY_PAID",
      feeCents: payment.feeCents,
      netCents: receivedCents,
      upiRequestId,
      utr: payment.utr,
    },
    ledger: { ...s.ledger, sales },
  };
}

/** The payment failed (bank declined, wrong PIN, timed out): one more failed attempt, and the order counts as failed
 *  unless it was paid another way. */
export function afterFailed(s: PaymentState): PaymentState {
  if (settled(s.attempt.status) || s.attempt.status === "FAILED") return s;
  const paid = s.order.status === "PAID" || s.order.status === "REFUNDED";
  const partial = s.order.status === "PARTIALLY_PAID";
  return { ...s, attempt: { ...s.attempt, status: "FAILED" }, order: { ...s.order, failedAttempts: s.order.failedAttempts + 1, status: paid || partial ? s.order.status : "FAILED" } };
}

/** The customer declined the request in their UPI app. Nothing was paid; the order stays as it was (still unpaid). */
export function afterDeclined(s: PaymentState): PaymentState {
  if (s.attempt.status !== "CREATED") return s;
  return { ...s, attempt: { ...s.attempt, status: "DECLINED" } };
}

/** A refund went through: the order is refunded and the money out goes in the ledger once. */
export function afterRefunded(s: PaymentState, refundId: string, amountCents: Cents): PaymentState {
  if (s.ledger.refunds.some((r) => r.refundId === refundId)) return s;
  return {
    attempt: { ...s.attempt, status: "REFUNDED" },
    order: { ...s.order, status: "REFUNDED" },
    ledger: { ...s.ledger, refunds: [...s.ledger.refunds, { refundId, amountCents }] },
  };
}
