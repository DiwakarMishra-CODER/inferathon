import { createHash } from "node:crypto";
import type { Cents, StoreId, UpiRequestRef } from "@/types";
import { getEnv } from "@/lib/shared/env";

/**
 * The simulated UPI gateway: the ONE place money "moves" (AGENTS.md section 6). It stands in for a payment
 * provider: payment links for customers, payments to suppliers, refunds. Nothing here reaches a bank or a real UPI
 * app, and every result is labelled simulated on screen.
 *
 * - **Same request, same answer.** Every id is made from the action's idempotency key (which carries the demo run
 *   id), so a retry or a double click gets the same link or payment back instead of a second one.
 * - **Never a real account.** Money is only ever sent to UPI IDs ending in `@sim`, so the gateway can't point at a
 *   real person, even by mistake.
 * - **No fee.** UPI payments to a shop carry no fee, so what is paid is what arrives.
 */

export const SIM_UPI_SUFFIX = "@sim";
/** UPI's limit for one ordinary payment: ₹1,00,000. Bigger amounts (a wedding order) are paid in parts or by bank transfer. */
export const UPI_PAYMENT_LIMIT_CENTS: Cents = 1_00_000_00;

export class UpiError extends Error {
  constructor(
    readonly code: "NOT_SIMULATED" | "BAD_AMOUNT",
    message: string,
  ) {
    super(message);
    this.name = "UpiError";
  }
}

function hash(seed: string): string {
  return createHash("sha256").update(seed).digest("hex");
}

/** A simulated id made from a seed: the same seed always gives the same id. */
export function simulatedId(prefix: string, seed: string, length = 10): string {
  return `${prefix}${hash(seed).slice(0, length).toUpperCase()}`;
}

/** A 12-digit UTR (the bank's reference for a UPI payment), made from a seed. */
export function simulatedUtr(seed: string): string {
  const n = BigInt(`0x${hash(`utr:${seed}`).slice(0, 15)}`) % 100_000_000_000n;
  return `6${n.toString().padStart(11, "0")}`;
}

export function isSimulatedUpiId(upiId: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,63}@sim$/i.test(upiId.trim());
}

/** The shop's own (simulated) UPI ID, from its name: "Chashni Sweets" -> "chashni.sweets@sim". */
export function shopUpiId(shopName: string): string {
  const handle = shopName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "") || "shop";
  return `${handle}${SIM_UPI_SUFFIX}`;
}

/** Paise to the amount UPI links carry: 4800000 -> "48000.00". */
export function toUpiAmount(cents: Cents): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new UpiError("BAD_AMOUNT", `Not an amount in paise: ${cents}`);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** "48000.00" -> paise. */
export function fromUpiAmount(value: string): Cents {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) throw new UpiError("BAD_AMOUNT", `Not a UPI amount: ${value}`);
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

function appUrl(): string {
  return getEnv().APP_URL.replace(/\/$/, "");
}

export interface PaymentRequestInput {
  storeId: StoreId;
  /** Our order id. */
  orderId: string;
  orderNumber: number;
  amountCents: Cents;
  shopName: string;
  /** Makes the request id: the same key always gives the same request. */
  idempotencyKey: string;
}

export interface PaymentRequest extends UpiRequestRef {
  /** The `upi://pay` link a phone's UPI app opens (shown as a QR code). The amount is fixed. */
  intentUri: string;
}

/**
 * A payment link for one order: a page on this app (`/store/pay/<id>`) with the amount fixed, and the matching
 * `upi://pay` link for a QR code. Made when a reminder is approved, never in the seed. Same key, same request.
 */
export async function createPaymentRequest(input: PaymentRequestInput): Promise<PaymentRequest> {
  const id = simulatedId("SIM-UPI-", `request:${input.idempotencyKey}`);
  return { id, status: "CREATED", payUrl: `${appUrl()}/store/pay/${encodeURIComponent(id)}`, intentUri: upiIntentUri({ ...input, requestId: id }) };
}

/** The `upi://pay` link any UPI app opens, with the shop's UPI ID, the amount fixed, and the request id as reference. */
export function upiIntentUri(input: { shopName: string; amountCents: Cents; orderNumber: number; requestId: string }): string {
  const params = new URLSearchParams({
    pa: shopUpiId(input.shopName),
    pn: input.shopName,
    am: toUpiAmount(input.amountCents),
    cu: "INR",
    tn: `Order #${input.orderNumber}`,
    tr: input.requestId,
  });
  return `upi://pay?${params.toString()}`;
}

/** Pay a supplier by UPI (only the Guard's executor calls this, after APPROVE). Refuses anything but an @sim UPI ID. */
export async function payToUpiId(input: { upiId: string; amountCents: Cents; note: string; idempotencyKey: string }): Promise<{ paymentRef: string; utr: string }> {
  if (!isSimulatedUpiId(input.upiId)) {
    throw new UpiError("NOT_SIMULATED", `${input.upiId} isn't a simulated UPI ID (ending in ${SIM_UPI_SUFFIX}), so nothing was sent.`);
  }
  toUpiAmount(input.amountCents);
  if (input.amountCents > UPI_PAYMENT_LIMIT_CENTS) throw new UpiError("BAD_AMOUNT", "That's over UPI's ₹1,00,000 limit for one payment, so nothing was sent.");
  return { paymentRef: simulatedId("SIM-PAY-", `payout:${input.idempotencyKey}`), utr: simulatedUtr(`payout:${input.idempotencyKey}`) };
}

/** Refund a UPI payment, found by its UTR (only the Guard's executor calls this, after APPROVE). */
export async function refundPayment(input: { utr: string; amountCents: Cents; idempotencyKey: string }): Promise<{ refundId: string }> {
  if (!/^\d{12}$/.test(input.utr)) throw new UpiError("BAD_AMOUNT", `${input.utr} isn't a UPI reference number.`);
  toUpiAmount(input.amountCents);
  return { refundId: simulatedId("SIM-RFND-", `refund:${input.idempotencyKey}`) };
}
