import { describe, expect, it } from "vitest";
import { checkKeep, isKeepable, pickSupplierAskToAccept, type StoredChange } from "./changes";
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

  it("keeps a promise revision only while the targeted promise is unchanged (version, amount, day)", () => {
    const existing = { id: "prm_1", obligationId: shubh.id, obligationType: "ORDER", amountCents: 48_000_00, promisedAmountCents: 48_000_00, date: "2026-12-04" as const, version: 2, status: "OPEN" };
    const revisionCtx = { ...ctx, openPromises: [existing] };
    const revision = change({
      kind: "EXPECT_MONEY",
      amountCents: 48_000_00,
      date: "2026-12-07",
      dueId: null,
      payeeId: null,
      orderId: shubh.id,
      fromAmountCents: 48_000_00,
      fromDate: "2026-12-04",
      details: { promiseId: "prm_1", promiseVersion: 2 },
    });
    expect(checkKeep(revision, revisionCtx)).toEqual({ ok: true, summary: "₹48,000 from Shubh Vivah Caterers is counted on Mon 7 Dec, as promised." });

    // Stale version: refused in the changed-after-read wording.
    expect(checkKeep({ ...revision, details: { promiseId: "prm_1", promiseVersion: 1 } }, revisionCtx)).toEqual({
      ok: false,
      reason: "That promise changed after the message was read (it's ₹48,000 now), so nothing was changed. Forward it again.",
    });
    // The promise moved on (amount still to come is now ₹40,000): refused with its current amount.
    const movedCtx = { ...ctx, openPromises: [{ ...existing, amountCents: 40_000_00 }] };
    expect(checkKeep(revision, movedCtx)).toMatchObject({
      ok: false,
      reason: "That promise changed after the message was read (it's ₹40,000 now), so nothing was changed. Forward it again.",
    });
    // The promise is gone or settled: refused as no longer open.
    expect(checkKeep(revision, { ...ctx, openPromises: [] }).ok).toBe(false);
    expect(checkKeep(revision, { ...ctx, openPromises: [{ ...existing, status: "FULFILLED" }] }).ok).toBe(false);
    // No target in details: a new instalment promise, kept while the order is open even though a
    // promise already exists for it.
    const instalment = change({ kind: "EXPECT_MONEY", amountCents: 20_000_00, date: "2026-12-07", dueId: null, payeeId: null, orderId: shubh.id, fromAmountCents: null, fromDate: null });
    expect(checkKeep(instalment, revisionCtx).ok).toBe(true);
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

describe("keeping a WhatsApp order (B1)", () => {
  const neha = ctx.contacts.find((c) => c.name === "Neha Agarwal")!;
  const kaju = ctx.products.find((p) => p.sku === "CS-KAJU")!;
  const order = (over: { unitPriceCents?: number; customerId?: string | null; amountCents?: number } = {}): StoredChange => {
    const unit = over.unitPriceCents ?? kaju.priceCents;
    return change({
      kind: "ADD_ORDER",
      amountCents: over.amountCents ?? 4 * unit,
      date: "2026-12-05",
      dueId: null,
      payeeId: null,
      fromAmountCents: null,
      fromDate: null,
      label: "Neha Agarwal",
      details: {
        customerId: over.customerId === undefined ? neha.id : over.customerId,
        customerName: "Neha Agarwal",
        remindersAllowed: true,
        lines: [{ productId: kaju.id, productName: kaju.name, quantity: 4, unitPriceCents: unit, lineCents: 4 * unit, words: "2 kg kaju katli" }],
      },
    });
  };

  it("keeps an order priced at today's prices, for a customer on record or someone new", () => {
    expect(checkKeep(order(), ctx)).toEqual({ ok: true, summary: "Neha Agarwal owes ₹2,600, due Sat 5 Dec." });
    expect(checkKeep(order({ customerId: null }), ctx).ok).toBe(true);
  });

  it("refuses an old price, a total that doesn't add up, a customer who isn't there, or a broken order", () => {
    expect(checkKeep(order({ unitPriceCents: 600_00 }), ctx)).toEqual({
      ok: false,
      reason: "Kaju katli, 500 g costs ₹650 now, not ₹600, so nothing was changed. Forward the order again.",
    });
    expect(checkKeep(order({ amountCents: 1_00 }), ctx).ok).toBe(false);
    expect(checkKeep(order({ customerId: "someone_else" }), ctx).ok).toBe(false);
    expect(checkKeep({ ...order(), details: { lines: [] } }, ctx)).toEqual({ ok: false, reason: "The order isn't complete, so nothing was changed. Forward it again." });
  });
});

describe("accepting a supplier ask from a kept moved payment", () => {
  const waiting = [
    { id: "ra_due_a", dueId: "due_a" },
    { id: "ra_due_b", dueId: "due_b" },
  ];

  it("accepts only the ask for the bill that moved, not the latest ask for the supplier", () => {
    expect(pickSupplierAskToAccept(waiting, "due_b")?.id).toBe("ra_due_b");
  });

  it("accepts none when several asks wait and the moved bill matches none of them", () => {
    expect(pickSupplierAskToAccept(waiting, "due_gone")).toBeNull();
    expect(pickSupplierAskToAccept(waiting, null)).toBeNull();
  });

  it("falls back to the only waiting ask, and accepts none when two asks wait on the same bill", () => {
    expect(pickSupplierAskToAccept([waiting[0]!], null)?.id).toBe("ra_due_a");
    expect(pickSupplierAskToAccept([{ id: "ra_1", dueId: "due_a" }, { id: "ra_2", dueId: "due_a" }], "due_a")).toBeNull();
  });
});

describe("keeping a supplier's money off the next bill (B6)", () => {
  const credit = change({ kind: "ADD_CREDIT", amountCents: 4_000_00, date: "2026-12-10", fromDate: null, fromAmountCents: null, details: { reason: "10 litre doodh kharab nikla tha" } });

  it("keeps it for a supplier on record, and refuses without a reason or for a supplier who isn't there", () => {
    expect(checkKeep(credit, ctx)).toEqual({ ok: true, summary: "Doodhwala Dairy owes you ₹4,000 off the next bill. tmrw checks the bill when it comes." });
    expect(checkKeep({ ...credit, details: {} }, ctx).ok).toBe(false);
    expect(checkKeep({ ...credit, payeeId: "gone" }, ctx).ok).toBe(false);
  });
});
