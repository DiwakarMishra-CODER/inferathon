/**
 * lib/ai: Ask chat, explanations and reminder drafts.
 * AI never calculates money and never moves money (AGENTS.md sections 3 and 5): it answers through read-only tools
 * that return numbers calculated by lib/forecast, and code checks every word it writes. Every function falls back to
 * calculated numbers or a template when the model is off, slow, wrong or failing.
 */
import type { ChatAnswer, Forecast, RecurringPayee, ReminderDraft, StoreId } from "@/types";
import { canAfford, getDues, getForecast, getIncomingPromises, getPatternEvidence, listRecentPayments, previewAdjustments, type PatternEvidence } from "@/lib/forecast";
import { today } from "@/lib/shared/clock";
import { answerWith, type AskData } from "./ask";
import { explainRegularPayment as explainPayee, explainRisk as explainRiskWith, explainShortfall as explainGap, type RiskFacts } from "./explain";
import { allowAiAnswer } from "./limit";
import { getLanguageModel } from "./model";
import { draftReminder as draft, type DraftInput } from "./reminder";
import { draftSupplierExtension as draftSupplier, type SupplierExtensionInput } from "./supplier";

/** The budgeted model itself: for the inbox accuracy test's plain-Gemini baseline (evals/inbox). */
export { getGeminiLanguageModel, getGeminiModelId, getLanguageModel, getModelId, getSieChatModelId, isAiConfigured } from "./model";
export { SUGGESTED_QUESTIONS, type AskData } from "./ask";
export { reminderTemplate, type DraftInput } from "./reminder";
export { supplierExtensionTemplate, supplierMessageProblem, type SupplierExtensionInput, type SupplierExtensionLanguage } from "./supplier";
export { regularPaymentTemplate, riskTemplate, shortfallTemplate, type RiskFacts } from "./explain";
export { PII_MODEL } from "./shield";

async function liveData(storeId: StoreId): Promise<AskData> {
  return {
    today: await today(storeId),
    forecast: () => getForecast(storeId),
    dues: () => getDues(storeId),
    canAfford: (amountCents, date) => canAfford(storeId, amountCents, date),
    recentPayments: () => listRecentPayments(storeId),
    incomingPromises: () => getIncomingPromises(storeId),
    previewAdjustments: (adjustments) => previewAdjustments(storeId, adjustments),
  };
}

const LIMIT_NOTE = "You've asked a lot in a few minutes, so this answer comes straight from your numbers.";

/** Answers an owner's question from their own numbers. Rate-limited per visitor; never throws for an AI problem. */
export async function answerQuestion(storeId: StoreId, question: string): Promise<ChatAnswer> {
  const model = getLanguageModel();
  const note = model && !allowAiAnswer(storeId) ? LIMIT_NOTE : undefined;
  return answerWith(question, await liveData(storeId), model, note);
}

/** A drafted reminder (checked by code), or the template. Code inserts the UPI link at {payment_link}. */
export async function draftReminder(input: DraftInput): Promise<ReminderDraft> {
  return draft(input, getLanguageModel());
}

/** A drafted supplier extension message (checked by code), or the template. It asks for more time; it moves no money and no due date. */
export async function draftSupplierExtension(input: SupplierExtensionInput): Promise<ReminderDraft> {
  return draftSupplier(input, getLanguageModel());
}

/** One line on why the first short day is short, shown under the headline. Null when nothing is short. */
export async function explainShortfall(forecast: Forecast): Promise<string | null> {
  return explainGap(forecast, getLanguageModel());
}

/** One line per found payee on what the pattern rests on, keyed by payee id. */
export async function explainRegularPayments(storeId: StoreId, payees: RecurringPayee[]): Promise<Record<string, string>> {
  const evidence = new Map<string, PatternEvidence>((await getPatternEvidence(storeId).catch(() => [])).map((e) => [e.payeeId, e]));
  const model = getLanguageModel();
  const pairs = await Promise.all(payees.map(async (p) => [p.id, evidence.has(p.id) ? await explainPayee(p, evidence.get(p.id)!, model) : null] as const));
  return Object.fromEntries(pairs.filter((x): x is [string, string] => x[1] !== null));
}

/** One line on why the risk check wants to hold an order (the flags are code's; this only words them). */
export async function explainRisk(facts: RiskFacts): Promise<string> {
  return explainRiskWith(facts, getLanguageModel());
}
