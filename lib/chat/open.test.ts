import { describe, expect, it } from "vitest";
import type { InboxProposal, InboxResult } from "@/types";
import { chatReport } from "./open";
import type { ChatBlock } from "./pick";

const TODAY = "2026-12-03";
const block = (sentOn: string, sender: string, text: string): ChatBlock => ({ index: 0, sentOn, time: "10:00", sender, text, count: 1 });
const base = { kind: null, confidence: null, runnerUp: null, fields: {}, amountCents: null, date: null, impact: null, trace: [], totalMs: 0, totalCredits: 0, changeId: null, english: null, source: "TEXT" as const };
const result = (sender: string, status: InboxResult["status"], proposal: Partial<InboxProposal> | null, questions: string[] = []): InboxResult => ({
  ...base,
  sender,
  original: "",
  from: { kind: "CUSTOMER", id: "c1", name: sender },
  status,
  questions,
  proposal: proposal ? { title: "", detail: "", amountCents: null, date: null, payeeId: null, dueId: null, orderId: null, kind: "NOTE", ...proposal } : null,
});
const ORDERS = [{ id: "o1650", number: 1650, totalCents: 48_000_00, receivedCents: 0 }];

describe("what an exported chat leaves open (B10)", () => {
  it("a later promise replaces an earlier one; still unpaid and not yet due, it's counted as promised", () => {
    const blocks = [block("2026-11-30", "Shubh Vivah Caterers", "48k kal pakka"), block("2026-12-02", "Shubh Vivah Caterers", "Tuesday ko pakka 48,000")];
    const results = [
      result("Shubh Vivah Caterers", "CHECKS_PASSED", { kind: "EXPECT_MONEY", orderId: "o1650", amountCents: 48_000_00, date: "2026-12-01" }),
      result("Shubh Vivah Caterers", "CHECKS_PASSED", { kind: "EXPECT_MONEY", orderId: "o1650", amountCents: 48_000_00, date: "2026-12-08" }),
    ];
    const r = chatReport(blocks, results, TODAY, ORDERS);
    expect(r.open).toEqual([
      { kind: "promise_due", who: "Shubh Vivah Caterers", title: "Shubh Vivah Caterers promised ₹48,000 by Tue 8 Dec", detail: "Order #1650 has ₹48,000 unpaid. Counted as promised, not paid. Promised 2 times in this chat; this is the latest.", sentOn: "2026-12-02" },
    ]);
  });

  it("a promise whose day has passed while the order is unpaid wasn't kept", () => {
    const r = chatReport([block("2026-11-30", "Shubh Vivah Caterers", "48k kal pakka")], [result("Shubh Vivah Caterers", "CHECKS_PASSED", { kind: "EXPECT_MONEY", orderId: "o1650", amountCents: 48_000_00, date: "2026-12-01" })], TODAY, ORDERS);
    expect(r.open[0]).toMatchObject({ kind: "promise_broken", title: "Shubh Vivah Caterers's promise wasn't kept", detail: "Promised ₹48,000 by Tue 1 Dec. That day has passed and order #1650 still has ₹48,000 unpaid." });
  });

  it("a promise for an order since paid in full is kept, not open", () => {
    const r = chatReport([block("2026-11-30", "Fatima Sheikh", "1760 kal")], [result("Fatima Sheikh", "CHECKS_PASSED", { kind: "EXPECT_MONEY", orderId: "o1648", amountCents: 1_760_00, date: "2026-12-01" })], TODAY, ORDERS);
    expect(r).toMatchObject({ open: [], kept: 1 });
  });

  it("lists unverified payments, adjustments, unrecorded orders and questions, most urgent first", () => {
    const blocks = [block("2026-12-01", "Doodhwala Dairy", "10 litre kharab"), block("2026-12-01", "Shubh Vivah Caterers", "UTR 612345678901"), block("2026-12-02", "Raju", "kab tak?"), block("2026-12-02", "Fatima Sheikh", "20 kg kaju katli Saturday")];
    const results = [
      result("Doodhwala Dairy", "CHECKS_PASSED", { kind: "ADD_CREDIT", amountCents: 4_000_00, creditReason: "10 litre doodh kharab tha" }),
      result("Shubh Vivah Caterers", "QUESTION", { kind: "NOTE", title: "Not in your UPI records", detail: "No payment with UTR 612345678901 has reached the shop's account." }),
      result("Raju", "QUESTION", null, ["How much is it?"]),
      result("Fatima Sheikh", "CHECKS_PASSED", { kind: "ADD_ORDER", title: "Add order: 20 kg kaju katli for Fatima Sheikh" }),
    ];
    const r = chatReport(blocks, results, TODAY, ORDERS);
    expect(r.open.map((o) => o.kind)).toEqual(["payment_unverified", "adjustment", "order_not_recorded", "question"]);
    expect(r.open[1]).toMatchObject({ title: "Doodhwala Dairy owes you ₹4,000", detail: 'Said on Tue 1 Dec ("10 litre doodh kharab tha"). Check it comes off their next bill.' });
  });

  it("counts messages that leave nothing open and messages the agent couldn't read", () => {
    const r = chatReport([block(TODAY, "A", "ok 500"), block(TODAY, "B", "x")], [result("A", "NO_ACTION", null), null], TODAY, ORDERS);
    expect(r).toEqual({ open: [], kept: 0, nothingOpen: 1, failed: 1 });
  });
});
