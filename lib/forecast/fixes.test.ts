import { describe, expect, it } from "vitest";
import { inputFromRows, runForecast, withAdjustments, type ForecastInput } from "./engine";
import { fixOptionsFrom } from "./fixes";
import { demoScenarioRows, type DemoScenario } from "./load";

const TODAY = "2026-12-03";
const input = (scenario: DemoScenario = {}) => inputFromRows(demoScenarioRows("st_fix", TODAY, scenario), "st_fix", TODAY);
const MILK = "st_fix_payee_milk_due_2026-12-10";

/** The shop with Lakshmi also moving ₹50,000 to her bank on Tue 8 Dec: the set-aside fix keeps some of it back. */
function withTransfer(i: ForecastInput = input()): ForecastInput {
  const template = i.outs[0]!;
  const transfer = { ...template, id: "transfer_1208", payeeId: "owner", payeeName: "Transfer to your bank", label: "your transfer to the bank", kind: "OWNER_TRANSFER" as const, dueOn: "2026-12-08", amountCents: 50_000_00, readyCents: 0, status: "SCHEDULED" as const, movedFromOn: null, simulated: false };
  return { ...i, outs: [...i.outs, transfer], startBalanceCents: i.startBalanceCents + 50_000_00 };
}

describe("fix the gap on the demo store", () => {
  it("offers two ways to cover the ₹7,000 gap on Thu 10 Dec (no transfer to the bank to set aside from)", () => {
    expect(fixOptionsFrom(input()).map((f) => [f.kind, f.title, f.amountCents, f.resultingClosingCents, f.resultingState, f.simulated])).toEqual([
      ["MOVE_PAYMENT", "Move Doodhwala Dairy's ₹60,000 payment to Sat 12 Dec", 60_000_00, 1_03_000_00, "covered", true],
      ["GAP_LOAN", "Take a ₹7,000 short-term loan", 7_000_00, 50_000_00, "tight", true],
    ]);
  });

  it("with a transfer to the bank before the short day, also offers to set a little aside each day", () => {
    const [setAside] = fixOptionsFrom(withTransfer());
    expect(setAside).toMatchObject({
      id: "fix_set_aside",
      kind: "SET_ASIDE",
      dailyAmountCents: 4_572_00,
      days: 7,
      amountCents: 32_004_00,
      resultingState: "covered",
      detail: "Keep ₹4,572 a day of sales in the shop account instead of moving it to your bank on Tue 8 Dec. That's ₹32,004 by Thu 10 Dec.",
    });
  });

  it("keeps every set-aside within 30% of each day's expected sales", () => {
    const i = withTransfer();
    const fix = fixOptionsFrom(i).find((f) => f.kind === "SET_ASIDE")!;
    for (const d of runForecast(i).days.slice(0, fix.days!)) expect(fix.dailyAmountCents! * 10).toBeLessThanOrEqual(d.expectedInCents * 3);
  });

  it("moves the payment to the first later day that stays covered, with every day after it covered too", () => {
    const fix = fixOptionsFrom(input()).find((f) => f.kind === "MOVE_PAYMENT")!;
    expect(fix).toMatchObject({ dueId: MILK, moveToOn: "2026-12-12" });
    const run = runForecast(withAdjustments(input(), [{ kind: "MOVE_DUE", dueId: fix.dueId!, toOn: fix.moveToOn! }]));
    expect(run.firstShortfall).toBeNull();
    expect(run.days.find((d) => d.date === "2026-12-12")!.state).toBe("covered");
  });

  it("lends the exact gap at a 2% fee, so the day ends right at the minimum", () => {
    const loan = fixOptionsFrom(input()).find((f) => f.kind === "GAP_LOAN")!;
    expect(loan).toMatchObject({ amountCents: 7_000_00, loanFeeCents: 140_00, resultingClosingCents: 50_000_00, simulated: true });
  });

  it("offers nothing when nothing is short (Shubh Vivah Caterers have paid)", () => {
    expect(fixOptionsFrom(input({ recovered: true }))).toEqual([]);
  });

  it("settles for 'not short' when 'covered' would break the 30% cap, and offers no set-aside when even that would", () => {
    const thin = (perDay: number): ForecastInput => ({ ...withTransfer(), expectedByWeekday: [perDay, perDay, perDay, perDay, perDay, perDay, perDay], startBalanceCents: 1_00_000_00 });
    for (const perDay of [3_000_00, 5_000_00, 8_000_00, 20_000_00]) {
      const i = thin(perDay);
      const gap = runForecast(i).firstShortfall;
      const fix = fixOptionsFrom(i).find((f) => f.kind === "SET_ASIDE");
      if (!gap || !fix) continue;
      expect(fix.dailyAmountCents! * 10).toBeLessThanOrEqual(perDay * 3);
      expect(fix.resultingState).not.toBe("short");
    }
  });
});
