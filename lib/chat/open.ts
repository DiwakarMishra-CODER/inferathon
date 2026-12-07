import type { Cents, InboxResult, IsoDate } from "@/types";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import type { ChatBlock } from "./pick";

/**
 * B10: what an exported chat leaves open, worked out by code from what the inbox agent read and the shop's records as
 * of today. A promise whose day has passed while its order is still unpaid is "not kept"; a later promise for the same
 * order replaces an earlier one, and the count of promises is shown ("promised 2 times"). Nothing here is saved.
 */

export type OpenKind = "promise_broken" | "promise_due" | "payment_unverified" | "short_payment" | "order_not_recorded" | "adjustment" | "bill" | "question";

export interface OpenItem {
  kind: OpenKind;
  who: string;
  title: string;
  detail: string;
  /** The day the message that raised it was sent. */
  sentOn: IsoDate;
}

export interface ChatReport {
  open: OpenItem[];
  /** Promises whose order has since been paid in full. */
  kept: number;
  /** Messages the agent read that leave nothing open (a price question, a thank-you with an amount). */
  nothingOpen: number;
  /** Messages the agent couldn't read. */
  failed: number;
}

export interface OrderNow {
  id: string;
  number: number;
  totalCents: Cents;
  receivedCents: Cents;
}

/** Most urgent first. */
const ORDER: OpenKind[] = ["promise_broken", "payment_unverified", "short_payment", "promise_due", "adjustment", "order_not_recorded", "bill", "question"];
const UNVERIFIED = new Set(["Not in your UPI records", "UTR already used for another order", "Paid to someone else"]);

export function chatReport(blocks: readonly ChatBlock[], results: readonly (InboxResult | null)[], today: IsoDate, openOrders: readonly OrderNow[]): ChatReport {
  const open: OpenItem[] = [];
  let kept = 0;
  let nothingOpen = 0;
  let failed = 0;
  const promises = new Map<string, { block: ChatBlock; result: InboxResult; count: number }>();

  results.forEach((result, i) => {
    const block = blocks[i];
    if (!block) return;
    if (!result) {
      failed += 1;
      return;
    }
    const p = result.proposal;
    const who = result.from.name || block.sender;
    const item = (kind: OpenKind, title: string, detail: string) => open.push({ kind, who, title, detail, sentOn: block.sentOn });

    if (p?.kind === "EXPECT_MONEY" && p.orderId && p.date) {
      const earlier = promises.get(p.orderId);
      promises.set(p.orderId, { block, result, count: (earlier?.count ?? 0) + 1 });
      return;
    }
    if (p?.kind === "NOTE" && UNVERIFIED.has(p.title)) return item("payment_unverified", p.title, `${p.detail} Said on ${formatDay(block.sentOn)}.`);
    if (p?.kind === "SHORT_PAYMENT") return item("short_payment", p.title, p.detail);
    if (p?.kind === "ADD_ORDER") return item("order_not_recorded", p.title, `Asked for on ${formatDay(block.sentOn)}, and not in your orders. Forward it on the inbox to add it.`);
    if (p?.kind === "ADD_CREDIT") {
      const amount = p.amountCents !== null ? formatRupees(p.amountCents) : "money";
      return item("adjustment", `${who} owes you ${amount}`, `Said on ${formatDay(block.sentOn)}${p.creditReason ? ` ("${p.creditReason}")` : ""}. Check it comes off their next bill.`);
    }
    if (p?.kind === "UPDATE_PAYMENT" || p?.kind === "ADD_PAYMENT") return item("bill", p.title, `From the chat, ${formatDay(block.sentOn)}. Check it against your planned payments.`);
    if (result.status === "QUESTION" && result.questions.length > 0) return item("question", result.questions[0]!, `About "${clip(block.text)}", ${formatDay(block.sentOn)}.`);
    nothingOpen += 1;
  });

  for (const [orderId, { block, result, count }] of promises) {
    const p = result.proposal!;
    const order = openOrders.find((o) => o.id === orderId);
    const unpaid = order ? order.totalCents - order.receivedCents : 0;
    if (!order || unpaid <= 0) {
      kept += 1;
      continue;
    }
    const times = count > 1 ? ` Promised ${count} times in this chat; this is the latest.` : "";
    const promised = formatRupees(p.amountCents ?? unpaid);
    if (p.date! < today) {
      open.push({ kind: "promise_broken", who: result.from.name, title: `${result.from.name}'s promise wasn't kept`, detail: `Promised ${promised} by ${formatDay(p.date!)}. That day has passed and order #${order.number} still has ${formatRupees(unpaid)} unpaid.${times}`, sentOn: block.sentOn });
    } else {
      open.push({ kind: "promise_due", who: result.from.name, title: `${result.from.name} promised ${promised} by ${formatDay(p.date!)}`, detail: `Order #${order.number} has ${formatRupees(unpaid)} unpaid. Counted as promised, not paid.${times}`, sentOn: block.sentOn });
    }
  }

  open.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.sentOn.localeCompare(b.sentOn));
  return { open, kept, nothingOpen, failed };
}

function clip(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
