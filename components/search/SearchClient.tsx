"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { InboxContact } from "@/types";
import { formatDay, isIsoDate } from "@/lib/shared/dates";

/** One hit from /api/search. Raw scores never leave lib/search, so none are shown here. */
interface MessageHit {
  id: string;
  text: string;
  sender: string | null;
  counterpartyId: string | null;
  counterpartyKind: string | null;
  occurredOn: string | null;
  sourceKind: string;
  sourceId: string;
  orderId: string | null;
}

interface SearchResult {
  hits: MessageHit[];
  mode: "semantic" | "keyword";
  sieConfigured: boolean;
}

const KIND_WORDS: Record<InboxContact["kind"], string> = {
  CUSTOMER: "customer",
  SUPPLIER: "supplier",
  STAFF: "staff",
  UNKNOWN: "unknown",
};

const SOURCE_WORDS: Record<string, string> = {
  "chat-import": "WhatsApp import",
  "whatsapp-export": "WhatsApp import",
  message: "Message",
};

function sourceWord(hit: MessageHit): string {
  return SOURCE_WORDS[hit.sourceKind] ?? hit.sourceKind;
}

function modeBanner(result: SearchResult): string {
  if (result.mode === "semantic") return "Meaning-based search";
  if (!result.sieConfigured) return "Semantic search is not set up yet. Showing exact-words matches.";
  return "Showing exact-words matches.";
}

export function SearchClient({ senders }: { senders: InboxContact[] }) {
  const [q, setQ] = useState("");
  const [counterpartyId, setCounterpartyId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sourceKind, setSourceKind] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guidance, setGuidance] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  async function runSearch() {
    const query = q.trim();
    if (!query) {
      setResult(null);
      setError(null);
      setStatus("idle");
      setGuidance("Write a few words to look for, then tap Search. Try what was said, not the exact spelling.");
      return;
    }
    if (from && to && from > to) {
      setResult(null);
      setError(null);
      setStatus("idle");
      setGuidance("The from date is after the to date. Swap them or clear one date.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setGuidance(null);
    setError(null);
    setStatus("loading");

    const params = new URLSearchParams({ q: query });
    if (counterpartyId) params.set("counterpartyId", counterpartyId);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (sourceKind) params.set("sourceKind", sourceKind);

    try {
      const res = await fetch(`/api/search?${params.toString()}`, { signal: controller.signal });
      const body = (await res.json().catch(() => ({}))) as SearchResult & { error?: string };
      if (controller.signal.aborted) return;
      if (!res.ok || !Array.isArray(body.hits)) {
        setStatus("error");
        setError(body.error ?? "Search could not finish. Nothing was changed.");
        return;
      }
      setResult({ hits: body.hits, mode: body.mode, sieConfigured: Boolean(body.sieConfigured) });
      setStatus("done");
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
      setStatus("error");
      setError("Search could not finish. Nothing was changed.");
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    void runSearch();
  }

  const people = senders.filter((s) => s.id !== null);
  const loading = status === "loading";

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-5" aria-labelledby="search-title">
        <div>
          <h2 id="search-title" className="text-base font-semibold text-slate-900">Search old messages</h2>
          <p className="text-xs text-slate-500 mt-0.5">Forwarded messages and imported WhatsApp chats for this shop.</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="search-query" className="block text-xs font-semibold text-slate-700">Words to look for</label>
          <input
            id="search-query"
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            placeholder="ghee rate, kal payment, damage"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
          />
          <p className="text-xs text-slate-500">Write what was meant. Meaning-based search also finds other words for the same thing.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="search-counterparty" className="block text-xs font-semibold text-slate-700">Who</label>
            <select
              id="search-counterparty"
              value={counterpartyId}
              onChange={(e) => setCounterpartyId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            >
              <option value="">Everyone</option>
              {people.map((s) => (
                <option key={s.id} value={s.id ?? ""}>
                  {s.name} ({KIND_WORDS[s.kind]})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="search-source" className="block text-xs font-semibold text-slate-700">Where from</label>
            <select
              id="search-source"
              value={sourceKind}
              onChange={(e) => setSourceKind(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            >
              <option value="">All</option>
              <option value="chat-import">WhatsApp imports</option>
              <option value="message">Messages</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="search-from" className="block text-xs font-semibold text-slate-700">From</label>
            <input
              id="search-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="search-to" className="block text-xs font-semibold text-slate-700">To</label>
            <input
              id="search-to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
            />
          </div>
        </div>

        {guidance ? (
          <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{guidance}</p>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center px-5 py-3 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? "Searching..." : "Search"}
        </button>
      </form>

      <section aria-live="polite" aria-label="Search results" className="space-y-4">
        {loading ? <p className="text-sm text-slate-600">Searching...</p> : null}

        {status === "error" && error ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-3">
            <p role="alert" className="text-sm text-rose-700">{error}</p>
            <button
              type="button"
              onClick={() => void runSearch()}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              Retry
            </button>
          </div>
        ) : null}

        {status === "done" && result ? (
          result.hits.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm">
              <p className="text-sm text-slate-700">No messages matched. Try other words.</p>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs font-semibold text-slate-600">{modeBanner(result)}</p>
              <ul className="space-y-3">
                {result.hits.map((hit) => {
                  const day = hit.occurredOn !== null && isIsoDate(hit.occurredOn) ? hit.occurredOn : null;
                  const isImport = hit.sourceKind === "chat-import" || hit.sourceKind === "whatsapp-export";
                  return (
                    <li key={hit.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm space-y-2 min-w-0">
                      <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">{hit.text}</p>
                      <p className="text-xs text-slate-500 break-words">
                        {hit.sender ?? "Unknown"} - {day ? formatDay(day) : sourceWord(hit)}
                      </p>
                      {isImport ? (
                        <Link href="/inbox" className="inline-block text-sm font-semibold text-blue-600 hover:underline">
                          Open the inbox
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
