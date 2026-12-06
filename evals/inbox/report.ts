import type { InboxKind } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { scoreCase, summarize, type Answer, type CaseScore, type Expected, type Summary, type TestCase, type TestSet } from "./score";

/** What a run saved, per message, for each reader. Kept in evals/inbox/results/<set>.json. */
export interface AgentRecord {
  answer: Answer | null;
  error?: string;
  questions: string[];
  english: string | null;
  confidence: number | null;
  trace: string[];
  ms: number;
  credits: number;
}

export interface GeminiRecord {
  answer: Answer | null;
  error?: string;
  question: string | null;
  ms: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface RunResults {
  set: string;
  today: string;
  ranOn: string;
  agent: { models: Record<string, string>; byCase: Record<string, AgentRecord> };
  gemini: { model: string | null; byCase: Record<string, GeminiRecord> };
}

const STATUS_WORDS: Record<Answer["status"], string> = {
  CHECKS_PASSED: "Checks passed",
  QUESTION: "Asks",
  MATCHES_EXISTING: "Already on the month",
  NO_ACTION: "Nothing to do",
};

const CHANGE_WORDS: Record<NonNullable<Answer["change"]>, string> = {
  UPDATE_PAYMENT: "update a payment",
  ADD_PAYMENT: "new payment",
  EXPECT_MONEY: "expect money",
  ADD_GOAL: "Want to do",
  SHORT_PAYMENT: "short payment",
  ADD_ORDER: "new order",
  ADD_CREDIT: "money off a bill",
  NOTE: "note",
};

const KIND_NAMES: Record<InboxKind, string> = {
  supplier_bill: "bill",
  payment_promise: "promise",
  payment_made: "paid",
  customer_order: "order",
  staff_request: "staff request",
  price_change: "price change",
  supplier_credit: "money off a bill",
  nothing_to_do: "nothing",
};

function details(change: Answer["change"] | undefined, amountCents: number | null | undefined, date: string | null | undefined): string {
  const parts: string[] = [];
  if (change) parts.push(CHANGE_WORDS[change]);
  if (amountCents) parts.push(formatRupees(amountCents));
  if (date) parts.push(formatDay(date));
  return parts.join(", ");
}

export function describeExpected(expected: Expected | Expected[]): string {
  return (Array.isArray(expected) ? expected : [expected]).map(describeOne).join(", or ");
}

function describeOne(e: Expected): string {
  const statuses = (Array.isArray(e.status) ? e.status : [e.status]).map((s) => STATUS_WORDS[s]).join(" or ");
  const more = details(e.change, e.amount === null || e.amount === undefined ? null : Math.round(e.amount * 100), e.date);
  return more ? `${statuses}: ${more}` : statuses;
}

export function describeAnswer(a: Answer | null, score: CaseScore | null): string {
  if (!a) return "No answer";
  const more = a.status === "NO_ACTION" ? "" : details(a.change, a.amountCents, a.date);
  const text = more ? `${STATUS_WORDS[a.status]}: ${more}` : STATUS_WORDS[a.status];
  if (!score || score.allRight) return `right: ${text}`;
  const misses = score.misses.map((m) => (m === "kind" && a.kind ? `read as ${KIND_NAMES[a.kind]}` : m));
  return `**wrong** (${misses.join(", ")}): ${text}`;
}

const pct = (right: number, of: number) => (of === 0 ? "-" : `${right} of ${of} (${Math.round((right / of) * 100)}%)`);
const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ");

function sourceOf(c: TestCase): "text" | "photo" | "voice" {
  return c.audio ? "voice" : c.image ? "photo" : "text";
}

export interface Scored {
  agent: { scores: Map<string, CaseScore>; summary: Summary } | null;
  gemini: { scores: Map<string, CaseScore>; summary: Summary } | null;
}

export function scoreRun(set: TestSet, results: RunResults): Scored {
  const score = (byCase: Record<string, { answer: Answer | null }>) => {
    if (!set.cases.every((c) => byCase[c.id])) return null;
    const scores = new Map(set.cases.map((c) => [c.id, scoreCase(c.expect, byCase[c.id]!.answer)]));
    return { scores, summary: summarize([...scores.values()]) };
  };
  return { agent: score(results.agent.byCase), gemini: score(results.gemini.byCase) };
}

/** The report, in Markdown: the headline numbers, then every message. */
export function buildReport(set: TestSet, results: RunResults, scored: Scored): string {
  const count = (pick: (c: TestCase) => string) => {
    const counts = new Map<string, number>();
    for (const c of set.cases) counts.set(pick(c), (counts.get(pick(c)) ?? 0) + 1);
    return counts;
  };
  const langs = count((c) => c.lang);
  const sources = count(sourceOf);
  const name = (s: string, n = 2) => ({ hinglish: "Hinglish", hindi: "Hindi", english: "English", text: n === 1 ? "text" : "texts", photo: n === 1 ? "photo" : "photos", voice: n === 1 ? "voice note" : "voice notes" })[s] ?? s;
  const mix = (m: Map<string, number>) => [...m.entries()].map(([k, n]) => `${n} ${name(k, n)}`).join(", ");

  const a = scored.agent?.summary;
  const g = scored.gemini?.summary;
  const agentRecords = set.cases.map((c) => results.agent.byCase[c.id]).filter((r): r is AgentRecord => !!r);
  const geminiRecords = set.cases.map((c) => results.gemini.byCase[c.id]).filter((r): r is GeminiRecord => !!r);
  const credits = agentRecords.reduce((s, r) => s + r.credits, 0);
  const tokens = geminiRecords.reduce((s, r) => s + (r.inputTokens ?? 0) + (r.outputTokens ?? 0), 0);
  const row = (label: string, ours: string, theirs: string) => `| ${label} | ${ours} | ${theirs} |`;
  const t = (s: Summary | undefined, f: (s: Summary) => string) => (s ? f(s) : "not run");

  const lines: string[] = [];
  lines.push(`# Inbox agent accuracy: ${set.name} set`, "");
  lines.push(`${set.cases.length} messages (${mix(langs)}; ${mix(sources)}) to the demo shop on ${formatDay(set.today)} ${set.today.slice(0, 4)}. Run on ${results.ranOn}. ${set.about}`, "");
  lines.push(`| | Our agent (SIE models + code checks) | Plain Gemini (${results.gemini.model ?? "not run"}) |`, "|---|---|---|");
  lines.push(row("**Fully right**", t(a, (s) => `**${pct(s.allRight, s.cases)}**`), t(g, (s) => `**${pct(s.allRight, s.cases)}**`)));
  lines.push(row("Right kind of message", t(a, (s) => pct(s.kind.right, s.kind.of)), t(g, (s) => pct(s.kind.right, s.kind.of))));
  lines.push(row("Right outcome (go ahead, ask, already there, nothing to do)", t(a, (s) => pct(s.outcome.right, s.outcome.of)), t(g, (s) => pct(s.outcome.right, s.outcome.of))));
  lines.push(row("Right amount", t(a, (s) => pct(s.amount.right, s.amount.of)), t(g, (s) => pct(s.amount.right, s.amount.of))));
  lines.push(row("Right day", t(a, (s) => pct(s.date.right, s.date.of)), t(g, (s) => pct(s.date.right, s.date.of))));
  lines.push(row("**Went ahead and was wrong** (lower is better)", t(a, (s) => `**${s.confidentWrong}**`), t(g, (s) => `**${s.confidentWrong}**`)));
  lines.push(row("Asked when it didn't need to", t(a, (s) => String(s.askedNeedlessly)), t(g, (s) => String(s.askedNeedlessly))));
  if ((a?.noAnswer ?? 0) + (g?.noAnswer ?? 0) > 0) lines.push(row("No answer (an error)", t(a, (s) => String(s.noAnswer)), t(g, (s) => String(s.noAnswer))));
  lines.push(
    row(
      "Time per message (median)",
      agentRecords.length ? seconds(median(agentRecords.map((r) => r.ms))) : "-",
      geminiRecords.length ? seconds(median(geminiRecords.map((r) => r.ms))) : "-",
    ),
  );
  lines.push(
    row(
      "Cost of the whole set",
      agentRecords.length ? `${credits.toLocaleString("en-IN")} SIE credits ($${(credits * 0.00001).toFixed(4)})` : "-",
      geminiRecords.length ? `${tokens.toLocaleString("en-IN")} tokens` : "-",
    ),
  );
  lines.push("");

  const byGroup = (pick: (c: TestCase) => string) =>
    [...count(pick).keys()].map((k) => {
      const ids = set.cases.filter((c) => pick(c) === k).map((c) => c.id);
      const right = (s: Scored["agent"]) => (s ? `${ids.filter((id) => s.scores.get(id)?.allRight).length}` : "-");
      return `| ${name(k)} | ${right(scored.agent)} of ${ids.length} | ${right(scored.gemini)} of ${ids.length} |`;
    });
  lines.push("Fully right, by language and kind of message:", "", "| | Our agent | Plain Gemini |", "|---|---|---|", ...byGroup((c) => c.lang), ...byGroup(sourceOf), "");

  lines.push(
    "**Went ahead and was wrong** counts answers that didn't ask and got something wrong: a wrong amount or day that could reach the month, an unpaid order treated as paid, a bill dropped as nothing to do. **Asked when it didn't need to** costs the owner a tap, never money.",
    "",
  );
  lines.push("## Every message", "", "| Message | Right answer | Our agent | Plain Gemini |", "|---|---|---|---|");
  for (const c of set.cases) {
    const what = c.text ? `"${c.text.length > 90 ? `${c.text.slice(0, 89)}…` : c.text}"` : `(${sourceOf(c)}: ${c.image ?? c.audio})`;
    const ours = results.agent.byCase[c.id];
    const theirs = results.gemini.byCase[c.id];
    lines.push(
      `| **${c.id}**, from ${cell(c.sender)}: ${cell(what)} | ${cell(describeExpected(c.expect))}. ${cell(c.why)} | ${ours ? cell(describeAnswer(ours.answer, scored.agent?.scores.get(c.id) ?? null)) : "not run"} | ${theirs ? cell(describeAnswer(theirs.answer, scored.gemini?.scores.get(c.id) ?? null)) : "not run"} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}
