"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { InboxContact, InboxResult, InboxStatus, WhatsAppArrival, WhatsAppView } from "@/types";

/**
 * Real WhatsApp. The visitor picks which of the shop's contacts their phone plays, sends a link code from it once,
 * and from then on whatever they send to the shop's number arrives here, read by the agent, with a short reply on
 * their phone. tmrw talks to no one else. Polls while a code is waiting or the phone is linked, and only while the
 * page is on screen.
 */

interface Props {
  initial: WhatsAppView;
  senders: InboxContact[];
  /** Shows a reading in the inbox's result pane, as if it had been forwarded there. */
  onOpen(result: InboxResult, origin: string): void;
}

const POLL_MS = 4_000;

const KIND_WORDS: Record<WhatsAppArrival["kind"], string> = { TEXT: "Text", VOICE: "Voice note", PHOTO: "Photo", OTHER: "Other" };

const READ_WORDS: Record<InboxStatus, string> = {
  CHECKS_PASSED: "Checks passed",
  QUESTION: "Needs your answer",
  MATCHES_EXISTING: "Already on your month",
  NO_ACTION: "Nothing to do",
};

const CHIP: Record<WhatsAppArrival["status"], string> = {
  READING: "bg-blue-50 text-blue-800 border-blue-200",
  READ: "bg-emerald-50 text-emerald-800 border-emerald-200",
  FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  SKIPPED: "bg-slate-50 text-slate-600 border-slate-200",
};

/** "3:42 pm", India time. Worked out by hand so the server and the browser always agree (India has no summer time). */
function timeOf(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

function statusWords(m: WhatsAppArrival): string {
  if (m.status === "READING") return "Reading...";
  if (m.status === "READ") return m.result ? READ_WORDS[m.result.status] : "Read";
  return m.status === "FAILED" ? "Not read" : "Skipped";
}

function originOf(m: WhatsAppArrival): string {
  return `Arrived on WhatsApp at ${timeOf(m.receivedAt)}, from your phone, read as ${m.playsAs}.`;
}

export function WhatsAppPanel({ initial, senders, onOpen }: Props) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [choice, setChoice] = useState(initial.playsAs ?? senders.find((s) => s.kind === "SUPPLIER")?.name ?? senders[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Messages already done when the page saw them: only ones that finish while it's open are shown by themselves. */
  const done = useRef(new Set(initial.messages.filter((m) => m.status !== "READING").map((m) => m.id)));

  const waiting = view.linked || view.code !== null;
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/whatsapp", { cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as { view?: WhatsAppView };
        if (stopped || !body.view) return;
        setView(body.view);
        const fresh = body.view.messages.filter((m) => m.status !== "READING" && !done.current.has(m.id));
        for (const m of fresh) done.current.add(m.id);
        const newest = fresh.find((m) => m.result);
        if (newest?.result) onOpen(newest.result, originOf(newest));
        if (fresh.some((m) => m.result?.changeId)) router.refresh();
      } catch {
        // Offline for a moment: the next tick tries again.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [waiting, onOpen, router]);

  async function send(method: "POST" | "DELETE", playsAs?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/whatsapp", {
        method,
        headers: { "content-type": "application/json" },
        body: method === "POST" ? JSON.stringify({ playsAs }) : undefined,
      });
      const body = (await res.json().catch(() => ({}))) as { view?: WhatsAppView; error?: string };
      if (!res.ok || !body.view) setError(body.error ?? "Couldn't do that just now. Try again.");
      else setView(body.view);
    } catch {
      setError("Couldn't reach tmrw. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function pick(name: string) {
    setChoice(name);
    // Linked or waiting for a code: the change applies at once (a waiting code is replaced by a new one).
    if (waiting) void send("POST", name);
  }

  const groups = (["SUPPLIER", "CUSTOMER", "STAFF"] as const).map((kind) => ({
    kind,
    label: { SUPPLIER: "Suppliers and bills", CUSTOMER: "Customers", STAFF: "Staff" }[kind],
    people: senders.filter((s) => s.kind === kind),
  }));
  const digits = view.number.replace(/\D/g, "");

  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-4" aria-labelledby="whatsapp-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="whatsapp-title" className="text-base font-semibold text-slate-900">Send it from your own WhatsApp</h2>
          <p className="text-xs text-slate-500 mt-0.5">Messages to {view.number} arrive here and the agent reads them.</p>
        </div>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800">Real WhatsApp</span>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="whatsapp-plays" className="block text-xs font-semibold text-slate-700">Your phone plays</label>
        <select id="whatsapp-plays" value={choice} disabled={busy} onChange={(e) => pick(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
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
        </select>
      </div>

      {view.linked ? (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <p>
            Linked. What your phone sends to <span className="font-semibold">{view.number}</span> is read as {view.playsAs}.
          </p>
          <button type="button" disabled={busy} onClick={() => send("DELETE")} className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-semibold text-emerald-900 disabled:opacity-50">
            Unlink my phone
          </button>
        </div>
      ) : view.code ? (
        <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 space-y-2">
          {view.joinPhrase ? (
            <p>
              First time on this number? Send <span className="font-mono font-bold">{view.joinPhrase}</span> to <span className="font-semibold">{view.number}</span> on WhatsApp (Twilio&apos;s sandbox asks for it once).
            </p>
          ) : null}
          <p>
            {view.joinPhrase ? "Then send " : "From your phone, send "}
            <span className="font-mono font-bold tracking-wider">tmrw {view.code}</span> to <span className="font-semibold">{view.number}</span> on WhatsApp.
          </p>
          <p className="text-xs">The code works until {view.codeExpiresAt ? timeOf(view.codeExpiresAt) : "half an hour from now"}. Waiting for it...</p>
          <a href={`https://wa.me/${digits}?text=${encodeURIComponent(`tmrw ${view.code}`)}`} target="_blank" rel="noreferrer" className="inline-block text-xs font-semibold underline underline-offset-4">
            Open WhatsApp with the code typed
          </a>
        </div>
      ) : (
        <button type="button" disabled={busy || !choice} onClick={() => send("POST", choice)} className="w-full inline-flex items-center justify-center px-5 py-3 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-50">
          {busy ? "Getting a code..." : "Get a link code"}
        </button>
      )}

      {error ? (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      ) : null}

      {view.messages.length ? (
        <div>
          <h3 className="text-xs font-semibold text-slate-700">Arrived on WhatsApp</h3>
          <ul className="mt-1 divide-y divide-slate-100">
            {view.messages.map((m) => (
              <li key={m.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-slate-900 truncate">
                    {KIND_WORDS[m.kind]}
                    {m.text || m.result?.original ? `: ${m.text ?? m.result?.original}` : ""}
                  </p>
                  <p className="text-xs text-slate-500">
                    {timeOf(m.receivedAt)} - as {m.playsAs}
                  </p>
                  {m.note ? <p className={`text-xs ${m.status === "FAILED" ? "text-rose-700" : "text-slate-500"}`}>{m.note}</p> : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${CHIP[m.status]}`}>{statusWords(m)}</span>
                  {m.result ? (
                    <button type="button" onClick={() => onOpen(m.result!, originOf(m))} className="text-xs font-semibold text-slate-700 underline underline-offset-4">
                      Show
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : view.linked ? (
        <p className="text-xs text-slate-500">Nothing yet. Send a text, a voice note or a bill photo from your phone.</p>
      ) : null}

      <p className="text-[11px] text-slate-400 leading-relaxed">
        {view.joinPhrase ? "tmrw reads what the phone you link sends; the reading and its Keep or Discard are here. It doesn't write back on this Twilio trial number, which sends only Twilio's own template messages." : "Your phone sees blue ticks once tmrw has a message. tmrw writes back only to the phone you link, and WhatsApp delivers that only for a verified business, so in this demo the reading shows here."} It never messages your customers or suppliers: reminders stay in the simulated outbox. Your phone number isn&apos;t stored, and messages from phones that aren&apos;t linked are ignored.
      </p>
    </section>
  );
}
