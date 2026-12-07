import type { Metadata } from "next";
import type { InboxContact } from "@/types";
import { SearchClient } from "@/components/search/SearchClient";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { listSenders } from "@/lib/inbox";

export const metadata: Metadata = { title: "Search messages - tmrw" };

/**
 * Search old messages by what they meant, not the exact words. Results come from this visitor's own shop copy only.
 */
export default async function SearchPage() {
  const storeId = await getVisitorStoreId();
  let senders: InboxContact[] = [];
  try {
    await ensureStore(storeId);
    senders = await listSenders(storeId);
  } catch (error) {
    console.error("[search] could not load the shop's contacts:", error instanceof Error ? error.message : error);
  }

  return (
    <div className="max-w-[1120px] mx-auto space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-600">Search</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black text-slate-900 tracking-tight">Find it by what it meant, not the exact words.</h1>
        <p className="max-w-[70ch] text-sm sm:text-base text-slate-600 leading-relaxed">
          Old messages the shop forwarded and chats imported from WhatsApp, in one place. Write it the way the sender might
          have meant it, then narrow it by person or date if you need to.
        </p>
      </div>
      <SearchClient senders={senders} />
    </div>
  );
}
