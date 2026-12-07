import type { Metadata } from "next";
import Link from "next/link";
import { getPromises, getPromiseHistory, getOutstanding, getPromiseAllocations, getAdjustments, obligationLabels } from "@/lib/promises";
import { getPromiseImpacts } from "@/lib/forecast";
import { getVisitorStoreId } from "@/lib/demo";
import { todayForStore } from "@/lib/shared/clock";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { markPromiseBroken, recordCashPromise } from "./actions";

export const metadata: Metadata = { title: "Promise Memory" };

const STATUS_WORD: Record<string, string> = {
  OPEN: "Open",
  PARTIALLY_FULFILLED: "Part paid",
  FULFILLED: "Kept",
  NOT_SEEN_YET: "Not yet seen",
  BROKEN: "Broken",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Superseded",
};

const WHO: Record<string, string> = { CUSTOMER: "Customer", SUPPLIER: "Supplier", STAFF: "Staff" };
const FROM: Record<string, string> = { INBOX: "from a message", MANUAL: "entered by hand", SYSTEM: "added by tmrw" };

/** Each kind of change in a promise's history, in plain words. */
const CHANGE: Record<string, string> = {
  ORIGINAL: "Promise made",
  DATE_REVISION: "Day changed",
  AMOUNT_REVISION: "Amount changed",
  SPLIT: "Split into parts",
  CANCELLATION: "Cancelled",
  PARTIAL_FULFILLMENT: "Part paid",
  MISSED_DEADLINE: "Day passed, payment not seen yet",
  LATE_SETTLEMENT: "Paid late",
  OWNER_CONFIRMATION: "Confirmed by the owner",
  EVIDENCE_LINKED: "Earlier message linked",
};

function amountBy(amountCents: number | null, date: string | null): string {
  if (amountCents === null) return "";
  return date ? `${formatRupees(amountCents)} by ${formatDay(date)}` : formatRupees(amountCents);
}

const STATE_WORD: Record<string, string> = {
  short: "Short",
  tight: "Tight",
  covered: "Covered",
};

export default async function PromisesPage({ searchParams }: { searchParams: Promise<{ error?: string; recorded?: string }> }) {
  const { error, recorded } = await searchParams;
  const storeId = await getVisitorStoreId();
  const [promises, impacts, adjustments] = await Promise.all([
    getPromises(storeId),
    getPromiseImpacts(storeId).catch(() => []),
    getAdjustments(storeId).catch(() => []),
  ]);

  const day = await todayForStore(storeId);
  const labels = await obligationLabels(
    storeId,
    promises.filter((p) => p.obligationType === "ORDER" && p.obligationId).map((p) => p.obligationId!),
  ).catch(() => new Map<string, string>());

  // Per-promise detail
  const details = await Promise.all(
    promises.map(async (p) => {
      const [history, outstanding, allocations] = await Promise.all([
        getPromiseHistory(p.id, storeId).catch(() => []),
        getOutstanding(p.id, storeId).catch(() => p.promisedAmountCents),
        getPromiseAllocations(p.id, storeId).catch(() => []),
      ]);
      const impact = impacts.find((i) => i.promiseId === p.id)?.impact ?? null;
      const relatedAdjustments = adjustments.filter((a) => a.obligationId === p.obligationId);
      return { promise: p, history, outstanding, allocations, impact, relatedAdjustments };
    }),
  );

  return (
    <div className="space-y-8 max-w-[960px] mx-auto">
      <div className="space-y-1.5">
        <h1 className="text-2xl sm:text-3xl font-serif font-black text-slate-900 tracking-tight">Promise Memory</h1>
        <p className="text-sm text-slate-500">
          What was owed, what was promised, what was paid, and what changed. Nothing here moves money on its own.
        </p>
        {error ? (
          <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</p>
        ) : null}
        {recorded ? (
          <p role="status" className="rounded-xl bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-800">Recorded. Promise Memory is updated.</p>
        ) : null}
      </div>

      {details.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center shadow-xs">
          <h3 className="text-base font-semibold text-slate-900">No promises recorded yet</h3>
          <p className="text-sm text-slate-500 mt-1">Forward a WhatsApp message on /inbox to create one.</p>
          <Link href="/inbox" className="inline-block mt-3 text-sm font-semibold text-blue-600 hover:underline">Open inbox →</Link>
        </div>
      ) : null}

      <div className="space-y-6">
        {details.map(({ promise: p, history, outstanding, allocations, impact, relatedAdjustments }) => (
          <section key={p.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-xs space-y-5">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{p.counterpartyName}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {WHO[p.counterpartyType] ?? p.counterpartyType} - {FROM[p.sourceType] ?? p.sourceType.toLowerCase()}
                  {p.version > 1 ? ` - changed ${p.version - 1} ${p.version === 2 ? "time" : "times"}` : ""}
                </p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
                {STATUS_WORD[p.status] ?? p.status}
              </span>
            </div>

            {/* Original obligation / latest commitment */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 border border-slate-200/60 p-3">
                <dt className="text-xs font-semibold text-slate-500">What it&apos;s for</dt>
                <dd className="mt-1 font-semibold text-slate-900">
                  {p.obligationType === "ORDER"
                    ? (labels.get(p.obligationId ?? "") ?? "An order")
                    : p.obligationType === "DUE"
                      ? "A bill"
                      : "Not linked to an order or bill"}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/60 p-3">
                <dt className="text-xs font-semibold text-slate-500">Latest commitment</dt>
                <dd className="mt-1 font-semibold text-slate-900">
                  {formatRupees(p.promisedAmountCents)} by {formatDay(p.promisedDate)}
                </dd>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/60 p-3">
                <dt className="text-xs font-semibold text-slate-500">Still owed</dt>
                <dd className="mt-1 font-semibold text-slate-900">{formatRupees(outstanding)}</dd>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/60 p-3">
                <dt className="text-xs font-semibold text-slate-500">On the day</dt>
                <dd className="mt-1 font-semibold text-slate-900">
                  {p.promisedDate < day
                    ? p.status === "FULFILLED"
                      ? "Met (paid)"
                      : p.status === "PARTIALLY_FULFILLED"
                        ? "Partly met"
                        : "Missed"
                    : "Not yet due"}
                </dd>
              </div>
            </dl>

            {p.sourceEvidence ? (
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-700">Their words: </span>
                <span className="whitespace-pre-wrap">{p.sourceEvidence}</span>
              </div>
            ) : null}

            {/* Verified payments / instalments */}
            {allocations.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">Payments checked in the UPI records</h3>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200/60">
                  {allocations.map(({ allocation: a, settlement: s }) => (
                    <li key={a.id} className="px-3 py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700">
                        {formatRupees(a.amountCents)}
                        {s ? ` on ${formatDay(s.occurredOn)}` : ""}
                        {s?.method ? ` - ${s.method.toLowerCase()}` : ""}
                        {s?.transactionRef ? ` - UTR ${s.transactionRef}` : ""}
                        {s?.verified ? " - verified" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-slate-500">No payment for it in the UPI records yet.</p>
            )}

            {/* Owner-confirmed outcomes the payment records cannot show */}
            {outstanding > 0 && (p.status === "NOT_SEEN_YET" || p.promisedDate < day) ? (
              <div className="space-y-3 rounded-xl border border-dashed border-slate-300 p-3">
                <h3 className="text-sm font-semibold text-slate-900">UPI records show nothing for this promise</h3>
                <p className="text-xs text-slate-600">If it was paid in cash, record it here. If it was not paid, confirm that instead. Either way only this page changes - no money moves.</p>
                <form action={recordCashPromise} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="promiseId" value={p.id} />
                  <label className="text-xs font-semibold text-slate-700">
                    Cash received (₹)
                    <input name="amountRupees" type="number" min="1" step="1" required defaultValue={Math.round(outstanding / 100)} className="mt-1 block w-36 rounded-lg border border-slate-300 px-2 py-1.5 text-sm" />
                  </label>
                  <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white">Record cash received</button>
                </form>
                {p.status === "NOT_SEEN_YET" ? (
                  <form action={markPromiseBroken}>
                    <input type="hidden" name="promiseId" value={p.id} />
                    <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700">Confirm: not paid</button>
                  </form>
                ) : null}
              </div>
            ) : null}

            {/* Adjustments */}
            {relatedAdjustments.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">Adjustments</h3>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200/60">
                  {relatedAdjustments.map((a) => (
                    <li key={a.id} className="px-3 py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700">{formatRupees(a.amountCents)} - {a.type.replace(/_/g, " ").toLowerCase()} - {a.reason}</span>
                      <span className="text-xs text-slate-400">{formatDay(a.approvedAt.slice(0, 10))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Revision history */}
            {history.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">How the promise changed</h3>
                <ol className="space-y-2">
                  {history.map((h) => (
                    <li key={h.id} className="rounded-xl border border-slate-200/60 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <p>
                        <span className="font-semibold">{CHANGE[h.revisionType] ?? h.revisionType.replace(/_/g, " ").toLowerCase()}</span>
                        {h.previousAmountCents !== null && h.newAmountCents !== null
                          ? `: ${amountBy(h.previousAmountCents, h.previousDate)} → ${amountBy(h.newAmountCents, h.newDate)}`
                          : h.newAmountCents !== null
                            ? `: ${amountBy(h.newAmountCents, h.newDate)}`
                            : ""}
                      </p>
                      {h.reason ? <p className="mt-1 text-slate-500">{h.reason}</p> : null}
                      {h.evidence && h.evidence !== p.sourceEvidence ? <p className="mt-1 text-slate-400">{h.evidence}</p> : null}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}

            {/* Promise impact chain */}
            {impact ? (
              <div className="space-y-2 rounded-xl border border-slate-200/60 bg-slate-50 p-4">
                <h3 className="text-sm font-semibold text-slate-900">What it does to the month: without it, and with it</h3>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">First day it changes</dt>
                    <dd className="font-semibold text-slate-900">{formatDay(impact.firstAffectedDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Money at the end of that day, without it → with it</dt>
                    <dd className="font-semibold text-slate-900">
                      {formatRupees(impact.closingBalanceBefore)} ({STATE_WORD[impact.stateBefore] ?? impact.stateBefore})
                      {" → "}
                      {formatRupees(impact.closingBalanceAfter)} ({STATE_WORD[impact.stateAfter] ?? impact.stateAfter})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Short by, without it → with it</dt>
                    <dd className="font-semibold text-slate-900">
                      {formatRupees(impact.shortByBefore)} → {formatRupees(impact.shortByAfter)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">This promise adds</dt>
                    <dd className="font-semibold text-slate-900">{formatRupees(impact.differenceAttributable)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Without it, below your minimum?</dt>
                    <dd className="font-semibold text-slate-900">{impact.reserveViolation ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Without it, out of money?</dt>
                    <dd className="font-semibold text-slate-900">{impact.fundingShortage ? "Yes" : "No"}</dd>
                  </div>
                </dl>
                {impact.affectedObligations.length > 0 ? (
                  <p className="text-xs text-slate-600">
                    {impact.affectedObligations.length} {impact.affectedObligations.length === 1 ? "payment is" : "payments are"} due that day.
                  </p>
                ) : null}
                {impact.affectedGoals.length > 0 ? (
                  <p className="text-xs text-slate-600">Affected goals: {impact.affectedGoals.join(", ")}</p>
                ) : null}
                <details className="text-xs text-slate-500">
                  <summary className="cursor-pointer font-semibold text-slate-600">Assumptions</summary>
                  <ul className="mt-1 list-disc list-inside">
                    {impact.assumptions.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </details>
              </div>
            ) : null}
          </section>
        ))}
      </div>

      <div className="text-xs text-slate-400">
        Today in the demo: {formatDay(day)}. Forecasts are worked out by code, not by AI.
      </div>
    </div>
  );
}