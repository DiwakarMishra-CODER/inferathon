"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type { InboxContact } from "@/types";
import { formatDay, isIsoDate } from "@/lib/shared/dates";

interface Preview {
  messageCount: number;
  participants: string[];
  dateOrder: "DMY" | "MDY";
  ambiguous: boolean;
  warnings: string[];
  systemCount: number;
  mediaCount: number;
  skipped: number;
  from: string | null;
  to: string | null;
}

interface ProcessProposal {
  changeId: string | null;
  sender: string;
  at: string;
  body: string;
}

interface ProcessResult {
  stored: number;
  duplicates: number;
  processed: number;
  skippedIrrelevant: number;
  skippedSelf: number;
  skippedSystem: number;
  remaining: number;
  indexed: number;
  errors: string[];
  proposals: ProcessProposal[];
}

const MAX_FILE_BYTES = 3 * 1024 * 1024;
const SELF = "__self__";
const UNKNOWN = "__unknown__";

const KIND_WORDS: Record<InboxContact["kind"], string> = {
  CUSTOMER: "customer",
  SUPPLIER: "supplier",
  STAFF: "staff",
  UNKNOWN: "unknown",
};

function normaliseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function dayWord(value: string | null): string | null {
  if (value === null) return null;
  return isIsoDate(value) ? formatDay(value) : value;
}

export function ChatImport({ senders }: { senders: InboxContact[] }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [dateOrderChoice, setDateOrderChoice] = useState<"DMY" | "MDY" | "">("");
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<ProcessResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const contacts = senders.filter((s) => s.id !== null);

  function defaultMapping(participants: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const participant of participants) {
      const match = contacts.find((s) => normaliseName(s.name) === normaliseName(participant));
      out[participant] = match?.id ?? UNKNOWN;
    }
    return out;
  }

  async function loadFile(file: File) {
    setFileError(null);
    setError(null);
    setPreview(null);
    setResult(null);
    setMapping({});
    setDateOrderChoice("");
    setFileName(null);
    setText(null);

    if (!file.name.toLowerCase().endsWith(".txt")) {
      setFileError("Choose a .txt file exported from WhatsApp.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFileError("That file is over 3 MB. Export a shorter chat or split it, then try again.");
      return;
    }
    try {
      const content = await file.text();
      setFileName(file.name);
      setText(content);
    } catch {
      setFileError("That file could not be opened. Try choosing it again.");
    }
  }

  async function runPreview(order?: "DMY" | "MDY") {
    if (text === null) return;
    setError(null);
    setPreviewBusy(true);
    try {
      const res = await fetch("/api/chatimport", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "preview",
          text,
          fileName: fileName ?? undefined,
          ...(order ? { dateOrder: order } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Preview & { error?: string };
      if (!res.ok || !Array.isArray(body.participants)) {
        setError(body.error ?? "The preview could not finish. Nothing was changed.");
        return;
      }
      setPreview(body);
      setMapping((prev) => {
        const next = defaultMapping(body.participants);
        for (const [name, choice] of Object.entries(prev)) {
          if (name in next) next[name] = choice;
        }
        return next;
      });
    } catch {
      setError("The preview could not finish. Nothing was changed.");
    } finally {
      setPreviewBusy(false);
    }
  }

  function pickDateOrder(order: "DMY" | "MDY") {
    setDateOrderChoice(order);
    void runPreview(order);
  }

  async function runProcess() {
    if (text === null || preview === null) return;
    setError(null);
    setProcessing(true);
    const payloadMapping: Record<string, { counterpartyId: string | null; isSelf: boolean }> = {};
    for (const participant of preview.participants) {
      const choice = mapping[participant] ?? UNKNOWN;
      if (choice === SELF) payloadMapping[participant] = { counterpartyId: null, isSelf: true };
      else if (choice === UNKNOWN) payloadMapping[participant] = { counterpartyId: null, isSelf: false };
      else payloadMapping[participant] = { counterpartyId: choice, isSelf: false };
    }
    try {
      const res = await fetch("/api/chatimport", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "process",
          text,
          fileName: fileName ?? undefined,
          dateOrder: dateOrderChoice || preview.dateOrder,
          mapping: payloadMapping,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as ProcessResult & { error?: string };
      if (!res.ok || typeof body.stored !== "number") {
        setError(body.error ?? "The import could not finish. Nothing was changed.");
        return;
      }
      setResult(body);
      // Clear the file state on success. The summary above stays on screen.
      setText(null);
      setFileName(null);
      setPreview(null);
      setMapping({});
      setDateOrderChoice("");
      if (fileRef.current) fileRef.current.value = "";
    } catch {
      setError("The import could not finish. Nothing was changed.");
    } finally {
      setProcessing(false);
    }
  }

  const canProcess =
    preview !== null &&
    text !== null &&
    !previewBusy &&
    !processing &&
    (!preview.ambiguous || dateOrderChoice !== "");
  const rangeFrom = dayWord(preview?.from ?? null);
  const rangeTo = dayWord(preview?.to ?? null);

  return (
    <section
      aria-labelledby="chatimport-title"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void loadFile(file);
      }}
      className={`bg-white rounded-2xl border p-5 sm:p-6 shadow-sm space-y-5 ${
        dragOver ? "border-blue-400 bg-blue-50/50" : "border-slate-200/80"
      }`}
    >
      <div>
        <h2 id="chatimport-title" className="text-base font-semibold text-slate-900">Import a WhatsApp chat</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          In WhatsApp: open the chat, tap the contact name, Export chat, without media. Then choose the .txt file here.
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Business messages are read one by one and any proposal waits in the inbox list above. Nothing is kept, sent or paid from an import.
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="chatimport-file" className="block text-xs font-semibold text-slate-700">
          WhatsApp export file (.txt)
        </label>
        <input
          ref={fileRef}
          id="chatimport-file"
          type="file"
          accept=".txt,text/plain"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void loadFile(file);
          }}
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
        />
        <p className="text-xs text-slate-500">You can also drop the .txt file anywhere on this section.</p>
        {fileName ? <p className="text-sm text-slate-700 break-words">Chosen: {fileName}</p> : null}
      </div>

      {fileError ? (
        <p role="alert" className="text-sm text-rose-700">{fileError}</p>
      ) : null}

      <button
        type="button"
        disabled={text === null || previewBusy || processing}
        onClick={() => void runPreview(dateOrderChoice || undefined)}
        className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
      >
        {previewBusy ? "Looking at the file..." : "Preview"}
      </button>

      {error ? (
        <p role="alert" className="text-sm text-rose-700">{error}</p>
      ) : null}

      {preview ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">What is in this file</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-xs text-slate-500">File</dt>
              <dd className="font-semibold text-slate-900 break-words">{fileName ?? "Chosen file"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Messages</dt>
              <dd className="font-semibold text-slate-900">{preview.messageCount}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Dates in the file</dt>
              <dd className="font-semibold text-slate-900">
                {rangeFrom && rangeTo ? (rangeFrom === rangeTo ? rangeFrom : `${rangeFrom} to ${rangeTo}`) : "No dates found"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Date format</dt>
              <dd className="font-semibold text-slate-900">
                {preview.dateOrder === "DMY" ? "Day first (DD/MM)" : "Month first (MM/DD)"}
                {preview.ambiguous ? " - assumed, please confirm below" : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">System lines</dt>
              <dd className="text-slate-800">{preview.systemCount} ignored when reading</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Media or deleted messages</dt>
              <dd className="text-slate-800">{preview.mediaCount} with no readable text</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Lines that belong to no message</dt>
              <dd className="text-slate-800">{preview.skipped} skipped</dd>
            </div>
          </dl>

          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-600">People in this chat</p>
            {preview.participants.length > 0 ? (
              <ul className="list-disc list-inside text-sm text-slate-800 break-words">
                {preview.participants.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600">No people found in this file.</p>
            )}
          </div>

          {preview.warnings.length > 0 ? (
            <ul className="space-y-1 text-sm text-amber-800">
              {preview.warnings.map((w) => (
                <li key={w} className="break-words">{w}</li>
              ))}
            </ul>
          ) : null}

          {preview.ambiguous ? (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-slate-700">Which date order is this file? Choose one to look again.</legend>
              <div className="flex flex-wrap gap-4">
                <label htmlFor="chatimport-dmy" className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    id="chatimport-dmy"
                    type="radio"
                    name="chatimport-date-order"
                    value="DMY"
                    checked={dateOrderChoice === "DMY"}
                    onChange={() => pickDateOrder("DMY")}
                  />
                  Day first (DD/MM)
                </label>
                <label htmlFor="chatimport-mdy" className="flex items-center gap-2 text-sm text-slate-800">
                  <input
                    id="chatimport-mdy"
                    type="radio"
                    name="chatimport-date-order"
                    value="MDY"
                    checked={dateOrderChoice === "MDY"}
                    onChange={() => pickDateOrder("MDY")}
                  />
                  Month first (MM/DD)
                </label>
              </div>
            </fieldset>
          ) : null}
        </div>
      ) : null}

      {preview && preview.participants.length > 0 ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Who is who in this chat</h3>
          <p className="text-xs text-slate-500">Mark your own messages so they are saved but not read as incoming news. An exact name match is filled in for you. Anything else stays unknown until you choose.</p>
          <div className="space-y-3">
            {preview.participants.map((participant, index) => (
              <div key={participant} className="space-y-1.5">
                <label htmlFor={`chatimport-map-${index}`} className="block text-xs font-semibold text-slate-700 break-words">
                  {participant}
                </label>
                <select
                  id={`chatimport-map-${index}`}
                  value={mapping[participant] ?? UNKNOWN}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [participant]: e.target.value }))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm"
                >
                  <option value={SELF}>This is me / my shop</option>
                  {contacts.map((s) => (
                    <option key={s.id} value={s.id ?? ""}>
                      {s.name} ({KIND_WORDS[s.kind]})
                    </option>
                  ))}
                  <option value={UNKNOWN}>Unknown — keep as evidence only</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="space-y-2">
          <button
            type="button"
            disabled={!canProcess}
            onClick={() => void runProcess()}
            className="w-full inline-flex items-center justify-center px-5 py-3 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-50"
          >
            {processing ? "Reading messages..." : "Process business messages"}
          </button>
          <p className="text-xs text-slate-500">This reads up to 60 business messages one by one. It can take a while.</p>
        </div>
      ) : null}

      {processing ? (
        <p role="status" aria-live="polite" className="text-sm text-slate-600">
          Reading the business messages one by one. This reads up to 60 business messages one by one. It can take a while.
        </p>
      ) : null}

      {result ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3" aria-live="polite">
          <h3 className="text-sm font-semibold text-emerald-900">Import finished</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm text-emerald-950">
            <div>
              <dt className="text-xs text-emerald-800">Messages stored</dt>
              <dd className="font-semibold">{result.stored}</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">Duplicates skipped</dt>
              <dd className="font-semibold">{result.duplicates} already stored</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">Business messages read</dt>
              <dd className="font-semibold">{result.processed}</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">Not business messages</dt>
              <dd className="font-semibold">{result.skippedIrrelevant} skipped</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">Your own messages</dt>
              <dd className="font-semibold">{result.skippedSelf} skipped</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">System lines</dt>
              <dd className="font-semibold">{result.skippedSystem} skipped</dd>
            </div>
            <div>
              <dt className="text-xs text-emerald-800">Indexed for search</dt>
              <dd className="font-semibold">{result.indexed}</dd>
            </div>
          </dl>

          {result.remaining > 0 ? (
            <p className="text-sm text-emerald-950">
              {result.remaining} more business messages were saved but not read yet. Import the same file again to continue — nothing will duplicate.
            </p>
          ) : null}

          {result.errors.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-emerald-900">Messages that could not be read</p>
              <ul className="list-disc list-inside text-sm text-emerald-950 space-y-1">
                {result.errors.map((e, i) => (
                  <li key={`${e}-${i}`} className="break-words">{e}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {result.proposals.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-emerald-900">Proposals waiting for you</p>
              <ul className="space-y-1 text-sm text-emerald-950">
                {result.proposals.map((p, i) => {
                  const day = p.at.slice(0, 10);
                  return (
                    <li key={p.changeId ?? `${p.sender}-${p.at}-${i}`} className="break-words">
                      {p.sender} - {isIsoDate(day) ? formatDay(day) : day}: {p.body}
                      {p.changeId ? null : " (read, no change proposed)"}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-4">
            <Link href="/inbox" className="text-sm font-semibold text-blue-700 hover:underline">
              Review proposals in the inbox list
            </Link>
            <Link href="/search" className="text-sm font-semibold text-blue-700 hover:underline">
              Search imported messages
            </Link>
          </div>
        </div>
      ) : null}
    </section>
  );
}
