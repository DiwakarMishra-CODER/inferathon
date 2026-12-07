import { STORY } from "../content";

/**
 * What the Margin Guard illustration on the trust section shows. Every rule name, outcome and reason follows the real
 * Guard (AGENTS.md section 4, lib/guard): a payment move is checked by rules 5, 6 and 8 (always waits for the owner);
 * a reminder by rules 1-5 and 8 (an order over ₹10,000 waits for the owner). Illustration only: nothing here calls
 * the Guard, sends a message or moves money.
 */
export type RuleOutcome = "pass" | "ok" | "na";

export interface GuardRule {
  name: string;
  outcome: RuleOutcome;
  reason?: string;
}

export interface GuardScenario {
  id: "move" | "remind";
  proposal: string;
  rules: GuardRule[];
  approved: string;
}

export const OUTCOME_WORD: Record<RuleOutcome, string> = {
  pass: "Pass",
  ok: "Needs your OK",
  na: "Not applicable",
};

export const SCENARIOS: Record<GuardScenario["id"], GuardScenario> = {
  move: {
    id: "move",
    proposal: `Move the ${STORY.milk} milk bill from ${STORY.shortDay} to ${STORY.movedTo} (asked by the Recovery agent)`,
    rules: [
      { name: "Duplicate action", outcome: "pass" },
      { name: "Minimum balance", outcome: "pass", reason: "no day drops lower than before" },
      { name: "Owner approval", outcome: "ok", reason: "moving a payment always waits for you" },
      { name: "6 other rules", outcome: "na" },
    ],
    approved: "Approved by you - Simulated. Due date moved in this illustration only.",
  },
  remind: {
    id: "remind",
    proposal: `Remind ${STORY.customer} about the ${STORY.stillPromised} still promised (drafted by the Recovery agent)`,
    rules: [
      { name: "Already paid", outcome: "pass", reason: `${STORY.stillPromised} of the ${STORY.promised} order is still unpaid` },
      { name: "Consent", outcome: "pass", reason: `${STORY.customerShort} agreed to reminders` },
      { name: "Contact frequency", outcome: "pass", reason: "fewer than 2 reminders in 48 hours" },
      { name: "Risk hold", outcome: "pass" },
      { name: "Duplicate action", outcome: "pass" },
      { name: "Owner approval", outcome: "ok", reason: "an order over ₹10,000 waits for you" },
      { name: "3 other rules", outcome: "na" },
    ],
    approved: "Approved by you - Simulated. No message leaves this page.",
  },
};
