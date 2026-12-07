/**
 * lib/whatsapp: real WhatsApp. Twilio's WhatsApp sandbox (/api/whatsapp/twilio) or Meta's WhatsApp Cloud API
 * (/api/whatsapp/webhook) sends every message that reaches the shop's number here; messages from a phone linked with a
 * code from the owner's /inbox are read by the inbox agent, wait on /inbox for the owner like a forwarded one, and get
 * a short reply on that phone. tmrw never messages anyone else: reminders stay in the simulated outbox, so a real
 * customer can't be messaged by mistake. README.md has the setup.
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
import { downloadTwilioMedia, sendTwilioText } from "./twilio";
import type { Arrival } from "./webhook";

export { arrivalsIn, signatureOk, subscriptionReply, type Arrival } from "./webhook";
export { twilioArrival, twilioSignatureOk } from "./twilio";

type WhatsAppConfig =
  | { provider: "meta"; number: string; verifyToken: string; appSecret: string; accessToken: string; inboxUrl: string; joinPhrase: null }
  | { provider: "twilio"; number: string; sid: string; authToken: string; from: string; inboxUrl: string; joinPhrase: string | null };

/**
 * Twilio's sandbox when its keys are set (no business verification needed), else Meta's Cloud API with all four of
 * its keys, else null: the feature is off and forwarding on /inbox still works. Both need the database.
 */
export function whatsAppConfig(): WhatsAppConfig | null {
  const env = getEnv();
  if (!isDatabaseConfigured()) return null;
  const inboxUrl = `${env.APP_URL.replace(/\/$/, "")}/inbox`;
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) {
    const from = env.TWILIO_WHATSAPP_FROM ?? "whatsapp:+14155238886";
    return {
      provider: "twilio",
      number: from.replace(/^whatsapp:/, ""),
      sid: env.TWILIO_ACCOUNT_SID,
      authToken: env.TWILIO_AUTH_TOKEN,
      from,
      inboxUrl,
      joinPhrase: env.TWILIO_SANDBOX_JOIN ?? null,
    };
  }
  if (!env.WHATSAPP_NUMBER || !env.WHATSAPP_VERIFY_TOKEN || !env.WHATSAPP_APP_SECRET || !env.WHATSAPP_ACCESS_TOKEN) return null;
  return {
    provider: "meta",
    number: env.WHATSAPP_NUMBER,
    verifyToken: env.WHATSAPP_VERIFY_TOKEN,
    appSecret: env.WHATSAPP_APP_SECRET,
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    inboxUrl,
    joinPhrase: null,
  };
}

/** The Meta keys, or null when Twilio (or nothing) is in use: the Meta webhook then answers 404. */
export function metaConfig() {
  const config = whatsAppConfig();
  return config?.provider === "meta" ? config : null;
}

/** The Twilio keys, or null when Meta (or nothing) is in use. */
export function twilioConfig() {
  const config = whatsAppConfig();
  return config?.provider === "twilio" ? config : null;
}

function liveDeps(config: WhatsAppConfig): ReceiveDeps {
  // Replies are built by code from the agent's result, and still read by the guard model before they go out.
  const guarded = async (body: string): Promise<boolean> => {
    const check = await checkOutgoing(body, "owner_reply");
    if (!check.ok) console.error(`[whatsapp] reply held back: ${check.note}`);
    return check.ok;
  };
  const shared = { useCode, findLink, start, finish, ready: isInboxReady, read: readForwardedMessage, inboxUrl: config.inboxUrl };
  if (config.provider === "twilio") {
    return {
      ...shared,
      phoneKey: (from) => phoneKeyWith(config.authToken, from),
      download: (url) => downloadTwilioMedia(url, config.sid, config.authToken),
      // Twilio's sandbox has no read receipts to send.
      seen: async () => {},
      reply: async (a, body) => {
        if (await guarded(body)) await sendTwilioText(config.sid, config.authToken, config.from, a.from, body);
      },
    };
  }
  return {
    ...shared,
    phoneKey: (from) => phoneKeyWith(config.appSecret, from),
    download: (mediaId) => downloadMedia(mediaId, config.accessToken),
    seen: async (a) => {
      if (a.phoneNumberId) await markSeen(a.phoneNumberId, a.id, config.accessToken);
    },
    reply: async (a, body) => {
      if (!a.phoneNumberId) return;
      if (await guarded(body)) await sendText(a.phoneNumberId, a.from, body, a.id, config.accessToken);
    },
  };
}

/**
 * Twilio: reads one message and gives back the reply to put in the webhook's own answer (TwiML). Twilio's trial
 * WhatsApp number refuses free text through its API (21654, it wants a template), but a reply in the answer to the
 * message goes through. Waits up to `waitMs` (Twilio gives up after 15 s); if the reading isn't done by then it
 * carries on in the background (`later`), lands on /inbox as usual, and the phone gets no reply. The guard model still
 * reads every reply first.
 */
export function receiveForTwilio(arrival: Arrival, waitMs = 11_000): { reply: Promise<string | null>; later: Promise<void> } {
  const config = whatsAppConfig();
  if (!config || config.provider !== "twilio") return { reply: Promise.resolve(null), later: Promise.resolve() };
  let answer: string | null = null;
  let answered = false;
  const deps: ReceiveDeps = {
    ...liveDeps(config),
    reply: async (_a, body) => {
      const check = await checkOutgoing(body, "owner_reply");
      if (!check.ok) {
        console.error(`[whatsapp] reply held back: ${check.note}`);
        return;
      }
      if (!answered) answer = body;
    },
  };
  const work = receive(arrival, deps).then(
    (outcome) => console.info(`[whatsapp] ${arrival.kind.toLowerCase()} message: ${outcome}`),
    (error) => console.error("[whatsapp] a message couldn't be handled:", error instanceof Error ? error.message : error),
  );
  const reply = Promise.race([work.then(() => answer), new Promise<null>((r) => setTimeout(() => r(null), waitMs))]).then((a) => {
    answered = true;
    return a;
  });
  return { reply, later: work };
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
  return config ? viewFor(storeId, config.number, config.joinPhrase) : null;
}

export class NotAContact extends Error {}

/** Asks for a link code that makes the visitor's phone play `playsAs` (one of the shop's contacts). */
export async function choosePlaysAs(storeId: StoreId, playsAs: string): Promise<WhatsAppView | null> {
  const config = whatsAppConfig();
  if (!config) return null;
  const senders = await listSenders(storeId);
  if (!senders.some((s) => s.name === playsAs)) throw new NotAContact("Pick one of the shop's suppliers, customers or staff.");
  await setPlaysAs(storeId, playsAs);
  return viewFor(storeId, config.number, config.joinPhrase);
}

/** Unlinks the visitor's phone: its messages are ignored from now on. */
export async function unlinkPhone(storeId: StoreId): Promise<WhatsAppView | null> {
  const config = whatsAppConfig();
  if (!config) return null;
  await unlink(storeId);
  return viewFor(storeId, config.number, config.joinPhrase);
}
