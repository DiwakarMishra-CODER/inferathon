import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Cents, StoreId, UpiPayment } from "@/types";
import { getEnv } from "@/lib/shared/env";
import { fromUpiAmount, simulatedId, simulatedUtr, toUpiAmount } from "./gateway";

/**
 * Payment callbacks: how the (simulated) UPI provider tells the shop a payment succeeded, failed or was refunded,
 * the way real providers call a shop's server. Each callback is signed (HMAC-SHA256 with UPI_CALLBACK_SECRET) and
 * carries an event id. The route checks the signature first (a bad one changes nothing), then the event is recorded
 * once by its id (lib/store), so a repeated callback changes nothing either.
 */

export type UpiEvent =
  | { kind: "PAYMENT_SUCCESS"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string; payment: UpiPayment }
  | { kind: "PAYMENT_FAILED"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string }
  | { kind: "PAYMENT_DECLINED"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string }
  | { kind: "REFUND_SUCCESS"; eventId: string; eventType: string; storeId: string | null; utr: string | null; refundId: string; amountCents: number }
  | { kind: "OTHER"; eventId: string; eventType: string; storeId: null };

export const SIGNATURE_HEADER = "x-upi-signature";
/** Used only outside production when UPI_CALLBACK_SECRET isn't set, so local runs and tests work with no setup. */
const DEV_SECRET = "dev-only-simulated-upi-callbacks";

function secret(): string | null {
  const env = getEnv();
  if (env.UPI_CALLBACK_SECRET) return env.UPI_CALLBACK_SECRET;
  return env.NODE_ENV === "production" ? null : DEV_SECRET;
}

export function signCallback(rawBody: string, key: string | null = secret()): string {
  if (!key) throw new Error("UPI_CALLBACK_SECRET isn't set, so callbacks can't be signed.");
  return createHmac("sha256", key).update(rawBody).digest("hex");
}

/** True only when the signature matches. Never throws. */
export function verifyCallback(headers: Headers, rawBody: string, key: string | null = secret()): boolean {
  const given = headers.get(SIGNATURE_HEADER);
  if (!key || !given || !/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = Buffer.from(signCallback(rawBody, key), "hex");
  return timingSafeEqual(expected, Buffer.from(given, "hex"));
}

// ---------------------------------------------------------------------------
// What the simulated provider sends
// ---------------------------------------------------------------------------

export type PaymentOutcome = "SUCCESS" | "FAILED" | "DECLINED";
const EVENT_TYPE: Record<PaymentOutcome, string> = { SUCCESS: "payment.success", FAILED: "payment.failed", DECLINED: "payment.declined" };

export interface Callback {
  rawBody: string;
  headers: Headers;
}

function signed(body: object): Callback {
  const rawBody = JSON.stringify(body);
  return { rawBody, headers: new Headers({ "content-type": "application/json", [SIGNATURE_HEADER]: signCallback(rawBody) }) };
}

/**
 * The callback the simulated provider sends when the customer pays (or fails to) on the pay page. `attempt` counts
 * the customer's tries on this request, so two separate failed tries are two events, while a repeat of the same try
 * is one.
 */
export function simulatePaymentCallback(input: { storeId: StoreId; upiRequestId: string; amountCents: Cents; outcome: PaymentOutcome; attempt?: number }): Callback {
  const seed = `${input.upiRequestId}:${input.outcome}:${input.attempt ?? 1}`;
  return signed({
    id: simulatedId("evt_", seed, 16),
    type: EVENT_TYPE[input.outcome],
    data: {
      request_id: input.upiRequestId,
      store_id: input.storeId,
      amount: toUpiAmount(input.amountCents),
      currency: "INR",
      ...(input.outcome === "SUCCESS" ? { utr: simulatedUtr(input.upiRequestId) } : {}),
    },
  });
}

/** The callback for a refund that went through. */
export function simulateRefundCallback(input: { storeId: StoreId; utr: string; refundId: string; amountCents: Cents }): Callback {
  return signed({
    id: simulatedId("evt_", `refund:${input.refundId}`, 16),
    type: "refund.success",
    data: { utr: input.utr, refund_id: input.refundId, store_id: input.storeId, amount: toUpiAmount(input.amountCents), currency: "INR" },
  });
}

// ---------------------------------------------------------------------------
// Reading a callback
// ---------------------------------------------------------------------------

const ENVELOPE = z.object({ id: z.string().min(1), type: z.string().min(1), data: z.record(z.string(), z.unknown()) });
const AMOUNT = z.string().regex(/^\d+(\.\d{1,2})?$/);
const PAYMENT = z.object({ request_id: z.string().min(1), store_id: z.string().optional(), amount: AMOUNT, currency: z.literal("INR"), utr: z.string().regex(/^\d{12}$/).optional() });
const REFUND = z.object({ utr: z.string().regex(/^\d{12}$/), refund_id: z.string().min(1), store_id: z.string().optional(), amount: AMOUNT, currency: z.literal("INR") });

/** One plain shape per event we act on. Anything else is OTHER (acknowledged, not acted on). Null for a broken body. */
export function normalizeEvent(raw: unknown): UpiEvent | null {
  const envelope = ENVELOPE.safeParse(raw);
  if (!envelope.success) return null;
  const { id: eventId, type: eventType, data } = envelope.data;
  switch (eventType) {
    case "payment.success":
    case "payment.failed":
    case "payment.declined": {
      const p = PAYMENT.safeParse(data);
      if (!p.success) return null;
      const base = { eventId, eventType, storeId: p.data.store_id ?? null, upiRequestId: p.data.request_id };
      if (eventType === "payment.failed") return { kind: "PAYMENT_FAILED", ...base };
      if (eventType === "payment.declined") return { kind: "PAYMENT_DECLINED", ...base };
      if (!p.data.utr) return null;
      const gross = fromUpiAmount(p.data.amount);
      return { kind: "PAYMENT_SUCCESS", ...base, payment: { requestId: p.data.request_id, utr: p.data.utr, grossCents: gross, feeCents: 0, netCents: gross } };
    }
    case "refund.success": {
      const r = REFUND.safeParse(data);
      if (!r.success) return null;
      return { kind: "REFUND_SUCCESS", eventId, eventType, storeId: r.data.store_id ?? null, utr: r.data.utr, refundId: r.data.refund_id, amountCents: fromUpiAmount(r.data.amount) };
    }
    default:
      return { kind: "OTHER", eventId, eventType, storeId: null };
  }
}

export type ApplyResult = "applied" | "duplicate" | "ignored";

export interface CallbackDeps {
  verify(headers: Headers, rawBody: string): boolean;
  /** Records the event once (by its event id) and updates the visitor's copy. Must be idempotent. */
  apply(event: UpiEvent, payload: unknown): Promise<ApplyResult>;
}

/**
 * The callback flow: signature first (a bad one changes nothing), then the event, once. 2xx for anything handled or
 * ignored, 400 for a bad signature or body, and 500 only when recording failed (the provider retries).
 */
export async function handleCallback(request: Callback, deps: CallbackDeps): Promise<{ status: number; body: { result: string } }> {
  if (!deps.verify(request.headers, request.rawBody)) return { status: 400, body: { result: "bad signature" } };
  let payload: unknown;
  try {
    payload = JSON.parse(request.rawBody);
  } catch {
    return { status: 400, body: { result: "not json" } };
  }
  const event = normalizeEvent(payload);
  if (!event) return { status: 400, body: { result: "not a UPI event we understand" } };
  try {
    return { status: 200, body: { result: await deps.apply(event, payload) } };
  } catch (error) {
    console.error("[upi] callback could not be recorded:", error instanceof Error ? error.message : error);
    return { status: 500, body: { result: "not recorded, please retry" } };
  }
}
