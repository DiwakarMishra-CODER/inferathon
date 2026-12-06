/**
 * lib/bolo: Bolo, the owner's spoken questions. A short recording is read by SIE Whisper (transcribe.ts), then
 * the transcript is answered as a read-only question: code refuses action commands, answers what customers owe
 * from the shop's own records, clarifies unknown names, and passes everything else to the existing Ask engine
 * (lib/ai). Speaking never sends a message and never moves money; those still go through the Margin Guard.
 */
import type { ChatAnswer, IsoDate, StoreId } from "@/types";
import { answerQuestion } from "@/lib/ai";
import { today, todayForStore } from "@/lib/shared/clock";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { answerBoloQuestionText, type BoloFacts } from "./answer";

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
  isActionCommand,
  type BoloAnswerDeps,
  type BoloFacts,
  type BoloOwed,
} from "./answer";

/**
 * The facts Bolo's deterministic front door needs, from this store's records only: today on the store's own
 * clock, who owes the shop (unpaid orders), and the customer and supplier names for matching. Any database
 * failure yields empty facts (apart from today), so the Ask delegate still answers the question.
 *
 * Verified against prisma/schema.prisma: Order.status is ABANDONED | FAILED | PENDING | PAID | REFUNDED,
 * Order.totalCents is the order total, Order.dueOn is nullable, Payee.name and Customer.name are the display
 * names. netCents is what actually arrived once an order is PAID (types/index.ts), so it must NOT be
 * subtracted here: for unpaid orders the amount owed is totalCents, exactly as lib/recovery and the planner
 * count it.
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
        where: { storeId, status: { in: ["ABANDONED", "FAILED"] } },
        select: {
          totalCents: true,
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
    const owed: BoloFacts["owed"] = orders.map((o) => ({
      customerName: o.customer.name,
      amountCents: o.totalCents,
      dueOn: o.dueOn ?? null,
      orderNumber: o.number,
    }));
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
