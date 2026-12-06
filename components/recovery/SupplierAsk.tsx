"use client";

import Link from "next/link";
import { useState } from "react";
import type { Cents, IsoDate, Receipt } from "@/types";
import type { SupplierExtensionLanguage } from "@/lib/ai";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { Button } from "@/components/ui/Button";

/**
 * Drafts a supplier extension message for one planned ASK_SUPPLIER action. The draft goes to the Margin Guard first:
 * ASK_SUPPLIER always needs the owner's OK, so the message waits in Approvals and nothing is sent until it is
 * approved. The outbox is simulated, so the note says so.
 */
export function SupplierAsk({
  payeeId,
  dueId,
  requestedOn,
  payeeName,
  amountCents,
}: {
  payeeId: string;
  dueId: string | null;
  requestedOn: IsoDate;
  payeeName?: string | null;
  amountCents?: Cents;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<SupplierExtensionLanguage>("hinglish");

  async function draftMessage() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/recovery/supplier-ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payeeId, dueId, requestedOn, language }),
      });
      const data = (await response.json().catch(() => null)) as { receipt?: Receipt; error?: string } | null;
      if (!response.ok || !data?.receipt) {
        setError(data?.error ?? "Couldn't draft that message just now. Nothing has been sent.");
        return;
      }
      setDraft(data.receipt.proposal.draftText ?? "The message was drafted, but its text could not be shown here.");
    } catch {
      setError("Couldn't draft that message just now. Nothing has been sent.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-4 space-y-3">
      <p className="text-sm text-slate-700">
        {payeeName ? <span className="font-semibold">{payeeName}</span> : "This supplier"}
        {amountCents !== undefined ? ` - ${formatRupees(amountCents)}` : ""} - ask to pay on {formatDay(requestedOn)} instead.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`supplier-lang-${payeeId}`} className="text-sm text-slate-600">
          Message in
        </label>
        <select
          id={`supplier-lang-${payeeId}`}
          value={language}
          disabled={busy || draft !== null}
          onChange={(e) => setLanguage(e.target.value as SupplierExtensionLanguage)}
          className="min-h-11 rounded-lg bg-white px-3 text-sm text-slate-800 ring-1 ring-slate-300 focus:ring-2 focus:ring-blue-600 focus:outline-none disabled:opacity-50"
        >
          <option value="hinglish">Hinglish</option>
          <option value="hi">Hindi</option>
          <option value="en">English</option>
        </select>
        <Button onClick={() => void draftMessage()} disabled={busy || draft !== null}>
          {busy ? "Drafting" : "Draft a message asking for more time"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      ) : null}
      {draft !== null ? (
        <div className="space-y-2">
          <p className="text-sm leading-6 text-slate-800 bg-white rounded-lg border border-slate-200 px-3 py-2">{draft}</p>
          <p className="text-xs text-slate-500">
            Waiting for your OK in{" "}
            <Link href="/approvals" className="font-semibold text-blue-600 hover:underline">
              Approvals (Guard)
            </Link>
            . Simulated: nothing is sent until you approve it, and no payment date has moved.
          </p>
        </div>
      ) : null}
    </div>
  );
}
