import { describe, expect, it } from "vitest";
import { checkKeep, isKeepable, type StoredChange } from "./changes";
import { demoInboxContext } from "./context";

/** Keep re-checks a proposal against the shop's records now, on the demo shop (today Thu 3 Dec 2026). */
const ctx = demoInboxContext();
const milk = ctx.dues.find((d) => d.payeeName === "Doodhwala Dairy" && d.dueOn === "2026-12-10")!;
const shubh = ctx.openOrders.find((o) => o.customerName === "Shubh Vivah Caterers")!;

const change = (over: Partial<StoredChange>): StoredChange => ({
  kind: "UPDATE_PAYMENT",
  amountCents: 62_000_00,
  date: "2026-12-10",
  fromDate: "2026-12-10",
  fromAmountCents: 60_000_00,
  dueId: milk.id,
  payeeId: milk.payeeId,
  orderId: null,
  label: "Doodhwala Dairy",
  ...over,
});

describe("keeping what the inbox proposed", () => {
  it("keeps the dairy's new bill while the planned payment is still ₹60,000 on Thu 10 Dec", () => {
    expect(checkKeep(change({}), ctx)).toEqual({ ok: true, summary: "Doodhwala Dairy on Thu 10 Dec is now ₹62,000." });
  });

  it("refuses when the payment changed after the message was read, or isn't coming up any more", () => {
    expect(checkKeep(change({ fromAmountCents: 58_000_00 }), ctx)).toEqual({
      ok: false,
      reason: "That payment changed after the message was read (it's ₹60,000 now), so nothing was changed. Forward it again.",
    });
    expect(checkKeep(change({ dueId: "gone" }), ctx).ok).toBe(false);
  });

  it("keeps Shubh Vivah's promise while the order is unpaid, and refuses for an order that isn't open", () => {
    const promise = change({ kind: "EXPECT_MONEY", amountCents: 48_000_00, date: "2026-12-04", dueId: null, payeeId: null, orderId: shubh.id, fromAmountCents: null, fromDate: null });
    expect(checkKeep(promise, ctx)).toEqual({ ok: true, summary: "₹48,000 from Shubh Vivah Caterers is counted on Fri 4 Dec, as promised." });
    expect(checkKeep({ ...promise, orderId: "paid_or_gone" }, ctx)).toEqual({ ok: false, reason: "That order is already paid, or isn't there any more, so nothing was changed." });
  });

  it("offers a short-payment choice only while the same partial balance is still open", () => {
    const partialCtx = {
      ...ctx,
      openOrders: ctx.openOrders.map((o) => o.id === shubh.id ? { ...o, status: "PARTIALLY_PAID" as const, receivedCents: 27_000_00 } : o),
    };
    const short = change({ kind: "SHORT_PAYMENT", amountCents: 27_000_00, fromAmountCents: 48_000_00, orderId: shubh.id, date: null, dueId: null, payeeId: null });
    expect(checkKeep(short, partialCtx)).toEqual({ ok: true, summary: "₹21,000 remains owed by Shubh Vivah Caterers." });
    expect(checkKeep({ ...short, amountCents: 28_000_00 }, partialCtx)).toMatchObject({ ok: false });
    expect(checkKeep({ ...short, orderId: "gone" }, partialCtx)).toMatchObject({ ok: false });
  });

  it("refuses a day that has passed", () => {
    expect(checkKeep(change({ date: "2026-12-01" }), ctx)).toEqual({ ok: false, reason: "Tue 1 Dec has passed, so nothing was changed." });
  });

  it("keeps a want-to-do, and a new payment only to a supplier the shop has", () => {
    expect(checkKeep(change({ kind: "ADD_GOAL", amountCents: 9_000_00, date: "2026-12-11", label: "New kadhai" }), ctx)).toEqual({ ok: true, summary: "New kadhai is on your Want to do list, ₹9,000." });
    expect(checkKeep(change({ kind: "ADD_PAYMENT", payeeId: "nobody" }), ctx).ok).toBe(false);
  });

  it("only saves proposals that change the month: not notes", () => {
    const base = { title: "x", detail: "x", amountCents: null, date: null, payeeId: null, dueId: null, orderId: null };
    expect(isKeepable({ ...base, kind: "UPDATE_PAYMENT" })).toBe(true);
    expect(isKeepable({ ...base, kind: "SHORT_PAYMENT" })).toBe(true);
    expect(isKeepable({ ...base, kind: "NOTE" })).toBe(false);
    expect(isKeepable(null)).toBe(false);
  });
});
