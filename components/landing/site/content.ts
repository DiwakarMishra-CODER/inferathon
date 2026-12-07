/**
 * Every link and story number the landing page shows, in one place, so nothing drifts between sections.
 * Numbers are the SIMULATED Chashni Sweets sample shop (DEMO.md). Accuracy numbers are the measured practice-set result
 * in evals/inbox/results/practice.md (41 messages the agent was tuned on; the hidden set is not scored yet).
 */
export const LINKS = {
  /** The working demo: the guided walk through the sample shop (app/(owner)/demo). */
  demo: "/demo",
  /** Try your own numbers on the real forecast, nothing saved (app/(landing)/try). */
  tryNumbers: "/try",
  repo: "https://github.com/DiwakarMishra-CODER/inferathon",
  docs: "https://github.com/DiwakarMishra-CODER/inferathon#readme",
  docsSie: "https://github.com/DiwakarMishra-CODER/inferathon#how-tmrw-uses-superlinked-sie",
  superlinked: "https://superlinked.com",
  accuracy: "https://github.com/DiwakarMishra-CODER/inferathon/blob/main/evals/inbox/results/practice.md",
} as const;

export const ANCHORS = {
  top: "top",
  problem: "problem",
  how: "how-it-works",
  features: "features",
  trust: "trust",
  outcomes: "outcomes",
  start: "start",
} as const;

export const STORY = {
  shop: "Chashni Sweets",
  customer: "Shubh Vivah Caterers",
  customerShort: "Shubh Vivah",
  promised: "₹48,000",
  received: "₹25,000",
  stillPromised: "₹23,000",
  dairy: "Doodhwala Dairy",
  milk: "₹60,000",
  rent: "₹35,000",
  shortDay: "Thu 10 Dec",
  movedTo: "Sat 12 Dec",
  due: "₹95,000",
  ready: "₹88,000",
  minimum: "₹50,000",
  belowMinimum: "₹7,000",
  cushionIfMissed: "₹43,000",
  spareIfPaid: "₹16,000",
  loan: "₹7,000",
  loanBack: "₹7,140",
} as const;

/** Measured on the practice set (evals/inbox/results/practice.md, run 7 Dec 2026). */
export const ACCURACY = {
  fullyRight: "37 of 41",
  fullyRightPct: "90%",
  geminiFullyRight: "28 of 41",
  wentAheadWrong: "0",
  geminiWentAheadWrong: "5",
  guardRules: "9",
  sieModels: "10",
} as const;
