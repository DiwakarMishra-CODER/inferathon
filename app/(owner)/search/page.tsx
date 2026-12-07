import type { Metadata } from "next";
import { SearchMessages } from "@/components/search/SearchMessages";
import { isSearchReady, MAX_QUERY_LENGTH } from "@/lib/search";

export const metadata: Metadata = { title: "Search messages - tmrw" };

/**
 * Search old messages (B11): ask in any language what someone said ("Ghee wale ne rate ke baare mein kya bola
 * tha?") and see the kept messages that answer it, best first. Read-only.
 */
export default function SearchPage() {
  return (
    <div className="max-w-[880px] mx-auto space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-600">Search messages</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black text-slate-900 tracking-tight">What did they say about it?</h1>
        <p className="max-w-[70ch] text-sm sm:text-base text-slate-600 leading-relaxed">
          Ask in Hindi, Hinglish or English. tmrw looks through the messages you kept on the inbox and shows the ones that
          answer it, best first. Searching never changes anything.
        </p>
      </div>
      <SearchMessages ready={isSearchReady()} maxLength={MAX_QUERY_LENGTH} />
    </div>
  );
}
