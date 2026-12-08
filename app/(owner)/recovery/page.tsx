import type { Metadata } from "next";
import Link from "next/link";
import { planRecovery, findRecoveryCandidates, visiblePlanOptions, visiblePlanRejections } from "@/lib/recovery";
import { getVisitorStoreId } from "@/lib/demo";
import { formatCents, formatRupees } from "@/lib/shared/money";
import { formatDay } from "@/lib/shared/dates";
import { SupplierAsk } from "@/components/recovery/SupplierAsk";

export const metadata: Metadata = { title: "Recovery plan" };

export default async function RecoveryPage() {
  const storeId = await getVisitorStoreId();
  const [plan, candidates] = await Promise.all([
    planRecovery(storeId).catch(() => null),
    findRecoveryCandidates(storeId).catch(() => []),
  ]);
  // Top 15 by rank, with the best singleton supplier ask pinned in when it falls outside that slice; refused /
  // expired / waiting asks stay visible at the top of the rejected list with their plain reason.
  const visibleOptions = plan ? visiblePlanOptions(plan.options) : [];
  const visibleRejected = plan ? visiblePlanRejections(plan.rejected) : [];

  return (
    <div className="space-y-8 max-w-[960px] mx-auto">
      <div className="space-y-1.5">
        <h1 className="text-2xl sm:text-3xl font-serif font-black text-slate-900 tracking-tight">Recovery plan</h1>
        <p className="text-sm text-slate-500">
          Recommended ways to get past the short day, ranked by expected impact. Nothing here moves money; proposals go to the Margin Guard.
        </p>
      </div>

      {!plan ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center shadow-xs">
          <h3 className="text-base font-semibold text-slate-900">Couldn&apos;t work out a recovery plan</h3>
          <p className="text-sm text-slate-500 mt-1">Try again in a minute.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs">
              <span className="text-xs font-medium text-slate-500 block">Short days before</span>
              <div className="text-2xl sm:text-3xl font-serif font-black text-slate-900 mt-1">{plan.shortDaysBefore}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs">
              <span className="text-xs font-medium text-slate-500 block">Lowest balance before</span>
              <div className="text-2xl sm:text-3xl font-serif font-black text-slate-900 mt-1">{formatRupees(plan.minimumClosingBeforeCents)}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-xs">
              <span className="text-xs font-medium text-slate-500 block">Safe solution found</span>
              <div className="text-2xl sm:text-3xl font-serif font-black text-slate-900 mt-1">{plan.noSafeSolution ? "No" : "Yes"}</div>
            </div>
          </div>

          {plan.baseFirstShortfall ? (
            <p className="text-sm text-slate-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
              First short day: {formatDay(plan.baseFirstShortfall.date)}, short by {formatRupees(plan.baseFirstShortfall.amountCents)}.
            </p>
          ) : (
            <p className="text-sm text-slate-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
              No short days ahead in the next 30 days.
            </p>
          )}

          <div className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Recommended strategies</h2>
            {plan.options.length === 0 ? (
              <p className="text-sm text-slate-500">No safe combination found.</p>
            ) : (
              <>
              {/* Only the top options are rendered (and only their SupplierAsk forms mounted): the plan itself
                  is unchanged, this just stops the page mounting a form per combination. The best singleton
                  supplier ask is pinned in when it ranks below the slice. */}
              <ol className="space-y-3">
                {visibleOptions.map((o) => (
                  <li key={o.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">Rank {o.rank}</span>
                        <h3 className="text-base font-semibold text-slate-900 mt-1">{o.title}</h3>
                        <p className="text-sm text-slate-600 mt-0.5">{o.detail}</p>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-slate-500 block">Expected impact</span>
                        <span className="font-mono font-bold text-slate-900">{o.safe ? "Safe" : `${o.shortDaysAfter} short days`}</span>
                        <span className="text-xs text-slate-400 block">Cost {formatRupees(o.totalCostCents)}</span>
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-50 p-2">
                        <dt className="text-slate-500">Short days after</dt>
                        <dd className="font-semibold text-slate-900">{o.shortDaysAfter}</dd>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <dt className="text-slate-500">Lowest after</dt>
                        <dd className="font-semibold text-slate-900">{formatRupees(o.minimumClosingAfterCents)}</dd>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <dt className="text-slate-500">Simulated</dt>
                        <dd className="font-semibold text-slate-900">{o.simulated ? "Yes" : "No"}</dd>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2">
                        <dt className="text-slate-500">Actions</dt>
                        <dd className="font-semibold text-slate-900">{o.actions.length}</dd>
                      </div>
                    </dl>
                    {o.reasons.length > 0 ? (
                      <ul className="text-xs text-slate-600 list-disc list-inside space-y-0.5">
                        {o.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    ) : null}
                    {o.actions.length > 0 ? (
                      <details className="text-xs text-slate-500">
                        <summary className="cursor-pointer font-semibold text-slate-600">Actions</summary>
                        <ul className="mt-1 space-y-1">
                          {o.actions.map((a, i) => (
                            <li key={i}>{a.kind} · {formatCents(a.amountCents)}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {o.actions
                      .filter((a) => a.kind === "ASK_SUPPLIER" && a.payeeId && a.requestedOn)
                      .map((a, i) => (
                        <SupplierAsk
                          key={i}
                          payeeId={a.payeeId!}
                          dueId={a.dueId ?? null}
                          requestedOn={a.requestedOn!}
                          payeeName={a.payeeName ?? undefined}
                          amountCents={a.amountCents}
                        />
                      ))}
                  </li>
                ))}
              </ol>
              {visibleOptions.length < plan.options.length ? (
                <p className="text-sm text-slate-500">Showing {visibleOptions.length} of {plan.options.length} options.</p>
              ) : null}
              </>
            )}
          </div>

          {plan.rejected.length > 0 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Alternatives considered and rejected</h2>
              <ul className="space-y-2">
                {visibleRejected.map((r) => (
                  <li key={r.id} className="bg-white rounded-xl border border-slate-200/60 p-3 text-sm text-slate-700">
                    <span className="font-semibold">{r.title}</span> - {r.reason}
                  </li>
                ))}
              </ul>
              {plan.rejected.length > visibleRejected.length ? (
                <p className="text-sm text-slate-500">+{plan.rejected.length - visibleRejected.length} more not shown</p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-4">
            <Link href="/approvals" className="text-sm font-semibold text-blue-600 hover:underline">Approvals & Guard decisions →</Link>
            <Link href="/fix" className="text-sm font-semibold text-blue-600 hover:underline">Fix the gap →</Link>
          </div>
        </>
      )}

      {candidates.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-base font-semibold text-slate-900">Money owed to you</h2>
          <ul className="divide-y divide-slate-100 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
            {candidates.map((c) => (
              <li key={c.orderId} className="px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-700">{c.customerName} · order #{c.orderNumber} · {formatRupees(c.amountCents)}</span>
                <span className="text-xs text-slate-500">consent: {c.contactConsent ? "yes" : "no"} · reminders: {c.remindersSentLast48h}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}