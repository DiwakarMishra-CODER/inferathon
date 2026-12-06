import { z } from "zod";
import type { Cents, InboxKind, InboxProposal, InboxResult, InboxStatus, IsoDate } from "@/types";

/**
 * The accuracy test's answer sheet and scoring. A test set is a JSON file of forwarded messages, each with the right
 * answer a careful shop manager would give; the same scoring is used for our agent and for plain Gemini.
 * Pure: no models, no files.
 */

export const KIND_VALUES = ["supplier_bill", "payment_promise", "payment_made", "customer_order", "staff_request", "price_change", "supplier_credit", "nothing_to_do"] as const satisfies readonly InboxKind[];
export const STATUS_VALUES = ["CHECKS_PASSED", "QUESTION", "MATCHES_EXISTING", "NO_ACTION"] as const satisfies readonly InboxStatus[];
export const CHANGE_VALUES = ["UPDATE_PAYMENT", "ADD_PAYMENT", "EXPECT_MONEY", "ADD_GOAL", "SHORT_PAYMENT", "ADD_ORDER", "ADD_CREDIT", "NOTE"] as const satisfies readonly InboxProposal["kind"][];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const oneOrMore = <T extends z.ZodType>(item: T) => z.union([item, z.array(item).min(1)]);

/** Leave a field out to not score it; null means "there shouldn't be one". */
const expectSchema = z.strictObject({
  kind: oneOrMore(z.enum(KIND_VALUES)).optional(),
  status: oneOrMore(z.enum(STATUS_VALUES)),
  change: z.enum(CHANGE_VALUES).nullable().optional(),
  /** Whole rupees, as the owner would say it (62000 is ₹62,000). */
  amount: z.number().nonnegative().nullable().optional(),
  date: isoDate.nullable().optional(),
});

const caseSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/, "Use lowercase letters, digits and hyphens"),
    sender: z.string().min(1),
    lang: z.enum(["hinglish", "hindi", "english"]),
    text: z.string().min(1).optional(),
    /** A file, from the repo's root folder: public/samples/ghee-bill.png. */
    image: z.string().optional(),
    audio: z.string().optional(),
    /** The right answer, or a list when more than one is right. */
    expect: z.union([expectSchema, z.array(expectSchema).min(2)]),
    why: z.string().min(1),
  })
  .refine((c) => c.text || c.image || c.audio, "Give a text, an image or an audio file.");

export const testSetSchema = z
  .strictObject({
    name: z.string().min(1),
    about: z.string(),
    /** The demo shop's "today" the answers were worked out for. */
    today: isoDate,
    cases: z.array(caseSchema).min(1),
  })
  .refine((s) => new Set(s.cases.map((c) => c.id)).size === s.cases.length, "Every case needs its own id.");

export type TestSet = z.infer<typeof testSetSchema>;
export type TestCase = TestSet["cases"][number];
export type Expected = z.infer<typeof expectSchema>;

/** What one reader (our agent, or plain Gemini) made of a message, in the answer sheet's terms. */
export interface Answer {
  kind: InboxKind | null;
  status: InboxStatus;
  change: InboxProposal["kind"] | null;
  amountCents: Cents | null;
  date: IsoDate | null;
}

/** Our agent's result as an answer: the proposal's amount and day when there is one, else what the message said. */
export function answerFromAgent(result: InboxResult): Answer {
  return {
    kind: result.kind,
    status: result.status,
    change: result.proposal?.kind ?? null,
    amountCents: result.proposal?.amountCents ?? result.amountCents,
    date: result.proposal?.date ?? result.date,
  };
}

/** null: not scored for this message. */
export interface CaseScore {
  kind: boolean | null;
  /** The status, and the change when the answer sheet names one. */
  outcome: boolean;
  amount: boolean | null;
  date: boolean | null;
  allRight: boolean;
  /** Went ahead (didn't ask) and was wrong: the mistake that can reach the month or let goods go unpaid. */
  confidentWrong: boolean;
  /** Asked when the message had everything: costs the owner a tap, never money. */
  askedNeedlessly: boolean;
  /** What was wrong, in a few words. */
  misses: string[];
}

const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

/**
 * Scores one answer against the right answer, or the closest of several right answers. A reader that failed to
 * answer (null) gets nothing right but isn't counted as confident.
 */
export function scoreCase(expected: Expected | Expected[], got: Answer | null): CaseScore {
  const scores = (Array.isArray(expected) ? expected : [expected]).map((e) => scoreOne(e, got));
  // The closest: fewest misses, and on a tie the one whose outcome matched.
  const closer = (a: CaseScore, b: CaseScore) => a.misses.length - b.misses.length || Number(b.outcome) - Number(a.outcome);
  return scores.find((s) => s.allRight) ?? [...scores].sort(closer)[0]!;
}

function scoreOne(expected: Expected, got: Answer | null): CaseScore {
  const statuses = list(expected.status);
  if (!got) {
    return { kind: expected.kind === undefined ? null : false, outcome: false, amount: expected.amount === undefined ? null : false, date: expected.date === undefined ? null : false, allRight: false, confidentWrong: false, askedNeedlessly: false, misses: ["no answer"] };
  }
  const misses: string[] = [];
  const kind = expected.kind === undefined ? null : list(expected.kind).includes(got.kind as InboxKind);
  const statusRight = statuses.includes(got.status);
  const changeRight = expected.change === undefined || got.change === expected.change;
  const outcome = statusRight && changeRight;
  const amount = expected.amount === undefined ? null : got.amountCents === (expected.amount === null ? null : Math.round(expected.amount * 100));
  const date = expected.date === undefined ? null : got.date === expected.date;
  if (kind === false) misses.push("kind");
  if (!statusRight) misses.push(got.status === "QUESTION" ? "asked" : "status");
  if (statusRight && !changeRight) misses.push("change");
  if (amount === false) misses.push("amount");
  if (date === false) misses.push("day");
  const allRight = misses.length === 0;
  // Proposing the amount and day the month already has changes nothing: not right, but no harm done.
  const noOp = misses.length === 1 && misses[0] === "status" && statuses.includes("MATCHES_EXISTING") && got.status === "CHECKS_PASSED";
  return {
    kind,
    outcome,
    amount,
    date,
    allRight,
    confidentWrong: got.status !== "QUESTION" && !allRight && !noOp,
    askedNeedlessly: got.status === "QUESTION" && !statuses.includes("QUESTION"),
    misses,
  };
}

export interface Tally {
  right: number;
  of: number;
}

export interface Summary {
  cases: number;
  allRight: number;
  kind: Tally;
  outcome: Tally;
  amount: Tally;
  date: Tally;
  confidentWrong: number;
  askedNeedlessly: number;
  noAnswer: number;
}

const tally = (values: (boolean | null)[]): Tally => ({ right: values.filter((v) => v === true).length, of: values.filter((v) => v !== null).length });

export function summarize(scores: CaseScore[]): Summary {
  return {
    cases: scores.length,
    allRight: scores.filter((s) => s.allRight).length,
    kind: tally(scores.map((s) => s.kind)),
    outcome: tally(scores.map((s) => s.outcome)),
    amount: tally(scores.map((s) => s.amount)),
    date: tally(scores.map((s) => s.date)),
    confidentWrong: scores.filter((s) => s.confidentWrong).length,
    askedNeedlessly: scores.filter((s) => s.askedNeedlessly).length,
    noAnswer: scores.filter((s) => s.misses.includes("no answer")).length,
  };
}
