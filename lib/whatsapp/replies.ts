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

/**
 * After the agent has read a message from the linked phone. Kept free of names and amounts: the guard model
 * (Qwen3Guard on SIE) reads every reply and holds back anything it rates as personal or financial data, and the
 * rule is that only "Safe" goes out. The full reading, with every amount, waits on the Inbox page.
 */
export function replyFor(r: InboxResult, inboxUrl: string): string {
  if (r.status === "QUESTION") return `Chashni Sweets demo: read, with one question for you first. Answer it on the demo's Inbox page: ${inboxUrl}`;
  if (r.status === "NO_ACTION") return "Chashni Sweets demo: read. Nothing in the month changes.";
  if (r.status === "MATCHES_EXISTING") return "Chashni Sweets demo: read. It's already on the month, nothing to change.";
  if (r.impact) return `Chashni Sweets demo: read. It changes ${formatDay(r.impact.date)}. Review it on the demo's Inbox page: ${inboxUrl}`;
  return `Chashni Sweets demo: read. Review it on the demo's Inbox page: ${inboxUrl}`;
}

export function linkedReply(playsAs: string): string {
  return `You're connected to the Chashni Sweets demo as ${playsAs}. Send a text, a voice note or a bill photo.`;
}

export function codeFailedReply(inboxUrl: string): string {
  return `Chashni Sweets demo: that link code didn't work. Get a new one on the demo's Inbox page: ${inboxUrl}`;
}

export function notReadReply(note: string): string {
  return `tmrw couldn't read that. ${sentence(note)}`;
}
