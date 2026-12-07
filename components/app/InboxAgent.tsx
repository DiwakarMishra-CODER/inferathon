"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";
import type { DayState, InboxChange, InboxContact, InboxKind, InboxResult, InboxStatus, InboxTraceStep, WhatsAppView } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { WhatsAppPanel } from "./WhatsAppPanel";

interface Sample {
  id: string;
  label: string;
  sender: string;
  text?: string;
  audioFile?: string;
  imageFile?: string;
}

interface Props {
  ready: boolean;
  /** Keeping needs the database; without it the agent still reads, and says so. */
  canKeep: boolean;
  changes: InboxChange[];
  senders: InboxContact[];
  samples: Sample[];
  kindWords: Record<InboxKind, string>;
  models: string[];
  /** Real WhatsApp, when it's set up on this copy. */
  whatsapp: WhatsAppView | null;
}

const OTHER = "__other__";
const SHARE_KEY = "tmrw:whatsapp-share";
const SHARE_DATABASE = "tmrw-shares";
const SHARE_STORE = "drafts";
/** The inbox's file limit: Vercel refuses a request over 4.5 MB, and a 3 MB file is 4 MB once base64-encoded. */
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_SHARED_FILE_CHARS = Math.ceil((MAX_FILE_BYTES * 4) / 3) + 128;
const sharedFileSchema = z.object({
  name: z.string().max(120),
  dataUrl: z.string().max(MAX_SHARED_FILE_CHARS).regex(/^data:(?:audio|image)\/[\w.+-]+;base64,/i),
});
const sharedDraftSchema = z.object({
  text: z.string().max(1_500),
  audio: sharedFileSchema.optional(),
  image: sharedFileSchema.optional(),
}).refine((draft) => !(draft.audio && draft.image) && (draft.text.length > 0 || draft.audio || draft.image));

const STATUS: Record<InboxStatus, { words: string; box: string; dot: string }> = {
  CHECKS_PASSED: { words: "Checks passed", box: "bg-emerald-50 border-emerald-200 text-emerald-900", dot: "bg-emerald-600" },
  QUESTION: { words: "Needs your answer", box: "bg-amber-50 border-amber-200 text-amber-900", dot: "bg-amber-500" },
  MATCHES_EXISTING: { words: "Already on your month", box: "bg-blue-50 border-blue-200 text-blue-900", dot: "bg-blue-600" },
  NO_ACTION: { words: "Nothing to do", box: "bg-slate-50 border-slate-200 text-slate-800", dot: "bg-slate-400" },
};

const DAY: Record<DayState, { words: string; text: string }> = {
  short: { words: "Short", text: "text-rose-700" },
  tight: { words: "Tight", text: "text-amber-700" },
  covered: { words: "Covered", text: "text-emerald-700" },
};

const STEP_WORDS: Record<InboxTraceStep["step"], string> = {
  read: "Read",
  match: "Who",
  tidy: "English",
  sort: "Sort",
  fields: "Details",
  check: "Check",
  impact: "Effect",
};

function shortModel(model: string): string {
  return model.split("/").pop() ?? model;
}

function dollars(credits: number): string {
  return `$${(credits * 0.00001).toFixed(5)}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Couldn't read the file."));
    reader.readAsDataURL(file);
  });
}

function fileFromSharedDataUrl(name: string, dataUrl: string): File {
  const match = /^data:([^;]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new Error("The shared file could not be opened.");
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type: match[1] });
}

function takeSharedDraft(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = window.indexedDB.open(SHARE_DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(SHARE_STORE);
    open.onerror = () => reject(new Error("The shared item could not be opened."));
    open.onblocked = () => reject(new Error("The shared item could not be opened."));
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction(SHARE_STORE, "readwrite");
      const store = transaction.objectStore(SHARE_STORE);
      let value: unknown;
      const get = store.get(id);
      get.onsuccess = () => {
        value = get.result as unknown;
      };
      store.delete(id);
      transaction.oncomplete = () => {
        database.close();
        if (value === undefined) reject(new Error("The shared item could not be opened."));
        else resolve(value);
      };
      transaction.onerror = () => {
        database.close();
        reject(new Error("The shared item could not be opened."));
      };
      transaction.onabort = () => {
        database.close();
        reject(new Error("The shared item could not be opened."));
      };
    };
  });
}

type InboxDecision = "KEEP" | "DISCARD" | "ACCEPT_SHORT" | "ASK_REST";

async function decide(changeId: string, decision: InboxDecision): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`/api/inbox/changes/${encodeURIComponent(changeId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    return { ok: Boolean(body.ok), message: body.message ?? "Couldn't save that just now." };
  } catch {
    return { ok: false, message: "Couldn't reach tmrw. Nothing was changed." };
  }
}

export function InboxAgent({ ready, canKeep, changes, senders, samples, kindWords, models, whatsapp }: Props) {
  const [sender, setSender] = useState(samples[0]?.sender ?? senders[0]?.name ?? OTHER);
  const [otherName, setOtherName] = useState("");
  const [text, setText] = useState(samples[0]?.text ?? "");
  const [sample, setSample] = useState<Sample | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InboxResult | null>(null);
  /** Where the shown reading came from, when it wasn't forwarded here ("Arrived on WhatsApp at 3:42 pm…"). */
  const [origin, setOrigin] = useState<string | null>(null);
  const resultPane = useRef<HTMLElement>(null);
  const openReading = useCallback((reading: InboxResult, from: string) => {
    setError(null);
    setResult(reading);
    setOrigin(from);
    resultPane.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const [sharedFromWhatsApp, setSharedFromWhatsApp] = useState(false);
  const shareHandled = useRef(false);

  useEffect(() => {
    if (shareHandled.current) return;
    shareHandled.current = true;

    void (async () => {
      await Promise.resolve();
      if (new URLSearchParams(window.location.search).get("share") === "unavailable") {
        setError("The shared item could not be opened here. Try sharing it again.");
      }

      try {
        const id = window.sessionStorage.getItem(SHARE_KEY);
        if (id) window.sessionStorage.removeItem(SHARE_KEY);
        if (!id) return;

        const shared = sharedDraftSchema.parse(await takeSharedDraft(id));
        setSender(OTHER);
        setOtherName("");
        setText(shared.text);
        setAudio(shared.audio ? fileFromSharedDataUrl(shared.audio.name, shared.audio.dataUrl) : null);
        setImage(shared.image ? fileFromSharedDataUrl(shared.image.name, shared.image.dataUrl) : null);
        setSample(null);
        setResult(null);
        setError(null);
        setSharedFromWhatsApp(true);
      } catch {
        setError("The shared item could not be opened. Try sharing it again.");
      }
    })();
  }, []);

  const groups = (["SUPPLIER", "CUSTOMER", "STAFF"] as const).map((kind) => ({
    kind,
    label: { SUPPLIER: "Suppliers and bills", CUSTOMER: "Customers", STAFF: "Staff" }[kind],
    people: senders.filter((s) => s.kind === kind),
  }));
  const senderName = sender === OTHER ? otherName.trim() : sender;

  function pickSample(s: Sample) {
    setSender(senders.some((p) => p.name === s.sender) ? s.sender : OTHER);
    if (!senders.some((p) => p.name === s.sender)) setOtherName(s.sender);
    setText(s.text ?? "");
    setSample(s.audioFile || s.imageFile ? s : null);
    setAudio(null);
    setImage(null);
    setResult(null);
    setError(null);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!senderName) return setError("Who sent it?");
    if (!text.trim() && !sample && !audio && !image) return setError("Type or paste the message, or add a voice note or a photo.");
    if (audio && audio.size > MAX_FILE_BYTES) return setError("That voice note is over 3 MB. Try a shorter one.");
    if (image && image.size > MAX_FILE_BYTES) return setError("That photo is over 3 MB. Try a smaller one, or a screenshot of it.");
    setBusy(true);
    setError(null);
    setResult(null);
    setOrigin(null);
    try {
      const res = await fetch("/api/inbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sender: senderName,
          text: text.trim() || undefined,
          sampleId: sample?.id,
          audio: audio ? await readFileAsDataUrl(audio) : undefined,
          audioName: audio?.name,
          image: image ? await readFileAsDataUrl(image) : undefined,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { result?: InboxResult; error?: string };
      if (!res.ok || !body.result) setError(body.error ?? "Couldn't read that message just now.");
      else setResult(body.result);
    } catch {
      setError("Couldn't reach tmrw. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start">
      <div className="space-y-6 min-w-0">
        <form onSubmit={submit} className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-5" aria-labelledby="forward-title">
          <div>
            <h2 id="forward-title" className="text-base font-semibold text-slate-900">Forward a message</h2>
            <p className="text-xs text-slate-500 mt-0.5">Try one of the shop&apos;s messages, or write your own.</p>
          </div>

          {sharedFromWhatsApp ? (
            <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
              Shared from WhatsApp. Choose who sent it, check the message or file, then tap Read it.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2" role="group" aria-label="Sample messages">
            {samples.map((s) => (
              <button key={s.id} type="button" onClick={() => pickSample(s)} className="px-3 py-1.5 rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700">
                {s.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="inbox-sender" className="block text-xs font-semibold text-slate-700">From</label>
            <select id="inbox-sender" value={sender} onChange={(e) => setSender(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
              {groups.map((g) =>
                g.people.length ? (
                  <optgroup key={g.kind} label={g.label}>
                    {g.people.map((p) => (
                      <option key={p.id ?? p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null,
              )}
              <option value={OTHER}>Someone else</option>
            </select>
            {sender === OTHER ? (
              <input aria-label="Sender's name" value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="Name as WhatsApp shows it" className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm" />
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="inbox-text" className="block text-xs font-semibold text-slate-700">Message</label>
            <textarea
              id="inbox-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              maxLength={1500}
              placeholder="bhaiya 20 kg kaju katli chahiye 15 tareek ko..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm leading-relaxed"
            />
          </div>

          {sample?.audioFile ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="text-xs text-slate-600">Voice note from {sample.sender}. Made with the Mac&apos;s Hindi voice for the demo.</p>
              <audio controls src={`/samples/${sample.audioFile}`} className="w-full" />
            </div>
          ) : null}
          {sample?.imageFile ? (
            <figure className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- a fixed demo file, shown as forwarded */}
              <img src={`/samples/${sample.imageFile}`} alt={`${sample.label}, forwarded by ${sample.sender}`} className="max-h-72 w-auto mx-auto rounded-lg" />
              <figcaption className="text-xs text-slate-600">Drawn for the demo: no real app, shop or account.</figcaption>
            </figure>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <label className="block rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-600 cursor-pointer hover:bg-slate-50">
              <span className="font-semibold text-slate-800 block">Voice note</span>
              {audio ? audio.name : "wav, mp3, m4a or ogg"}
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => {
                  setAudio(e.target.files?.[0] ?? null);
                  setSample(null);
                }}
              />
            </label>
            <label className="block rounded-xl border border-dashed border-slate-300 p-3 text-xs text-slate-600 cursor-pointer hover:bg-slate-50">
              <span className="font-semibold text-slate-800 block">Bill or screenshot</span>
              {image ? image.name : "A photo, up to 3 MB"}
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
            </label>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy || !ready}
            className="w-full inline-flex items-center justify-center px-5 py-3 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? "Reading it..." : "Read it"}
          </button>
          {!ready ? <p className="text-xs text-slate-500">The reading models aren&apos;t set up on this copy of tmrw (no SIE key), so the inbox is off. Everything else works.</p> : null}
          <p className="text-[11px] text-slate-400 leading-relaxed">Models on Superlinked SIE: {models.map(shortModel).join(", ")}.</p>
        </form>
        {whatsapp ? <WhatsAppPanel initial={whatsapp} senders={senders} onOpen={openReading} /> : null}
      </div>

      <section ref={resultPane} aria-live="polite" aria-label="What tmrw found" className="space-y-4 scroll-mt-4">
        {busy ? <ReadingNow /> : result ? <ResultView key={result.changeId ?? result.original} result={result} origin={origin} kindWords={kindWords} canKeep={canKeep} /> : <Empty />}
        <Recent changes={changes} />
      </section>
    </div>
  );
}

const CHANGE_STATUS: Record<InboxChange["status"], { words: string; chip: string }> = {
  PROPOSED: { words: "Waiting for you", chip: "bg-amber-50 text-amber-800 border-amber-200" },
  KEPT: { words: "Kept", chip: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  DISCARDED: { words: "Discarded", chip: "bg-slate-50 text-slate-600 border-slate-200" },
};

function Recent({ changes }: { changes: InboxChange[] }) {
  if (changes.length === 0) return null;
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
      <h3 className="text-sm font-semibold text-slate-900">Recent</h3>
      <ul className="mt-3 divide-y divide-slate-100">
        {changes.map((c) => (
          <RecentItem key={c.id} change={c} />
        ))}
      </ul>
    </div>
  );
}

function RecentItem({ change }: { change: InboxChange }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const status = CHANGE_STATUS[change.status];
  async function act(decision: InboxDecision) {
    setBusy(true);
    const r = await decide(change.id, decision);
    setNote(r.message);
    setBusy(false);
    if (r.ok) router.refresh();
  }
  return (
    <li className="py-3 space-y-1.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className={`text-sm font-medium text-slate-900 ${change.status === "PROPOSED" ? "border-l-2 border-dashed border-amber-400 pl-2" : ""}`}>{change.title}</p>
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${status.chip}`}>{status.words}</span>
      </div>
      <p className="text-xs text-slate-500">From {change.sender}</p>
      {change.status === "PROPOSED" ? (
        change.kind === "SHORT_PAYMENT" ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => act("ACCEPT_SHORT")} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">Accept deduction</button>
            <button type="button" disabled={busy} onClick={() => act("ASK_REST")} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 disabled:opacity-50">Ask for the rest</button>
            <button type="button" disabled={busy} onClick={() => act("DISCARD")} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 disabled:opacity-50">Discard</button>
          </div>
        ) : (
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => act("KEEP")} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">Keep</button>
            <button type="button" disabled={busy} onClick={() => act("DISCARD")} className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 disabled:opacity-50">Discard</button>
          </div>
        )
      ) : null}
      {note ? (
        <p role="status" className="text-xs text-slate-600">
          {note}
        </p>
      ) : null}
    </li>
  );
}

function Empty() {
  return (
    <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center">
      <p className="text-sm font-semibold text-slate-800">Nothing read yet</p>
      <p className="text-sm text-slate-500 mt-1">Pick a sample or forward a message. You&apos;ll see what it changes and every step the agent took.</p>
    </div>
  );
}

function ReadingNow() {
  return (
    <div role="status" className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm space-y-3">
      <p className="text-sm font-semibold text-slate-800">Reading it...</p>
      <p className="text-sm text-slate-500">Usually 2 to 5 seconds. The first message after a quiet spell can take longer while a model wakes up.</p>
    </div>
  );
}

function ResultView({ result, origin, kindWords, canKeep }: { result: InboxResult; origin: string | null; kindWords: Record<InboxKind, string>; canKeep: boolean }) {
  const router = useRouter();
  const status = STATUS[result.status];
  const impact = result.impact;
  const [decided, setDecided] = useState<{ ok: boolean; message: string; kept: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  async function act(decision: InboxDecision) {
    if (!result.changeId) return;
    setBusy(true);
    const r = await decide(result.changeId, decision);
    setDecided({ ...r, kept: decision === "KEEP" || decision === "ACCEPT_SHORT" });
    setBusy(false);
    if (r.ok) router.refresh();
  }
  return (
    <>
      <div className={`rounded-2xl border p-5 sm:p-6 space-y-3 ${status.box}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <span aria-hidden className={`w-2.5 h-2.5 rounded-full ${status.dot}`} />
            {status.words}
          </span>
          <span className="text-xs">
            {result.kind ? kindWords[result.kind] : "Not sure what it is"}
            {result.confidence !== null ? `, ${Math.round(result.confidence * 100)}% sure` : ""} - from {result.from.name}
          </span>
        </div>
        {result.proposal ? (
          <div>
            <h2 className="text-xl font-serif font-black text-slate-900 leading-snug">{result.proposal.title}</h2>
            <p className="text-sm text-slate-700 mt-1">{result.proposal.detail}</p>
          </div>
        ) : null}
        {result.questions.length ? (
          <ul className="space-y-1.5">
            {result.questions.map((q) => (
              <li key={q} className="text-sm font-semibold text-slate-900">
                {q}
              </li>
            ))}
          </ul>
        ) : null}
        {impact ? (
          <div className="rounded-xl bg-white/80 border border-white p-3 sm:p-4">
            <p className="text-xs font-semibold text-slate-500">What it does to {formatDay(impact.date)}</p>
            <p className="mt-1 text-sm text-slate-900 flex flex-wrap items-baseline gap-x-2">
              <span>{formatRupees(impact.beforeCents)}</span>
              <span className={`text-xs font-bold ${DAY[impact.beforeState].text}`}>
                {DAY[impact.beforeState].words}
                {impact.beforeState === "short" ? ` by ${formatRupees(impact.beforeShortCents)}` : ""}
              </span>
              <span aria-hidden>→</span>
              <span className="font-semibold">{formatRupees(impact.afterCents)}</span>
              <span className={`text-xs font-bold ${DAY[impact.afterState].text}`}>
                {DAY[impact.afterState].words}
                {impact.afterState === "short" ? ` by ${formatRupees(impact.afterShortCents)}` : ""}
              </span>
            </p>
            <p className="mt-2 text-xs text-slate-600">After: &ldquo;{impact.headlineAfter}&rdquo;</p>
          </div>
        ) : null}
        {result.changeId && !decided?.ok ? (
          result.proposal?.kind === "SHORT_PAYMENT" ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => act("ACCEPT_SHORT")} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50">
                Accept the {formatRupees((result.proposal.fromAmountCents ?? 0) - (result.proposal.amountCents ?? 0))} deduction
              </button>
              <button type="button" disabled={busy} onClick={() => act("ASK_REST")} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                Ask for the {formatRupees((result.proposal.fromAmountCents ?? 0) - (result.proposal.amountCents ?? 0))} remainder
              </button>
              <button type="button" disabled={busy} onClick={() => act("DISCARD")} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Discard</button>
              <span className="text-xs text-slate-600">Asking for the remainder does not send a message.</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => act("KEEP")} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50">
                {result.status === "QUESTION" && result.amountCents !== null ? `Yes, ${formatRupees(result.amountCents)}. Keep it` : "Keep"}
              </button>
              <button type="button" disabled={busy} onClick={() => act("DISCARD")} className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                Discard
              </button>
              <span className="text-xs text-slate-600">Nothing in your month changes until you keep it.</span>
            </div>
          )
        ) : null}
        {decided ? (
          <p role="status" className={`text-sm font-semibold ${decided.ok ? "text-slate-900" : "text-rose-700"}`}>
            {decided.message}
            {decided.ok && decided.kept ? (
              <>
                {" "}
                <Link href="/today" className="underline underline-offset-4">
                  See your month
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        {!result.changeId && result.proposal && result.status !== "MATCHES_EXISTING" && result.proposal.kind !== "NOTE" && !canKeep ? (
          <p className="text-xs text-slate-600">Keeping needs the database, which isn&apos;t connected on this copy. Nothing in your month has changed.</p>
        ) : null}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm space-y-2">
        {origin ? <p className="text-xs text-emerald-800">{origin}</p> : null}
        <p className="text-xs font-semibold text-slate-500">{result.source === "VOICE" ? "What the voice note says" : result.source === "PHOTO" ? "What the photo says" : "The message"}</p>
        <p className="text-sm text-slate-900 whitespace-pre-wrap">{result.original}</p>
        {result.english ? (
          <>
            <p className="text-xs font-semibold text-slate-500 pt-2">In plain English</p>
            <p className="text-sm text-slate-700">{result.english}</p>
          </>
        ) : null}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">The agent&apos;s work</h3>
          <span className="text-xs text-slate-500">
            {(result.totalMs / 1000).toFixed(1)} s - {result.totalCredits} SIE credits ({dollars(result.totalCredits)})
          </span>
        </div>
        <ol className="mt-3 space-y-3">
          {result.trace.map((t, i) => (
            <li key={`${t.step}-${i}`} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2">
              <span aria-hidden className={`mt-0.5 w-7 h-7 rounded-full grid place-items-center text-[11px] font-bold ${t.ok ? "bg-slate-100 text-slate-700" : "bg-amber-100 text-amber-800"}`}>
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">
                  {t.title}
                  <span className="ml-2 align-middle text-[11px] font-mono font-medium text-slate-500">
                    {STEP_WORDS[t.step]} - {t.model ? `${shortModel(t.model)} on SIE` : "code"} - {t.ms} ms{t.credits !== null ? ` - ${t.credits} credits` : ""}
                  </span>
                </p>
                <p className="text-sm text-slate-600 break-words">{t.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <details className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm group">
        <summary className="cursor-pointer text-sm font-semibold text-slate-900">
          The reading as JSON
          <span className="ml-2 text-xs font-normal text-slate-500">the structured record another system would get from /api/inbox</span>
        </summary>
        <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-800">
          {JSON.stringify(result, null, 2)}
        </pre>
      </details>
    </>
  );
}
