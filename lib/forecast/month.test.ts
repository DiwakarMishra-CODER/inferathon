import { describe, expect, it } from "vitest";
import { previewDemoMonth } from "./index";
import { ordinal } from "./month";

/** The month page for Chashni Sweets on Thu 3 Dec 2026, from the real forecast. */
describe("the month page", () => {
  const month = previewDemoMonth();

  it("opens with one verdict and the month's focus", () => {
    expect(month.monthName).toBe("December");
    expect(month.verdict).toBe("The month adds up. The 10th doesn't.");
    expect(month.focusLine).toBe("Second bhatti before the wedding rush peaks");
    expect(month.days).toHaveLength(31);
  });

  it("lists every must-pay in December: ₹4,12,999, with auto-debits marked and found payments flagged", () => {
    expect(month.totals.mustPayCents).toBe(4_12_999_00);
    expect(month.mustPay.map((p) => [p.date.slice(8), p.name, p.amountCents / 100, p.autoDebit, p.paid, p.found])).toEqual([
      ["05", "Electricity", 9000, true, false, false],
      ["05", "Jwala Gas Agency", 9000, false, false, false],
      ["07", "Staff pay", 90000, false, false, false],
      ["10", "Doodhwala Dairy", 60000, false, false, true],
      ["10", "Shop rent", 35000, false, false, false],
      ["12", "Jwala Gas Agency", 9000, false, false, false],
      ["13", "UPI soundbox", 499, true, false, true],
      ["15", "Bhatti loan EMI", 6500, true, false, false],
      ["18", "Ghee Shakkar Traders", 42000, false, false, false],
      ["19", "Jwala Gas Agency", 9000, false, false, false],
      ["20", "Doodhwala Dairy", 60000, false, false, true],
      ["20", "GST payment", 14000, false, false, false],
      ["26", "Jwala Gas Agency", 9000, false, false, false],
      ["30", "Doodhwala Dairy", 60000, false, false, true],
    ]);
  });

  it("adds up what comes in: about ₹7.57 lakh with what customers owe, leaving about ₹3.44 lakh for plans", () => {
    const owed = month.comingIn.owed;
    expect(owed[0]).toMatchObject({ customerName: "Shubh Vivah Caterers", amountCents: 48_000_00, dueOn: "2026-12-01", canRemind: true });
    expect(owed.filter((o) => o.dueOn === "2026-12-31")).toHaveLength(12);
    expect(Math.round(month.totals.comingInCents / 1_000_00)).toBe(757);
    expect(Math.round(month.totals.leftForPlansCents / 1_000_00)).toBe(344);
    expect(month.totals.leftForPlansCents).toBe(month.totals.comingInCents - month.totals.mustPayCents);
  });

  it("marks the short day, and fits want-to-dos only where every must-pay stays covered", () => {
    expect(month.firstShort).toEqual({ date: "2026-12-10", amountCents: 7_000_00, reason: "the milk bill and rent land the same day" });
    const thu10 = month.days[9]!;
    expect(thu10).toMatchObject({ date: "2026-12-10", state: "short", shortByCents: 7_000_00, closingCents: 43_000_00 });
    expect(thu10.chips.filter((c) => c.kind === "out").map((c) => c.label)).toEqual(["Doodhwala Dairy", "Shop rent"]);
    expect(month.wantToDo.map((w) => [w.title, w.fits, w.note])).toEqual([
      ["Second bhatti for wedding orders", false, "Not yet: buying it on Sat 19 Dec would leave Thu 10 Dec ₹7,000 short."],
      ["Stall at the Jaipur winter food fair", true, "Fits on Sun 3 Jan. Every must-pay stays covered."],
      ["Makar Sankranti til-ladoo gift boxes", false, "Pick a date in the next month and tmrw will check it fits."],
    ]);
    expect(month.days[18]!.chips).toContainEqual({ kind: "goal", label: "Second bhatti for wedding orders", amountCents: 1_20_000_00, fits: false });
  });

  it("gives the Today panel: ₹0 safe to spend, ₹88,000 of ₹95,000 ready on the 10th, Shubh Vivah owes ₹48,000, bhatti ₹32,000 of ₹1.2 lakh", () => {
    expect(month.todayPanel).toMatchObject({
      safeToSpendCents: 0,
      safeNote: "The 10th is ₹7,000 short.",
      biggestDay: { date: "2026-12-10", dueCents: 95_000_00, readyCents: 88_000_00, names: ["Shop rent", "Doodhwala Dairy"] },
      goal: { title: "Second bhatti for wedding orders", savedCents: 32_000_00, amountCents: 1_20_000_00, note: "Not on track for the 19th yet" },
    });
    expect(month.todayPanel.owed[0]).toMatchObject({ customerName: "Shubh Vivah Caterers", amountCents: 48_000_00 });
  });

  it("after Shubh Vivah pays: every day covered, ₹41,000 safe to spend, and the bhatti on track for the 19th", () => {
    const paid = previewDemoMonth({ recovered: true });
    expect(paid.verdict).toBe("The month adds up, and every day is covered.");
    expect(paid.todayPanel).toMatchObject({ safeToSpendCents: 41_000_00, goal: { note: "On track for the 19th" } });
    expect(paid.todayPanel.owed.some((o) => o.customerName === "Shubh Vivah Caterers")).toBe(false);
    expect(paid.todayPanel.biggestDay).toMatchObject({ dueCents: 95_000_00, readyCents: 95_000_00 });
    expect(paid.wantToDo[0]).toMatchObject({ title: "Second bhatti for wedding orders", fits: true });
  });

  it("writes ordinals the way people say them", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 28].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "28th"]);
  });
});
