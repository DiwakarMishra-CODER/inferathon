import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import type { Cents, IsoDate, StoreId, UpiPayment } from "@/types";
import { realNow, today } from "@/lib/shared/clock";
import { getDb } from "@/lib/shared/db";
import {
  afterDeclined,
  afterFailed,
  afterPaid,
  afterRefunded,
  isValidPaymentAmount,
  shouldSkipAllocationForUtrConflict,
  type PaymentState,
} from "./transitions";
import { recordSettlement, allocateSettlement } from "@/lib/promises";

/**
 * Payment records: each UPI payment request for an order, what it did to the order, and the money in the ledger.
 * Nothing here talks to a payment provider: the payment routes and the Guard's executor do that (simulated UPI), then
 * record what happened through these functions. Every function is safe to run twice.
 */

type Tx = Prisma.TransactionClient;
const TX = { timeout: 15_000, maxWait: 8_000 } as const;

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** A UPI payment event (the same shape lib/upi sends, structurally). */
export type PaymentEvent =
  | { kind: "PAYMENT_SUCCESS"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string; payment: UpiPayment }
  | { kind: "PAYMENT_FAILED"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string }
  | { kind: "PAYMENT_DECLINED"; eventId: string; eventType: string; storeId: string | null; upiRequestId: string }
  | { kind: "REFUND_SUCCESS"; eventId: string; eventType: string; storeId: string | null; utr: string | null; refundId: string; amountCents: number }
  | { kind: "OTHER"; eventId: string; eventType: string; storeId: null };

export interface AttemptView {
  id: string;
  storeId: StoreId;
  orderId: string;
  orderNumber: number;
  upiRequestId: string;
  status: PaymentState["attempt"]["status"];
  /** The UPI reference number, once paid. */
  utr: string | null;
  orderStatus: PaymentState["order"]["status"];
  remainingCents: Cents;
}

// ---------------------------------------------------------------------------
// Reading and writing one attempt's state
// ---------------------------------------------------------------------------

async function attemptRow(tx: Tx, where: Prisma.PaymentAttemptWhereInput) {
  return tx.paymentAttempt.findFirst({ where, include: { order: true } });
}
type AttemptRow = NonNullable<Awaited<ReturnType<typeof attemptRow>>>;

async function readState(tx: Tx, row: AttemptRow): Promise<PaymentState> {
  const ledger = await tx.ledgerEntry.findMany({ where: { storeId: row.storeId, orderId: row.orderId, category: { in: ["SALE", "REFUND"] } } });
  return {
    attempt: { status: row.status, utr: row.utr, grossCents: row.grossCents, feeCents: row.feeCents, netCents: row.netCents },
    order: {
      status: row.order.status,
      totalCents: row.order.totalCents,
      failedAttempts: row.order.failedAttempts,
      feeCents: row.order.feeCents,
      netCents: row.order.netCents,
      upiRequestId: row.order.upiRequestId,
      utr: row.order.utr,
    },
    ledger: {
      sales: ledger.filter((e) => e.category === "SALE" && e.paymentRef).map((e) => ({ utr: e.paymentRef!, netCents: e.amountCents })),
      refunds: ledger.filter((e) => e.category === "REFUND" && e.paymentRef).map((e) => ({ refundId: e.paymentRef!, amountCents: e.amountCents })),
    },
  };
}

async function writeState(tx: Tx, row: AttemptRow, before: PaymentState, after: PaymentState): Promise<boolean> {
  if (after === before) return false;
  await tx.paymentAttempt.update({ where: { id: row.id }, data: after.attempt });
  await tx.order.update({ where: { id: row.orderId }, data: after.order });
  const day = await today(row.storeId as StoreId);
  for (const sale of after.ledger.sales.filter((x) => !before.ledger.sales.some((b) => b.utr === x.utr))) {
    await tx.ledgerEntry.create({
      data: { id: `${row.storeId}_led_upi_${sale.utr}`, storeId: row.storeId, occurredOn: day, direction: "IN", amountCents: sale.netCents, category: "SALE", description: `Order #${row.order.number}, paid by UPI`, orderId: row.orderId, paymentRef: sale.utr },
    });
  }
  for (const refund of after.ledger.refunds.filter((x) => !before.ledger.refunds.some((b) => b.refundId === x.refundId))) {
    await tx.ledgerEntry.create({
      data: { id: `${row.storeId}_led_ref_${refund.refundId}`, storeId: row.storeId, occurredOn: day, direction: "OUT", amountCents: refund.amountCents, category: "REFUND", description: `Refund for order #${row.order.number}`, orderId: row.orderId, paymentRef: refund.refundId },
    });
  }
  return true;
}

function view(row: AttemptRow): AttemptView {
  return {
    id: row.id,
    storeId: row.storeId,
    orderId: row.orderId,
    orderNumber: row.order.number,
    upiRequestId: row.upiRequestId,
    status: row.status,
    utr: row.utr,
    orderStatus: row.order.status,
    remainingCents: row.order.status === "PAID" ? 0 : Math.max(0, row.order.totalCents - (row.order.netCents ?? 0)),
  };
}

/** Applies one transition to the attempt found by `where`, inside a transaction. A race that lost simply re-reads. */
async function transition(where: Prisma.PaymentAttemptWhereInput, step: (s: PaymentState, row: AttemptRow) => PaymentState, tx?: Tx): Promise<AttemptView | null> {
  const run = async (t: Tx) => {
    const row = await attemptRow(t, where);
    if (!row) return null;
    const before = await readState(t, row);
    await writeState(t, row, before, step(before, row));
    return view((await attemptRow(t, { id: row.id }))!);
  };
  if (tx) return run(tx);
  try {
    return await getDb().$transaction(run, TX);
  } catch (error) {
    if (!isUnique(error)) throw error;
    const row = await attemptRow(getDb(), where);
    return row ? view(row) : null;
  }
}

// ---------------------------------------------------------------------------
// The public functions
// ---------------------------------------------------------------------------

/** The customer's own order on the shop page: a new order for one product, waiting for payment. */
export async function startStoreCheckout(storeId: StoreId, sku: string): Promise<{ orderId: string; orderNumber: number; amountCents: Cents; description: string; idempotencyKey: string }> {
  const db = getDb();
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const [store, product] = await Promise.all([
          tx.store.findUnique({ where: { id: storeId }, select: { demoRunId: true, name: true } }),
          tx.product.findFirst({ where: { storeId, sku, active: true } }),
        ]);
        if (!store) throw new Error(`Store ${storeId} has no data yet.`);
        if (!product) throw new Error(`No product ${sku} in store ${storeId}.`);
        const day = await today(storeId);
        const customer = await tx.customer.upsert({
          where: { id: `${storeId}_cust_guest` },
          update: {},
          create: { id: `${storeId}_cust_guest`, storeId, name: "Test Customer", email: "test.customer@example.com", contactConsent: false, firstSeenOn: day },
        });
        const last = await tx.order.findFirst({ where: { storeId }, orderBy: { number: "desc" }, select: { number: true } });
        const number = (last?.number ?? 1000) + 1;
        const orderId = `${storeId}_ord_${number}`;
        await tx.order.create({ data: { id: orderId, storeId, number, customerId: customer.id, status: "ABANDONED", placedOn: day, placedAt: realNow(), totalCents: product.priceCents } });
        await tx.orderItem.create({ data: { id: `${orderId}_item_1`, storeId, orderId, productId: product.id, quantity: 1, unitPriceCents: product.priceCents } });
        return { orderId, orderNumber: number, amountCents: product.priceCents, description: `${store.name} order #${number}: ${product.name}`, idempotencyKey: `${store.demoRunId}:CHECKOUT:${orderId}:1` };
      }, TX);
    } catch (error) {
      if (!isUnique(error)) throw error; // two orders took the same order number: try the next
    }
  }
  throw new Error("Couldn't number the new order after several tries.");
}

/** A UPI payment request was created for an order (the shop's own, or a link in a reminder). Safe to call twice. */
export async function recordAttempt(input: { storeId: StoreId; orderId: string; upiRequestId: string; amountCents: Cents; source: "STORE" | "REMINDER" }, tx?: Tx): Promise<void> {
  const write = async (t: Tx) => {
    await t.paymentAttempt.upsert({
      where: { upiRequestId: input.upiRequestId },
      update: {},
      create: { id: `${input.storeId}_pay_${randomUUID().replace(/-/g, "").slice(0, 10)}`, storeId: input.storeId, orderId: input.orderId, upiRequestId: input.upiRequestId, requestedCents: input.amountCents, source: input.source },
    });
    await t.order.updateMany({ where: { id: input.orderId, storeId: input.storeId, status: { notIn: ["PAID", "REFUNDED"] } }, data: { upiRequestId: input.upiRequestId } });
  };
  if (tx) await write(tx);
  else await getDb().$transaction(write, TX);
}

export async function findAttempt(upiRequestId: string): Promise<(AttemptView & { amountCents: Cents }) | null> {
  const row = await attemptRow(getDb(), { upiRequestId });
  return row ? { ...view(row), amountCents: row.requestedCents ?? row.order.totalCents } : null;
}

export const recordPaid = (upiRequestId: string, payment: UpiPayment) => transition({ upiRequestId }, (s) => afterPaid(s, upiRequestId, payment));
export const recordFailed = (upiRequestId: string) => transition({ upiRequestId }, afterFailed);
export const recordDeclined = (upiRequestId: string) => transition({ upiRequestId }, afterDeclined);

/** An order paid by UPI: what was paid and what arrived. For the customer's "paid" page. */
export async function getPaidOrder(orderId: string): Promise<{ orderNumber: number; grossCents: Cents; feeCents: Cents; netCents: Cents; remainingCents: Cents; upiRequestId: string; utr: string } | null> {
  const row = await getDb().paymentAttempt.findFirst({ where: { orderId, status: { in: ["PAID", "REFUNDED"] } }, include: { order: { select: { number: true, totalCents: true, netCents: true, status: true } } }, orderBy: { updatedAt: "desc" } });
  if (!row || row.grossCents === null || row.feeCents === null || row.netCents === null || !row.utr) return null;
  return {
    orderNumber: row.order.number,
    grossCents: row.grossCents,
    feeCents: row.feeCents,
    netCents: row.netCents,
    remainingCents: row.order.status === "PAID" ? 0 : Math.max(0, row.order.totalCents - (row.order.netCents ?? 0)),
    upiRequestId: row.upiRequestId,
    utr: row.utr,
  };
}

/**
 * Ensures the verified settlement (and its allocation to the order's latest promise, when one exists)
 * for a successful payment. Idempotent: recordSettlement reuses the settlement recorded for the UTR, and
 * allocateSettlement skips a (settlement, promise) pair that already has an allocation, so calling this
 * again on a duplicated event heals a settlement/allocation that a failed first attempt never wrote,
 * without ever recording the payment twice. The allocation is skipped entirely when the UTR is in
 * conflict: already used under a different payment request, or recorded for a different amount (the
 * ledger entry stays as it is - it is already deduplicated by UTR).
 */
async function ensureSettlementAndAllocation(args: {
  storeId: StoreId;
  upiRequestId: string;
  orderId: string;
  utr: string;
  amountCents: Cents;
  occurredOn: IsoDate;
}): Promise<void> {
  const db = getDb();
  const existingSettlement = await db.settlement.findFirst({
    where: { storeId: args.storeId, transactionRef: args.utr },
    select: { amountCents: true, evidence: true },
  });
  const otherAttempt = await db.paymentAttempt.findFirst({
    where: { storeId: args.storeId, utr: args.utr, upiRequestId: { not: args.upiRequestId } },
    select: { upiRequestId: true },
  });
  if (
    shouldSkipAllocationForUtrConflict({
      currentUpiRequestId: args.upiRequestId,
      amountCents: args.amountCents,
      existingSettlement: existingSettlement ? { amountCents: existingSettlement.amountCents as Cents, evidence: existingSettlement.evidence } : null,
      otherAttemptUpiRequestId: otherAttempt?.upiRequestId ?? null,
    })
  ) {
    return;
  }
  const settlementId = await recordSettlement({
    storeId: args.storeId,
    amountCents: args.amountCents,
    method: "UPI",
    transactionRef: args.utr,
    sourceType: "UPI_CALLBACK",
    verified: true,
    evidence: `upiRequestId=${args.upiRequestId}`,
    occurredOn: args.occurredOn,
  });
  // A concurrent first attempt may have recorded this UTR for a different amount; never allocate against it.
  const settlement = await db.settlement.findFirst({ where: { id: settlementId, storeId: args.storeId }, select: { amountCents: true } });
  if (!settlement || settlement.amountCents !== args.amountCents) return;
  const promise = await db.promise.findFirst({ where: { storeId: args.storeId, obligationId: args.orderId, obligationType: "ORDER", status: { in: ["OPEN", "PARTIALLY_FULFILLED", "NOT_SEEN_YET"] } }, orderBy: { createdAt: "desc" } });
  if (!promise) return;
  const already = await db.settlementAllocation.aggregate({ where: { storeId: args.storeId, promiseId: promise.id, Settlement: { verified: true } }, _sum: { amountCents: true } });
  const outstanding = promise.promisedAmountCents - (already._sum.amountCents ?? 0);
  const allocAmount = Math.min(args.amountCents, outstanding);
  if (allocAmount > 0) {
    await allocateSettlement({ storeId: args.storeId, settlementId, allocations: [{ promiseId: promise.id, amountCents: allocAmount }] });
  }
}

/**
 * A UPI payment event. In one transaction: store the event id (a repeat is ignored), then apply it to the visitor's
 * copy found through the request id (or, for a refund, the UTR). Events for a copy that no longer exists are ignored.
 */
export async function applyPaymentEvent(event: PaymentEvent, payload: unknown): Promise<{ result: "applied" | "duplicate" | "ignored"; storeId: string | null }> {
  if (event.kind === "OTHER") return { result: "ignored", storeId: null };
  const db = getDb();
  const where: Prisma.PaymentAttemptWhereInput | null =
    event.kind === "REFUND_SUCCESS" ? (event.utr ? { utr: event.utr } : null) : { upiRequestId: event.upiRequestId };
  const found = where ? await attemptRow(db, where) : null;
  const storeId = event.storeId ?? found?.storeId ?? null;
  if (!storeId || !(await db.store.count({ where: { id: storeId } }))) return { result: "ignored", storeId };
  // Signed callbacks may settle part of an order, but cannot report zero or exceed the remaining balance.
  // The same check runs again inside the transaction against a freshly read order; this pre-check only
  // spares the transaction for the common invalid case. A payment that is already applied under the same
  // UTR and amount (the customer's return page landed first, or this event is being redelivered) is not
  // invalid: it flows through so the event is recorded once and the settlement below is healed.
  const alreadyAppliedSamePayment = (
    row: AttemptRow,
  ): boolean =>
    event.kind === "PAYMENT_SUCCESS" &&
    (row.status === "PAID" || row.status === "REFUNDED") &&
    row.utr === event.payment.utr &&
    row.netCents === event.payment.netCents;
  if (event.kind === "PAYMENT_SUCCESS" && found && !alreadyAppliedSamePayment(found)) {
    if (
      found.status === "PAID" ||
      found.status === "REFUNDED" ||
      !isValidPaymentAmount(event.payment.netCents, found.requestedCents ?? found.order.totalCents, 0) ||
      !isValidPaymentAmount(event.payment.netCents, found.order.totalCents, found.order.netCents ?? 0)
    ) return { result: "ignored", storeId };
  }
  const resourceId = event.kind === "PAYMENT_SUCCESS" ? event.payment.utr : event.kind === "REFUND_SUCCESS" ? event.refundId : event.upiRequestId;

  let applied: "applied";
  try {
    const r = await db.$transaction(async (tx) => {
      if (event.kind === "PAYMENT_SUCCESS" && where) {
        // Re-validate inside the transaction against the order as it stands now: a concurrent part
        // payment may have reduced the remaining balance since the pre-check above. Nothing has been
        // written yet, so an invalid amount leaves the event unrecorded and the order untouched.
        const fresh = await attemptRow(tx, where);
        if (fresh && fresh.storeId === storeId && !alreadyAppliedSamePayment(fresh)) {
          if (
            fresh.status === "PAID" ||
            fresh.status === "REFUNDED" ||
            !isValidPaymentAmount(event.payment.netCents, fresh.requestedCents ?? fresh.order.totalCents, 0) ||
            !isValidPaymentAmount(event.payment.netCents, fresh.order.totalCents, fresh.order.netCents ?? 0)
          ) return "ignored" as const;
        }
      }
      await tx.webhookEvent.create({ data: { id: event.eventId, storeId, eventType: event.eventType, resourceId, payload: JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue } });
      if (!where || !found || found.storeId !== storeId) return "applied" as const;
      await transition(
        where,
        (s) => {
          switch (event.kind) {
            case "PAYMENT_SUCCESS":
              return afterPaid(s, found.upiRequestId, event.payment);
            case "PAYMENT_FAILED":
              return afterFailed(s);
            case "PAYMENT_DECLINED":
              return afterDeclined(s);
            case "REFUND_SUCCESS":
              return afterRefunded(s, event.refundId, event.amountCents);
          }
        },
        tx,
      );
      return "applied" as const;
    }, TX);
    if (r === "ignored") return { result: "ignored", storeId };
    applied = r;
  } catch (error) {
    if (isUnique(error)) {
      // Duplicate event id. Heal before reporting the duplicate: a first delivery that recorded the
      // payment but failed before its settlement/allocation wrote them must not leave Promise Memory
      // short. Both writers are idempotent, so healing an already-complete duplicate changes nothing.
      if (event.kind === "PAYMENT_SUCCESS" && found && found.storeId === storeId) {
        await ensureSettlementAndAllocation({
          storeId: storeId as StoreId,
          upiRequestId: event.upiRequestId,
          orderId: found.orderId,
          utr: event.payment.utr,
          amountCents: event.payment.netCents,
          occurredOn: await today(storeId as StoreId),
        });
      }
      return { result: "duplicate", storeId };
    }
    throw error;
  }

  // Record a settlement (and allocate it to any promise for this order) once the payment event is recorded.
  if (applied === "applied" && event.kind === "PAYMENT_SUCCESS" && found && found.storeId === storeId) {
    await ensureSettlementAndAllocation({
      storeId: storeId as StoreId,
      upiRequestId: event.upiRequestId,
      orderId: found.orderId,
      utr: event.payment.utr,
      amountCents: event.payment.netCents,
      occurredOn: await today(storeId as StoreId),
    });
  }

  return { result: applied, storeId };
}
