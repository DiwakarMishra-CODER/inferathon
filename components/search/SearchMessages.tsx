"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";

export interface SearchHitView {
  id: string;
  text: string;
  score: number;
  strength: "Strong" | "Close" | "Weak";
  from: string | null;
}

interface SearchResponse {
  query: string;
  hits: SearchHitView[];
  ambiguous: boolean;
  models: { embedding: string; reranker: string };
}

type Status = { kind: "idle" } | { kind: "searching" } | { kind: "done"; result: SearchResponse } | { kind: "error"; message: string };

export const SEARCH_EXAMPLES = ["Ghee wale ne rate ke baare mein kya bola tha?", "Shaadi wala order kab tak pay hoga?", "दूध का बिल कब देना है?"];

const STRENGTH_STYLE: Record<SearchHitView["strength"], string> = {
  Strong: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  Close: "bg-amber-50 text-amber-800 ring-amber-200",
  Weak: "bg-slate-50 text-slate-600 ring-slate-200",
};

export function SearchMessages({ ready, maxLength }: { ready: boolean; maxLength: number }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function run(q: string) {
    const question = q.trim();
    if (!question) return;
    setQuery(question);
    setStatus({ kind: "searching" });
    try {
      const res = await fetch("/api/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: question }) });
      const data = (await res.json().catch(() => null)) as (SearchResponse & { error?: string }) | null;
      if (!res.ok || !data || data.error) setStatus({ kind: "error", message: data?.error ?? "Couldn't search your messages just now." });
      else setStatus({ kind: "done", result: data });
    } catch {
      setStatus({ kind: "error", message: "Couldn't reach tmrw. Check your connection and try again." });
    }
  }

  if (!ready) {
    return (
      <p role="status" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
        Search isn&apos;t set up yet: it needs an SIE key (SIE_API_KEY). Everything else in tmrw still works.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(query);
        }}
      >
        <label htmlFor="search-query" className="sr-only">Your question</label>
        <input
          id="search-query"
          type="search"
          value={query}
          maxLength={maxLength}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ghee wale ne rate ke baare mein kya bola tha?"
          className="min-h-11 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-[15px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
        />
        <Button type="submit" disabled={status.kind === "searching" || !query.trim()}>
          {status.kind === "searching" ? "Searching..." : "Search"}
        </Button>
      </form>

      <div className="flex flex-wrap gap-2 text-sm">
        <span className="text-slate-500">Try:</span>
        {SEARCH_EXAMPLES.map((ex) => (
          <button key={ex} type="button" onClick={() => void run(ex)} className="rounded-full bg-slate-100 px-3 py-1 text-slate-700 hover:bg-slate-200">
            {ex}
          </button>
        ))}
      </div>

      {status.kind === "searching" && (
        <p role="status" className="text-sm text-slate-600">Searching your kept messages. The first search after a quiet spell can take up to 20 seconds.</p>
      )}
      {status.kind === "error" && (
        <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">{status.message}</p>
      )}
      {status.kind === "done" && <Results result={status.result} />}
    </div>
  );
}

function Results({ result }: { result: SearchResponse }) {
  if (result.hits.length === 0) {
    return (
      <div role="status" className="rounded-lg bg-white p-5 text-sm text-slate-700 ring-1 ring-slate-200">
        <p className="font-semibold text-slate-900">Nothing found for &ldquo;{result.query}&rdquo;.</p>
        <p className="mt-1">
          Search looks only at messages you kept. Forward a message on the inbox, tap Keep, and it can be found here.
        </p>
        <Link href="/inbox" className="mt-3 inline-block font-semibold text-blue-700 hover:underline">Open inbox →</Link>
      </div>
    );
  }
  return (
    <section aria-label="Search results" className="space-y-3">
      {result.ambiguous && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          The top two are almost equally close. Read both before you rely on one.
        </p>
      )}
      <ol className="space-y-3">
        {result.hits.map((hit) => (
          <li key={hit.id} className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold text-slate-900">{hit.from ?? "Sender not recorded"}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${STRENGTH_STYLE[hit.strength]}`}>{hit.strength} match</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{hit.text}</p>
          </li>
        ))}
      </ol>
      <p className="text-xs text-slate-500">
        Found by SIE: {result.models.embedding} compared the meaning, {result.models.reranker} put them in order. Code kept
        the search to your shop.
      </p>
    </section>
  );
}
