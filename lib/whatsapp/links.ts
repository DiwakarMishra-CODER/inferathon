import { createHmac, randomInt } from "node:crypto";
import type { InboxResult, StoreId, WhatsAppArrival, WhatsAppView } from "@/types";
import { Prisma } from "@/generated/prisma/client";
import { getDb } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";
import type { ReceiveDeps } from "./receive";
import { CODE_ALPHABET, CODE_LENGTH } from "./webhook";

/**
 * The database side of real WhatsApp: link codes, linked phones and the messages they sent. Phone numbers are never
 * stored: a phone is known only by an HMAC of its WhatsApp id, keyed with the app secret.
 */

/** A link code works for this long after the visitor asks for it. */
export const CODE_TTL_MS = 30 * 60 * 1000;
/** A message still "reading" after this long was cut off (a restart); the inbox says so instead of waiting forever. */
const STUCK_MS = 3 * 60 * 1000;
const SHOWN = 8;

const knownError = (e: unknown, code: string) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === code;

export function phoneKeyWith(secret: string, from: string): string {
  return createHmac("sha256", secret).update(`whatsapp-phone:${from}`).digest("hex");
}

export function newCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export async function useCode(code: string, phoneKey: string): Promise<{ storeId: StoreId; playsAs: string } | null> {
  const now = realNow();
  return getDb().$transaction(async (tx) => {
    const link = await tx.whatsAppLink.findUnique({ where: { code } });
    if (!link?.codeAt || now.getTime() - link.codeAt.getTime() > CODE_TTL_MS) return null;
    // One phone, one copy: linking here unlinks it anywhere else.
    await tx.whatsAppLink.updateMany({ where: { phoneKey, storeId: { not: link.storeId } }, data: { phoneKey: null, linkedAt: null } });
    await tx.whatsAppLink.update({ where: { storeId: link.storeId }, data: { phoneKey, linkedAt: now, code: null, codeAt: null } });
    return { storeId: link.storeId, playsAs: link.playsAs };
  });
}

export async function findLink(phoneKey: string): Promise<{ storeId: StoreId; playsAs: string } | null> {
  const link = await getDb().whatsAppLink.findUnique({ where: { phoneKey }, select: { storeId: true, playsAs: true } });
  return link ?? null;
}

export const start: ReceiveDeps["start"] = async (row) => {
  try {
    await getDb().whatsAppMessage.create({ data: row });
    return true;
  } catch (error) {
    // P2002: Meta sent this message before. P2003: the copy it was linked to has been cleaned up.
    if (knownError(error, "P2002") || knownError(error, "P2003")) return false;
    throw error;
  }
};

export const finish: ReceiveDeps["finish"] = async (id, update) => {
  await getDb().whatsAppMessage.update({
    where: { id },
    data: {
      status: update.status,
      note: update.note ?? null,
      changeId: update.changeId ?? null,
      ...(update.result ? { result: update.result as unknown as Prisma.InputJsonValue } : {}),
    },
  });
};

/**
 * Changes who the phone plays. A linked phone, or a code still waiting to be sent, keeps its link or its code (a code
 * that changed under the visitor's feet made their first try fail); otherwise a new code is made.
 */
export async function setPlaysAs(storeId: StoreId, playsAs: string): Promise<void> {
  const db = getDb();
  const row = await db.whatsAppLink.findUnique({ where: { storeId }, select: { phoneKey: true, code: true, codeAt: true } });
  const codeWaiting = Boolean(row?.code && row.codeAt && realNow().getTime() - row.codeAt.getTime() <= CODE_TTL_MS);
  if (row?.phoneKey || codeWaiting) {
    await db.whatsAppLink.update({ where: { storeId }, data: { playsAs } });
    return;
  }
  for (let attempt = 1; ; attempt++) {
    const code = newCode();
    const codeAt = realNow();
    try {
      await db.whatsAppLink.upsert({ where: { storeId }, create: { storeId, playsAs, code, codeAt }, update: { playsAs, code, codeAt } });
      return;
    } catch (error) {
      if (!knownError(error, "P2002") || attempt >= 3) throw error;
    }
  }
}

export async function unlink(storeId: StoreId): Promise<void> {
  await getDb().whatsAppLink.deleteMany({ where: { storeId } });
}

export async function viewFor(storeId: StoreId, number: string, joinPhrase: string | null = null): Promise<WhatsAppView> {
  const db = getDb();
  const [link, rows] = await Promise.all([
    db.whatsAppLink.findUnique({ where: { storeId } }),
    db.whatsAppMessage.findMany({ where: { storeId }, orderBy: { receivedAt: "desc" }, take: SHOWN }),
  ]);
  const now = realNow().getTime();
  const codeLive = Boolean(link?.code && link.codeAt && now - link.codeAt.getTime() <= CODE_TTL_MS);
  const messages: WhatsAppArrival[] = rows.map((r) => {
    const stuck = r.status === "READING" && now - r.receivedAt.getTime() > STUCK_MS;
    return {
      id: r.id,
      kind: r.kind,
      status: stuck ? "FAILED" : r.status,
      playsAs: r.playsAs,
      text: r.text,
      note: stuck ? "tmrw stopped before it finished reading this. Forward it here instead." : r.note,
      result: (r.result as unknown as InboxResult | null) ?? null,
      receivedAt: r.receivedAt.toISOString(),
    };
  });
  return {
    number,
    joinPhrase,
    playsAs: link?.playsAs ?? null,
    linked: Boolean(link?.phoneKey),
    code: codeLive ? link!.code : null,
    codeExpiresAt: codeLive ? new Date(link!.codeAt!.getTime() + CODE_TTL_MS).toISOString() : null,
    messages,
  };
}
