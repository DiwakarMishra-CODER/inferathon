import type { IsoDate, StoreId } from "@/types";
import { resolveDay } from "@/lib/inbox";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { realNow, today, todayForStore } from "@/lib/shared/clock";

export interface ParsedSupplierResponse {
  accepted: boolean;
  refused: boolean;
  date: IsoDate | null;
  vague: boolean;
  note: string | null;
}

const ACCEPT = /\b(?:ok|okay|theek|thik|haan|han|yes|fine|done|kar denge|de denge|kar dunga|de dunga|ho jayega|ho jayegi)\b|ठीक|हाँ|हां|कर देंगे|दे देंगे|हो जाएगा/i;
// A bare "no" mid-sentence ("Bill no 42") is not a refusal: the short refusal
// words only count at the start of a line/sentence or after punctuation.
const REFUSE = /(?:^|[,;:]\s*)(?:no|nahi|nahin|nako)(?![A-Za-z])|(?:^|[,;:]\s*)(?:नहीं|नही|मना)(?![\u0900-\u097F])|\b(?:can't|cannot|not possible|abhi nahi)\b|नहीं होगा|नही होगा/im;

export function parseSupplierResponse(text: string, todayDate: IsoDate = today()): ParsedSupplierResponse {
  let day = resolveDay(text, todayDate);
  if (!day.date && !day.vague) {
    const numbered = text.replace(/(?<!\d)(\d{1,2})(?!\d)/, "$1th");
    day = resolveDay(numbered, todayDate);
  }
  if (!day.date && !day.vague) day = resolveDay(`${text} tareek`, todayDate);
  return {
    accepted: ACCEPT.test(text) && !REFUSE.test(text),
    refused: REFUSE.test(text) && !ACCEPT.test(text),
    date: day.date,
    vague: day.vague,
    note: day.note,
  };
}

export interface SupplierResponseResult {
  recoveryActionId: string | null;
  status: "ACCEPTED" | "REFUSED" | "WAITING" | "EXPIRED";
  newDueOn: IsoDate | null;
  dueId: string | null;
  payeeId: string;
  message: string;
}

/** A WAITING supplier ask, as little of it as the linkage needs. */
export interface WaitingSupplierAction {
  id: string;
  dueId: string | null;
}

/**
 * Which waiting ask a supplier reply belongs to. An explicit recovery action id wins; otherwise an exact
 * (payee, due) match when the caller knows the due; otherwise the latest-per-payee fallback applies ONLY when
 * exactly one ask is waiting, so a reply is never attached to a guessed bill when several are open. Pure.
 */
export function pickWaitingSupplierAction(
  waiting: readonly WaitingSupplierAction[],
  recoveryActionId?: string | null,
  dueId?: string | null,
): WaitingSupplierAction | null {
  if (recoveryActionId) return waiting.find((a) => a.id === recoveryActionId) ?? null;
  if (dueId) {
    const exact = waiting.filter((a) => a.dueId === dueId);
    if (exact.length === 1) return exact[0]!;
  }
  return waiting.length === 1 ? waiting[0]! : null;
}

export async function handleSupplierResponse(
  storeId: StoreId,
  payeeId: string,
  responseText: string,
  recoveryActionId?: string | null,
  dueIdHint?: string | null,
): Promise<SupplierResponseResult> {
  // Dates in the reply ("12 ko de dena") resolve against this shop's own business date, never the global demo
  // date: a visitor who advanced their copy reads their reply against their day. Callers need pass nothing.
  const todayDate = await todayForStore(storeId);
  const parsed = parseSupplierResponse(responseText, todayDate);

  // Linkage: an explicit action id (when a caller can supply one) must belong to this store and this supplier;
  // otherwise match WAITING by (store, payee, due) exactly, falling back to the single waiting ask only when
  // there is exactly one. The returned dueId is the matched action's own due, not a guessed next bill.
  let matched: WaitingSupplierAction | null = null;
  if (isDatabaseConfigured()) {
    const db = getDb();
    if (recoveryActionId) {
      const byId = await db.recoveryAction.findFirst({
        where: { id: recoveryActionId, storeId },
        select: { id: true, payeeId: true, dueId: true },
      });
      if (byId && (byId.payeeId === null || byId.payeeId === payeeId)) matched = { id: byId.id, dueId: byId.dueId };
    } else {
      const waiting = await db.recoveryAction.findMany({
        where: { storeId, payeeId, status: "WAITING" },
        orderBy: { createdAt: "desc" },
        select: { id: true, dueId: true },
      });
      matched = pickWaitingSupplierAction(waiting, null, dueIdHint ?? null);
    }
  }
  const actionId = matched?.id ?? null;

  let dueId: string | null = matched?.dueId ?? null;
  if (!dueId && isDatabaseConfigured()) {
    const db = getDb();
    // Find the payee's next unpaid due.
    const dues = await db.due.findMany({ where: { storeId, payeeId, status: { not: "PAID" } }, orderBy: { dueOn: "asc" } });
    dueId = dues[0]?.id ?? null;
  }

  let status: SupplierResponseResult["status"] = "WAITING";
  if (parsed.refused) status = "REFUSED";
  else if (parsed.accepted) status = "ACCEPTED";
  else if (parsed.vague) status = "WAITING";

  if (isDatabaseConfigured() && actionId) {
    const db = getDb();
    await db.recoveryAction.updateMany({
      where: { id: actionId, storeId },
      data: {
        status,
        supplierResponse: responseText.slice(0, 1_500),
        respondedAt: realNow(),
        attempts: { increment: 1 },
      },
    });
  }

  const newDueOn = status === "ACCEPTED" ? parsed.date : null;
  const message =
    status === "REFUSED"
      ? `${payeeId} refused the delay.`
      : status === "ACCEPTED"
        ? parsed.date
          ? `Agreed to pay on ${parsed.date}.`
          : "Agreed, but no day was given; ask again."
        : "No clear answer yet; ask again later.";

  return { recoveryActionId: actionId, status, newDueOn, dueId, payeeId, message };
}

export const handleSupplierReply = handleSupplierResponse;