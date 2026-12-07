/**
 * lib/bolo: Bolo, the owner's spoken questions. A short recording is read by SIE Whisper (transcribe.ts), then
 * the transcript is answered as a read-only question: code refuses action commands, answers what customers owe
 * from the shop's own records, clarifies unknown names, and passes everything else to the existing Ask engine
 * (lib/ai). Speaking never sends a message and never moves money; those still go through the Margin Guard.
 */
import type { Cents, ChatAnswer, IsoDate, StoreId } from "@/types";
import { answerQuestion } from "@/lib/ai";
import { today, todayForStore } from "@/lib/shared/clock";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { answerBoloQuestionText, combinedReceivedCents, outstandingCentsForOrder, type BoloFacts } from "./answer";

export { allowBoloTranscription, allowBoloTranscriptionByIp, resetBoloLimitsForTests } from "./limit";
export {
  BOLO_AUDIO_DATA_URL,
  BOLO_AUDIO_FORMATS,
  BOLO_MAX_AUDIO_BYTES,
  BOLO_MAX_DURATION_MS,
  BoloValidationError,
  boloAudioFormat,
  transcribeBoloAudio,
  validateBoloAudio,
  type BoloAudioInput,
} from "./transcribe";
export {
  answerBoloQuestionText,
  boloUnknownNameClarification,
  combinedReceivedCents,
  isActionCommand,
  outstandingCentsForOrder,
  type BoloAnswerDeps,
  type BoloFacts,
  type BoloOwed,
  type OrderObligation,
} from "./answer";

/**
 * The facts Bolo's deterministic front door needs, from this store's records only: today on the store's own
 * clock, who owes the shop (unpaid orders, net of anything verified already received), and the customer and
 * supplier names for matching. Any database failure yields empty facts (apart from today), so the Ask
 * delegate still answers the question.
 *
 * Which orders count as owed, and what has been received, follows the writers on this branch:
 * - Unpaid statuses are ABANDONED, FAILED, PENDING and PARTIALLY_PAID. Recovery and the month page chase
 *   ABANDONED/FAILED orders (lib/recovery, lib/forecast/index.ts), the forecast counts PENDING orders as
 *   money still to arrive (lib/forecast/load.ts pendingOrders), and a PARTIALLY_PAID order still owes its
 *   remainder (total minus what was received); all four are orders whose total has not been paid in full.
 *   PAID and REFUNDED orders owe nothing and are excluded (outstandingCentsForOrder also returns 0 for them).
 * - Received money on this branch is recorded by the Promise Memory writers: a verified Settlement allocated
 *   to a promise for the order (lib/promises recordSettlement/allocateSettlement, allocated by
 *   lib/store/payments.ts after a UPI success). getOutstanding there is promised minus allocated, so here the
 *   outstanding per order is totalCents minus the verified allocated sum for that order. Allocations carry
 *   either obligationId = order id, or only a promiseId whose promise points at the order, so both are read.
 * - The same receipt can also appear as a SALE ledger entry and a cumulative Order.netCents (the transitions
 *   writers; on origin/main a partial payment leaves the order PARTIALLY_PAID with netCents = received so
 *   far). combinedReceivedCents credits the largest single record so one payment is never subtracted twice.
 *   Order.netCents alone is never subtracted blindly on this branch: the seed and afterPaid set it only
 *   together with PAID, which is excluded above.
 */
async function loadBoloFacts(storeId: StoreId): Promise<BoloFacts> {
  let day: IsoDate;
  try {
    day = await todayForStore(storeId);
  } catch {
    day = today();
  }
  const empty: BoloFacts = { today: day, owed: [], customerNames: [], supplierNames: [] };
  if (!isDatabaseConfigured()) return empty;
  try {
    const db = getDb();
    const [orders, customers, payees] = await Promise.all([
      db.order.findMany({
        where: { storeId, status: { in: ["ABANDONED", "FAILED", "PENDING", "PARTIALLY_PAID"] } },
        select: {
          id: true,
          status: true,
          totalCents: true,
          netCents: true,
          dueOn: true,
          number: true,
          customer: { select: { name: true } },
        },
        orderBy: { number: "asc" },
        take: 500,
      }),
      db.customer.findMany({ where: { storeId }, select: { name: true }, take: 200 }),
      db.payee.findMany({ where: { storeId }, select: { name: true }, take: 200 }),
    ]);
    const orderIds = orders.map((o) => o.id);
    const promises =
      orderIds.length === 0
        ? []
        : await db.promise.findMany({
            where: { storeId, obligationId: { in: orderIds } },
            select: { id: true, obligationId: true, promisedAmountCents: true, promisedDate: true, createdAt: true },
          });
    // The latest promise per order (by promised day, then creation), so a promised question headlines the
    // commitment actually promised rather than the whole order total.
    const latestPromiseByOrder = new Map<string, (typeof promises)[number]>();
    for (const promise of promises) {
      if (!promise.obligationId) continue;
      const current = latestPromiseByOrder.get(promise.obligationId);
      if (
        !current ||
        promise.promisedDate > current.promisedDate ||
        (promise.promisedDate === current.promisedDate && promise.createdAt.getTime() >= current.createdAt.getTime())
      ) {
        latestPromiseByOrder.set(promise.obligationId, promise);
      }
    }
    const [allocations, ledgerSales] =
      orderIds.length === 0
        ? [[], []]
        : await Promise.all([
            db.settlementAllocation.findMany({
              where: { storeId, OR: [{ obligationId: { in: orderIds } }, { promiseId: { in: promises.map((p) => p.id) } }] },
              select: { promiseId: true, obligationId: true, amountCents: true, Settlement: { select: { verified: true } } },
            }),
            db.ledgerEntry.findMany({
              where: { storeId, orderId: { in: orderIds }, category: "SALE", direction: "IN" },
              select: { orderId: true, amountCents: true },
            }),
          ]);
    const promiseOrderById = new Map(promises.map((p) => [p.id, p.obligationId]));
    const allocatedByOrder = new Map<string, Cents>();
    for (const allocation of allocations) {
      if (!allocation.Settlement?.verified) continue;
      const orderId = allocation.obligationId ?? (allocation.promiseId ? promiseOrderById.get(allocation.promiseId) : null);
      if (!orderId) continue;
      allocatedByOrder.set(orderId, ((allocatedByOrder.get(orderId) ?? 0) + allocation.amountCents) as Cents);
    }
    const ledgerByOrder = new Map<string, Cents>();
    for (const entry of ledgerSales) {
      if (!entry.orderId) continue;
      ledgerByOrder.set(entry.orderId, ((ledgerByOrder.get(entry.orderId) ?? 0) + entry.amountCents) as Cents);
    }
    const owed: BoloFacts["owed"] = orders.flatMap((o) => {
      const receivedCents = combinedReceivedCents([allocatedByOrder.get(o.id), ledgerByOrder.get(o.id), o.netCents]);
      const amountCents = outstandingCentsForOrder({ totalCents: o.totalCents, receivedCents, status: o.status });
      if (amountCents <= 0) return []; // fully received already; no longer owed
      const latestPromise = latestPromiseByOrder.get(o.id);
      return [{
        customerName: o.customer.name,
        amountCents,
        totalCents: o.totalCents as Cents,
        receivedCents,
        dueOn: o.dueOn ?? null,
        orderNumber: o.number,
        ...(latestPromise
          ? { promisedAmountCents: latestPromise.promisedAmountCents as Cents, promisedDate: latestPromise.promisedDate as IsoDate }
          : {}),
      }];
    });
    const customerNames = [...new Set([...customers.map((c) => c.name), ...owed.map((o) => o.customerName)])];
    return { today: day, owed, customerNames, supplierNames: payees.map((p) => p.name) };
  } catch {
    return empty;
  }
}

/** Answers one Bolo question (typed or transcribed) for this visitor's shop, read-only. */
export async function answerBoloQuestion(storeId: StoreId, question: string): Promise<ChatAnswer> {
  const facts = await loadBoloFacts(storeId);
  return answerBoloQuestionText(question, facts, (q) => answerQuestion(storeId, q));
}
