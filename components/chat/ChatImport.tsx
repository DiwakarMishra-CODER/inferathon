"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { formatDay } from "@/lib/shared/dates";

type Kind = "promise_broken" | "promise_due" | "payment_unverified" | "short_payment" | "order_not_recorded" | "adjustment" | "bill" | "question";

interface Block {
  index: number;
  sentOn: string;
  time: string;
  sender: string;
  text: string;
  count: number;
}

interface Preview {
  format: "android" | "iphone" | "unknown";
  participants: string[];
  self: string | null;
  read: Block[];
  skipped: { own: number; small_talk: number; media: number; deleted: number; over_limit: number };
  total: number;
}

interface Reading extends Preview {
  report: { open: { kind: Kind; who: string; title: string; detail: string; sentOn: string }[]; kept: number; nothingOpen: number; failed: number };
  notRead: number;
}

type Status =
  | { kind: "idle" }
  | { kind: "working"; what: string }
  | { kind: "preview"; preview: Preview }
  | { kind: "done"; reading: Reading }
  | { kind: "error"; message: string };

/** Colour carries meaning, and never alone: every mark also has a word. */
const LABEL: Record<Kind, { word: string; style: string }> = {
  promise_broken: { word: "Not kept", style: "bg-red-50 text-red-800 ring-red-200" },
  payment_unverified: { word: "Not verified", style: "bg-red-50 text-red-800 ring-red-200" },
  short_payment: { word: "Short", style: "bg-red-50 text-red-800 ring-red-200" },
  promise_due: { word: "Promised", style: "bg-amber-50 text-amber-800 ring-amber-200" },
  adjustment: { word: "Owed to you", style: "bg-amber-50 text-amber-800 ring-amber-200" },
  order_not_recorded: { word: "Not recorded", style: "bg-amber-50 text-amber-800 ring-amber-200" },
  bill: { word: "Bill", style: "bg-slate-50 text-slate-700 ring-slate-200" },
  question: { word: "Needs your answer", style: "bg-slate-50 text-slate-700 ring-slate-200" },
};

const MAX_BYTES = 1024 * 1024;
const SAMPLE = "/samples/chat-shubh-vivah.txt";

export function ChatImport({ ready }: { ready: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function send(chat: string, mode: "preview" | "read", self?: string | null) {
    setStatus({ kind: "working", what: mode === "preview" ? "Splitting the chat..." : "The agent is reading the messages about money. This can take up to a minute." });
    try {
      const res = await fetch("/api/chat-import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: chat, mode, ...(self !== undefined ? { self } : {}) }) });
      const data = (await res.json().catch(() => null)) as (Reading & { error?: string }) | null;
      if (!res.ok || !data || data.error) return setStatus({ kind: "error", message: data?.error ?? "Couldn't read that chat just now." });
      setStatus(mode === "preview" ? { kind: "preview", preview: data } : { kind: "done", reading: data });
    } catch {
      setStatus({ kind: "error", message: "Couldn't reach tmrw. Check your connection and try again." });
    }
  }

  async function choose(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) return setStatus({ kind: "error", message: "That file is over 1 MB. Export a shorter chat, or the last few weeks only." });
    const chat = await file.text();
    setText(chat);
    await send(chat, "preview");
  }

  async function sample() {
    const res = await fetch(SAMPLE).catch(() => null);
    if (!res?.ok) return setStatus({ kind: "error", message: "Couldn't load the sample chat." });
    const chat = await res.text();
    setText(chat);
    await send(chat, "preview");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-lg bg-white p-4 ring-1 ring-slate-200 sm:flex-row sm:items-center">
        <label className="flex-1 text-sm text-slate-700">
          <span className="mb-1 block font-semibold text-slate-900">Exported chat (.txt)</span>
          <input type="file" accept=".txt,text/plain" onChange={(e) => void choose(e.target.files?.[0])} className="block w-full text-sm" aria-label="Exported chat file" />
        </label>
        <Button variant="secondary" onClick={() => void sample()}>Try the sample chat (Simulated)</Button>
      </div>

      {status.kind === "working" && <p role="status" className="text-sm text-slate-600">{status.what}</p>}
      {status.kind === "error" && <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">{status.message}</p>}
      {status.kind === "preview" && text && <PreviewView preview={status.preview} ready={ready} onSelf={(self) => void send(text, "preview", self)} onRead={() => void send(text, "read", status.preview.self)} />}
      {status.kind === "done" && <ReportView reading={status.reading} />}
    </div>
  );
}

function skippedWords(s: Preview["skipped"]): string {
  const parts = [
    s.small_talk && `${s.small_talk} small talk`,
    s.own && `${s.own} from the shop`,
    s.media && `${s.media} photos or voice notes (not in a text export)`,
    s.deleted && `${s.deleted} deleted`,
    s.over_limit && `${s.over_limit} older ones over the limit`,
  ].filter(Boolean);
  return parts.length ? `Skipped: ${parts.join(", ")}.` : "Nothing skipped.";
}

function PreviewView({ preview, ready, onSelf, onRead }: { preview: Preview; ready: boolean; onSelf: (self: string | null) => void; onRead: () => void }) {
  return (
    <section aria-label="What the agent will read" className="space-y-4 rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <p className="text-sm text-slate-700">
        {preview.total} messages ({preview.format === "iphone" ? "iPhone" : preview.format === "android" ? "Android" : "unknown"} export).{" "}
        {skippedWords(preview.skipped)}
      </p>
      <label className="block text-sm text-slate-700">
        <span className="mb-1 block font-semibold text-slate-900">Which one is your shop?</span>
        <select
          value={preview.self ?? ""}
          onChange={(e) => onSelf(e.target.value === "" ? null : e.target.value)}
          className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 sm:w-auto"
        >
          <option value="">Neither: read every side</option>
          {preview.participants.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </label>
      {preview.read.length === 0 ? (
        <p role="status" className="text-sm text-slate-700">No messages about money in this chat, so there&apos;s nothing for the agent to read.</p>
      ) : (
        <>
          <ol className="space-y-2">
            {preview.read.map((b) => (
              <li key={b.index} className="rounded-md bg-slate-50 p-3 text-sm">
                <span className="font-semibold text-slate-900">{b.sender}</span>
                <span className="text-slate-500"> - {formatDay(b.sentOn)}, {b.time}{b.count > 1 ? ` - ${b.count} messages joined` : ""}</span>
                <p className="mt-1 whitespace-pre-wrap text-slate-800">{b.text}</p>
              </li>
            ))}
          </ol>
          {ready ? (
            <Button onClick={onRead}>Read {preview.read.length} {preview.read.length === 1 ? "message" : "messages"} with the agent</Button>
          ) : (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">Reading needs an SIE key (SIE_API_KEY). The split above was done by code alone.</p>
          )}
        </>
      )}
    </section>
  );
}

function ReportView({ reading }: { reading: Reading }) {
  const { report } = reading;
  return (
    <section aria-label="Still open" className="space-y-4">
      <h2 className="text-xl font-serif font-black text-slate-900">
        {report.open.length === 0 ? "Nothing left open" : `${report.open.length} still open`}
      </h2>
      <ol className="space-y-3">
        {report.open.map((item, i) => (
          <li key={i} className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
            <div className="flex items-start justify-between gap-3">
              <span className="text-[15px] font-semibold text-slate-900">{item.title}</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${LABEL[item.kind].style}`}>{LABEL[item.kind].word}</span>
            </div>
            <p className="mt-1 text-sm text-slate-700">{item.detail}</p>
          </li>
        ))}
      </ol>
      <p className="text-sm text-slate-600">
        {[
          report.kept && `${report.kept} promise${report.kept === 1 ? "" : "s"} since paid`,
          report.nothingOpen && `${report.nothingOpen} message${report.nothingOpen === 1 ? "" : "s"} left nothing open`,
          report.failed && `${report.failed} couldn't be read`,
          reading.notRead && `${reading.notRead} not read: you've reached the limit for a few minutes`,
        ]
          .filter(Boolean)
          .join(". ")}
        {" "}Nothing was saved. To act on one, forward that message on the <Link href="/inbox" className="font-semibold text-blue-700 hover:underline">inbox</Link>.
      </p>
    </section>
  );
}
