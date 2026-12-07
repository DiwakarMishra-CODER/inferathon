import type { IsoDate, StoreId } from "@/types";
import { resolveDay } from "@/lib/inbox";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { today } from "@/lib/shared/clock";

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

export async function handleSupplierResponse(
  storeId: StoreId,
  payeeId: string,
  responseText: string,
  recoveryActionId?: string | null,
): Promise<SupplierResponseResult> {
  const todayDate = today();
  const parsed = parseSupplierResponse(responseText, todayDate);

  let actionId = recoveryActionId ?? null;
  if (!actionId && isDatabaseConfigured()) {
    const db = getDb();
    const existing = await db.recoveryAction.findFirst({
      where: { storeId, payeeId, status: "WAITING" },
      orderBy: { createdAt: "desc" },
    });
    actionId = existing?.id ?? null;
  }

  let dueId: string | null = null;
  if (isDatabaseConfigured()) {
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
        respondedAt: new Date(),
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