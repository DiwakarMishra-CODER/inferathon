import type { DayState, InboxImpact, InboxResult } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";

/**
 * What tmrw says back on WhatsApp, and only ever to the phone that was linked with a code from the owner's /inbox:
 * the owner, or whoever they chose. Built by code from the agent's checked result, so a reply can't state an amount
 * or a day the agent didn't work out. Plain sentences, no exclamation marks, no emoji (AGENTS.md section 7).
 */

function sentence(text: string): string {
  const t = text.trim();
  return /[.?]$/.test(t) ? t : `${t}.`;
}

function dayState(state: DayState, shortCents: number): string {
  return state === "short" ? `${formatRupees(shortCents)} short` : state;
}

/** "Thu 10 Dec: ₹7,000 short now, ₹9,000 short with this." */
export function impactLine(impact: InboxImpact): string {
  return `${formatDay(impact.date)}: ${dayState(impact.beforeState, impact.beforeShortCents)} now, ${dayState(impact.afterState, impact.afterShortCents)} with this.`;
}

/** After the agent has read a message from the linked phone. */
export function replyFor(r: InboxResult, inboxUrl: string): string {
  if (r.status === "QUESTION") {
    return [`tmrw read it, and needs your answer first: ${sentence(r.questions[0] ?? "Something isn't clear")}`, `Answer it on tmrw: ${inboxUrl}`].join("\n");
  }
  if (r.status === "NO_ACTION") return "tmrw read it. Nothing in your month changes.";
  if (r.status === "MATCHES_EXISTING") return `tmrw read it. It's already on your month${r.proposal ? `: ${sentence(r.proposal.title)}` : "."} Nothing to change.`;
  const lines = [r.proposal ? `tmrw read it. ${sentence(r.proposal.title)}` : "tmrw read it."];
  if (r.impact) lines.push(impactLine(r.impact));
  lines.push(r.changeId ? `Keep or discard it on tmrw. Nothing changes until you do: ${inboxUrl}` : `Open tmrw: ${inboxUrl}`);
  return lines.join("\n");
}

export function linkedReply(playsAs: string): string {
  return `Linked. What you send to this number now goes to your copy of tmrw, read as ${playsAs}. Send a text, a voice note or a bill photo.`;
}

export function codeFailedReply(inboxUrl: string): string {
  return `That code didn't work: it may be old or mistyped. Get a new one on tmrw's Inbox page: ${inboxUrl}`;
}

export function notReadReply(note: string): string {
  return `tmrw couldn't read that. ${sentence(note)}`;
}
