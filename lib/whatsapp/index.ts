/**
 * lib/whatsapp: real WhatsApp. Meta's WhatsApp Cloud API sends every message that reaches the shop's number to
 * /api/whatsapp/webhook; messages from a phone linked with a code from the owner's /inbox are read by the inbox agent,
 * wait on /inbox for the owner like a forwarded one, and get a short reply on that phone. tmrw never messages anyone
 * else: reminders stay in the simulated outbox, so a real customer can't be messaged by mistake. README.md has the setup.
 */
import type { StoreId, WhatsAppView } from "@/types";
import { isInboxReady, listSenders, readForwardedMessage } from "@/lib/inbox";
import { isDatabaseConfigured } from "@/lib/shared/db";
import { checkOutgoing } from "@/lib/sie";
import { getEnv } from "@/lib/shared/env";
import { findLink, finish, phoneKeyWith, setPlaysAs, start, unlink, useCode, viewFor } from "./links";
import { downloadMedia } from "./media";
import { receive, type ReceiveDeps } from "./receive";
import { markSeen, sendText } from "./send";
import type { Arrival } from "./webhook";

export { arrivalsIn, signatureOk, subscriptionReply, type Arrival } from "./webhook";

interface WhatsAppConfig {
  number: string;
  verifyToken: string;
  appSecret: string;
  accessToken: string;
  /** The live site's inbox, linked in replies. */
  inboxUrl: string;
}

/** All four keys and a database, or null: the feature is off and forwarding on /inbox still works. */
export function whatsAppConfig(): WhatsAppConfig | null {
  const env = getEnv();
  if (!env.WHATSAPP_NUMBER || !env.WHATSAPP_VERIFY_TOKEN || !env.WHATSAPP_APP_SECRET || !env.WHATSAPP_ACCESS_TOKEN || !isDatabaseConfigured()) return null;
  return {
    number: env.WHATSAPP_NUMBER,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN,
    appSecret: env.WHATSAPP_APP_SECRET,
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    inboxUrl: `${env.APP_URL.replace(/\/$/, "")}/inbox`,
  };
}

function liveDeps(config: WhatsAppConfig): ReceiveDeps {
  return {
    phoneKey: (from) => phoneKeyWith(config.appSecret, from),
    useCode,
    findLink,
    start,
    finish,
    download: (mediaId) => downloadMedia(mediaId, config.accessToken),
    ready: isInboxReady,
    read: readForwardedMessage,
    seen: async (a) => {
      if (a.phoneNumberId) await markSeen(a.phoneNumberId, a.id, config.accessToken);
    },
    reply: async (a, body) => {
      if (!a.phoneNumberId) return;
      // Built by code from the agent's result, and still read by the guard model before it goes out.
      const check = await checkOutgoing(body, "owner_reply");
      if (!check.ok) {
        console.error(`[whatsapp] reply held back: ${check.note}`);
        return;
      }
      await sendText(a.phoneNumberId, a.from, body, a.id, config.accessToken);
    },
    inboxUrl: config.inboxUrl,
  };
}

/** Handles one webhook call's messages, one at a time. Logs outcomes, never phone numbers or message text. */
export async function receiveAll(arrivals: readonly Arrival[]): Promise<void> {
  const config = whatsAppConfig();
  if (!config) return;
  const deps = liveDeps(config);
  for (const a of arrivals) {
    try {
      const outcome = await receive(a, deps);
      console.info(`[whatsapp] ${a.kind.toLowerCase()} message: ${outcome}`);
    } catch (error) {
      console.error("[whatsapp] a message couldn't be handled:", error instanceof Error ? error.message : error);
    }
  }
}

/** What /inbox shows: the number, this copy's link and its latest messages. Null when the feature is off. */
export async function whatsAppView(storeId: StoreId): Promise<WhatsAppView | null> {
  const config = whatsAppConfig();
  return config ? viewFor(storeId, config.number) : null;
}

export class NotAContact extends Error {}

/** Asks for a link code that makes the visitor's phone play `playsAs` (one of the shop's contacts). */
export async function choosePlaysAs(storeId: StoreId, playsAs: string): Promise<WhatsAppView | null> {
  const config = whatsAppConfig();
  if (!config) return null;
  const senders = await listSenders(storeId);
  if (!senders.some((s) => s.name === playsAs)) throw new NotAContact("Pick one of the shop's suppliers, customers or staff.");
  await setPlaysAs(storeId, playsAs);
  return viewFor(storeId, config.number);
}

/** Unlinks the visitor's phone: its messages are ignored from now on. */
export async function unlinkPhone(storeId: StoreId): Promise<WhatsAppView | null> {
  const config = whatsAppConfig();
  if (!config) return null;
  await unlink(storeId);
  return viewFor(storeId, config.number);
}
