import type { Metadata } from "next";
import Link from "next/link";
import type { AffordabilityCheck, DemoStoreStatus, Forecast, RecoveryCandidate } from "@/types";
import { ErrorState } from "@/components/ui";
import { ResetDemo } from "@/components/app/ResetDemo";
import { AdvanceDay } from "@/components/app/AdvanceDay";
import { GuidedDemoWizard, type GuidedStep } from "@/components/app/GuidedDemoWizard";
import { getDemoStoreStatus, getVisitorStoreId } from "@/lib/demo";
import { buildHeadline, canAfford, getForecast } from "@/lib/forecast";
import { findRecoveryCandidates } from "@/lib/recovery";
import { todayForStore } from "@/lib/shared/clock";
import { isDatabaseConfigured } from "@/lib/shared/db";
import { addDays, formatDay, formatDayWithYear, weekdayIndex } from "@/lib/shared/dates";
import { formatRupees, formatShortfall } from "@/lib/shared/money";
import { resetMyCopy, advanceDay } from "./actions";

export const metadata: Metadata = { title: "Demo guide - tmrw" };

interface StoryData {
  forecast: Forecast | null;
  candidate: RecoveryCandidate | null;
  afford: AffordabilityCheck | null;
  monday: string;
}

function nextMonday(from: string): string {
  for (let i = 1; i <= 7; i++) {
    const day = addDays(from, i);
    if (weekdayIndex(day) === 1) return day;
  }
  return addDays(from, 7);
}

async function loadStory(storeId: string): Promise<StoryData> {
  const monday = nextMonday(await todayForStore(storeId));
  const [forecast, candidates, afford] = await Promise.allSettled([
    getForecast(storeId),
    findRecoveryCandidates(storeId),
    canAfford(storeId, 20_000_00, monday),
  ]);
  const ok = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
  const list = ok(candidates) ?? [];
  return {
    forecast: ok(forecast),
    candidate: list.find((c) => c.contactConsent) ?? list[0] ?? null,
    afford: ok(afford),
    monday,
  };
}

function buildSteps({ forecast, candidate, afford, monday }: StoryData): GuidedStep[] {
  const gap = forecast?.firstShortfall ?? null;
  const gapDay = gap ? formatDay(gap.date) : "Thu 10 Dec";
  const amount = candidate ? formatRupees(candidate.amountCents) : "₹48,000";
  const who = candidate ? `${candidate.customerName}'s` : "an";

  return [
    {
      title: "Read the 30-day forecast",
      todo: "Open Overview and look at the next 30 days.",
      see: forecast
        ? `"${buildHeadline(forecast).text}" ${gapDay} shows as short in the daily strip.`
        : `A forecast showing a short day on ${gapDay}.`,
      uses: ["simulated"],
      link: { label: "Open Overview", href: "/today" },
    },
    {
      title: "Remind the customer who owes",
      todo: `Open Decisions. The reminder helper finds ${who} unpaid ${amount} order and drafts a polite reminder. Press Approve.`,
      see:
        candidate && candidate.amountCents > 10_000_00
          ? "Margin Guard: Needs your OK (rule 8: a reminder about more than ₹10,000 goes past you first). After you approve, it checks again, and Sent reminders shows the message with a UPI payment link."
          : "Margin Guard checks consent and how often the customer was contacted: Approved. Sent reminders shows the message with a UPI payment link.",
      uses: ["simulated"],
      link: { label: "Open Decisions", href: "/approvals" },
    },
    {
      title: "Pay as the customer, by UPI",
      todo: "In Sent reminders, open the UPI payment link and press Pay. It stands in for the customer's UPI app.",
      see: `The signed payment callback is checked and recorded once. The full ${amount} arrives (UPI has no fee), and ${gapDay} is covered.`,
      uses: ["simulated"],
      link: { label: "Open Sent reminders", href: "/approvals#outbox-title" },
    },
    {
      title: "Watch a repeat reminder get stopped",
      todo: "In Decisions, press 'Send a follow-up' for the same order.",
      see: "Margin Guard rule 1 (Already paid): Blocked. The UPI records show it paid, with its UTR. The receipt is stamped BLOCKED and the customer isn't disturbed.",
      uses: ["simulated"],
      link: { label: "Open Decisions", href: "/approvals#outbox-title" },
    },
    {
      title: "Or fix the short day another way",
      todo: `Open Fix the gap (after Reset, before anyone pays) and compare the ways to cover ${gapDay}.`,
      see: `Move the milk bill to a later day, or take a small short-term loan. Both are simulated, and the Margin Guard says Needs your OK (rule 8). Once the customer has paid, ${gapDay} is already covered and there's nothing left to fix.`,
      uses: ["simulated"],
      link: { label: "Compare the fixes", href: "/fix" },
    },
    {
      title: "Ask: 'Can I afford a ₹20,000 order on Monday?'",
      todo: "Open Ask and type: 'Can I afford a ₹20,000 order on Monday?' Or in Hinglish: 'Kya main somvar ko 20k ka order le sakti hoon?'",
      see: afford ? affordAnswer(afford, monday) : `An answer for ${formatDay(monday)}, worked out from the shop's numbers.`,
      uses: ["simulated"],
      link: { label: "Open Ask", href: "/ask" },
    },
  ];
}

function affordAnswer(afford: AffordabilityCheck, monday: string): string {
  const day = formatDay(monday);
  const after = formatRupees(afford.balanceAfterOnDateCents);
  if (afford.affordable) {
    return `Worked out from the shop's numbers: Yes. After the order, ${day} ends at ${after}, and no later day drops below your minimum.`;
  }
  const gap = afford.shortfallAfter;
  return gap
    ? `Worked out from the shop's numbers: No. ${day} ends at ${after}, but the order would leave ${formatDay(gap.date)} ${formatShortfall(gap.amountCents)} short.`
    : `Worked out from the shop's numbers: No. ${day} would drop below your minimum.`;
}

export default async function DemoPage() {
  const storeId = await getVisitorStoreId();
  let status: DemoStoreStatus | null = null;
  let problem: string | null = null;

  if (!isDatabaseConfigured()) {
    problem =
      "There's no database connected, so nothing you do is saved. The steps below still explain the story.";
  } else {
    try {
      status = await getDemoStoreStatus(storeId);
    } catch (error) {
      console.error("[demo] could not read store status:", error instanceof Error ? error.message : error);
      problem = "Could not fetch active store state. The steps below remain operational.";
    }
  }

  const storeDay = await todayForStore(storeId);
  const steps = buildSteps(await loadStory(storeId));
  const startDay = formatDayWithYear(storeDay);

  return (
    <div className="space-y-8 max-w-[960px] mx-auto">
      {/* ── Welcome Hero ── */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-6 sm:p-8 shadow-sm space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-blue-600">
            Interactive Walkthrough
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-black text-slate-900 tracking-tight">
          See how tmrw works.
        </h1>
        <p className="max-w-[75ch] text-sm sm:text-base text-slate-600 leading-relaxed">
          tmrw keeps a small Indian shop&apos;s money month on one page. It sees the short day before it arrives, reminds customers who owe, and offers ways to fix the gap. Agents only propose; every action passes the <strong>Margin Guard</strong>, fixed safety rules written in code.
        </p>
        <div className="pt-2 flex flex-wrap items-center gap-4 text-xs font-mono text-slate-500">
          <span>Demo shop: <strong className="text-slate-900">Chashni Sweets, Jaipur</strong></span>
          <span>-</span>
          <span>Today in the demo: <strong className="text-slate-900">{startDay}</strong></span>
          <span>-</span>
          <span>Payments: <strong className="text-emerald-700 font-semibold">Simulated UPI</strong></span>
        </div>
      </div>

      {/* ── Main Stepper & Sidebar Layout ── */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] items-start">
        {/* Left: Guided Step Wizard */}
        <section aria-labelledby="story-title" className="space-y-6">
          <GuidedDemoWizard steps={steps} startDay={startDay} />
        </section>

        {/* Right: Environment & Control Center */}
        <aside className="space-y-6 lg:sticky lg:top-8">
          {/* Reset Control Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Reset Demo Instance
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Puts your own copy of Chashni Sweets back to {startDay}. Other visitors&apos; copies aren&apos;t touched.
              </p>
            </div>

            <dl className="divide-y divide-slate-100 text-xs">
              <Row label="Demo Clock" value={startDay} />
              <Row
                label="Orders in Database"
                value={status?.exists ? String(status.counts.orders) : "Active"}
              />
              <Row
                label="Ledger Records"
                value={status?.exists ? String(status.counts.ledgerEntries) : "Active"}
              />
            </dl>

            <div className="pt-2 space-y-3">
              <ResetDemo action={resetMyCopy} startDay={formatDay(storeDay)} disabled={!status} />
              <AdvanceDay action={advanceDay} disabled={!status} />
            </div>
          </div>

          {/* Try Your Own Scenario */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Try Your Own Numbers
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Test custom initial balances, daily sales volume, and scheduled recurring bills in our what-if financial model.
            </p>
            <div className="pt-1">
              <Link
                href="/try"
                className="w-full flex items-center justify-center py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-semibold transition-colors"
              >
                Open Cash Flow Simulator →
              </Link>
            </div>
          </div>

          {problem && (
            <ErrorState
              title="Demo Database Status"
              body={problem}
              retryHref="/demo"
            />
          )}

          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs text-slate-500 flex items-center justify-between">
            <span>Customer storefront view:</span>
            <Link
              href="/store"
              className="text-blue-600 font-semibold hover:underline"
            >
              Chashni Sweets shop →
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2 text-xs">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-mono font-semibold text-slate-900">{value}</dd>
    </div>
  );
}
