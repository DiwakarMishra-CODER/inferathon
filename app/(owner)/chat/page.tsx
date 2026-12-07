import type { Metadata } from "next";
import { ChatImport } from "@/components/chat/ChatImport";
import { MAX_FOR_AGENT } from "@/lib/chat";
import { isInboxReady } from "@/lib/inbox";

export const metadata: Metadata = { title: "Read a whole chat - tmrw" };

/**
 * Read a whole chat (B10): upload a WhatsApp "Export chat" file and see what it leaves open: promises not kept,
 * payments not verified, orders not recorded, adjustments not made. Nothing is saved.
 */
export default function ChatPage() {
  return (
    <div className="max-w-[880px] mx-auto space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-600">Read a whole chat</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black text-slate-900 tracking-tight">What did this chat leave open?</h1>
        <p className="max-w-[70ch] text-sm sm:text-base text-slate-600 leading-relaxed">
          Export a WhatsApp chat (open the chat, tap More, then Export chat, Without media) and choose the file. Code splits
          it and skips small talk; the inbox agent reads only messages about money, at most {MAX_FOR_AGENT}. Then tmrw checks
          them against your records today. Nothing in your month changes.
        </p>
      </div>
      <ChatImport ready={isInboxReady()} />
    </div>
  );
}
