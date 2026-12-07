import type { Metadata } from "next";
import type { InboxChange, InboxContact, WhatsAppView } from "@/types";
import { InboxAgent } from "@/components/app/InboxAgent";
import { ChatImport } from "@/components/chatimport/ChatImport";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { INBOX_MODELS, INBOX_SAMPLES, KIND_WORDS, isInboxReady, listInboxChanges, listSenders } from "@/lib/inbox";
import { isDatabaseConfigured } from "@/lib/shared/db";
import { whatsAppView } from "@/lib/whatsapp";

export const metadata: Metadata = { title: "Inbox - tmrw" };

/**
 * The inbox: the owner forwards what arrived on WhatsApp (a text, a voice note, a bill photo, a payment screenshot) and
 * watches the agent read it, check it and work out what it changes in the month.
 */
export default async function InboxPage() {
  const storeId = await getVisitorStoreId();
  let senders: InboxContact[] = [];
  let changes: InboxChange[] = [];
  let whatsapp: WhatsAppView | null = null;
  try {
    await ensureStore(storeId);
    [senders, changes] = await Promise.all([listSenders(storeId), listInboxChanges(storeId)]);
    whatsapp = await whatsAppView(storeId);
  } catch (error) {
    console.error("[inbox] could not load the shop's contacts:", error instanceof Error ? error.message : error);
  }

  return (
    <div className="max-w-[1120px] mx-auto space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-600">Inbox</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black text-slate-900 tracking-tight">Forward it. tmrw works out what it changes.</h1>
        <p className="max-w-[70ch] text-sm sm:text-base text-slate-600 leading-relaxed">
          A WhatsApp text, a voice note or a bill photo, in Hindi, Hinglish or English. Small models read it, code checks every amount
          against your own records, and you see each step. Nothing in your month changes until you keep it.
        </p>
      </div>
      <InboxAgent
        ready={isInboxReady()}
        canKeep={isDatabaseConfigured()}
        changes={changes}
        senders={senders}
        samples={INBOX_SAMPLES}
        kindWords={KIND_WORDS}
        models={Object.values(INBOX_MODELS)}
        whatsapp={whatsapp}
      />
      {/* Below the agent, so forwarding one message stays the first thing on the page. */}
      <ChatImport senders={senders} />
    </div>
  );
}
