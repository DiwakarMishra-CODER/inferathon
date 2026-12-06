import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import type { OpenOrder } from "./context";
import { ITEM_WORDS, THRESHOLDS } from "./rules";

/**
 * Which of a customer's unpaid orders a message is about. Code links first (the customer has one order, or the amount
 * fits exactly one); only when it can't does SIE's reranker score each order against the message, and code decides
 * from the scores: one clear winner is linked, anything closer is a question. A wrong link puts a promise on the wrong
 * order, which is worse than asking.
 */

/** How customers name an item besides its own name: "shaadi ki mithai" for wedding mithai. Latin script, at most two. */
function otherNames(sku: string, name: string): string[] {
  const own = name.toLowerCase();
  return (ITEM_WORDS[sku] ?? []).filter((w) => /^[a-z ]+$/.test(w) && !own.includes(w)).slice(0, 2);
}

/** "Order #1042: 40 × Wedding mithai, per kg (shaadi ki mithai); ₹48,000 still owed, due Tue 1 Dec." Written by code. */
export function describeOrder(o: OpenOrder): string {
  const items = o.lines.map((l) => {
    const also = otherNames(l.sku, l.name);
    return `${l.quantity} × ${l.name}${also.length ? ` (${also.join(", ")})` : ""}`;
  });
  const owed = Math.max(0, o.totalCents - o.receivedCents);
  return `Order #${o.number}: ${items.join("; ") || "items not recorded"}; ${formatRupees(owed)} still owed${o.dueOn ? `, due ${formatDay(o.dueOn)}` : ""}.`;
}

/** "#1042 (40 × Wedding mithai, per kg, ₹48,000)": an order as the owner is asked about it. */
function shortName(o: OpenOrder): string {
  const items = o.lines.map((l) => `${l.quantity} × ${l.name}`).join(", ");
  return `#${o.number} (${items ? `${items}, ` : ""}${formatRupees(Math.max(0, o.totalCents - o.receivedCents))})`;
}

export type LinkDecision =
  | { kind: "linked"; order: OpenOrder; score: number; runnerUp: number | null }
  | { kind: "ask"; question: string; best: number | null };

/** Decides from the reranker's scores. Pure: tested without SIE. */
export function decideLink(orders: readonly OpenOrder[], ranked: readonly { id: string; score: number }[]): LinkDecision {
  const scored = orders
    .map((o) => ({ order: o, score: ranked.find((r) => r.id === o.id)?.score ?? Number.NEGATIVE_INFINITY }))
    .filter((x) => Number.isFinite(x.score))
    .sort((a, b) => b.score - a.score);
  const [top, next] = scored;
  const which = `Which order is this about: ${orders.map(shortName).join(" or ")}?`;
  if (!top) return { kind: "ask", question: which, best: null };
  const clear = top.score >= THRESHOLDS.minLinkScore && (next === undefined || top.score - next.score >= THRESHOLDS.minLinkMargin);
  return clear ? { kind: "linked", order: top.order, score: top.score, runnerUp: next?.score ?? null } : { kind: "ask", question: which, best: top.score };
}

/** "#1042 0.93, #1103 0.08": the reranker's scores, for the agent's trace. */
export function scoreWords(orders: readonly OpenOrder[], ranked: readonly { id: string; score: number }[]): string {
  return [...ranked]
    .sort((a, b) => b.score - a.score)
    .map((r) => `#${orders.find((o) => o.id === r.id)?.number ?? "?"} ${r.score.toFixed(2)}`)
    .join(", ");
}
