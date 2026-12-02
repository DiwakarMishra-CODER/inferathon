import { describe, expect, it } from "vitest";
import { buildDemoSeed } from "@/lib/demo";
import { buildHeadline } from "./headline";
import { affordability, forecastFrom, inputFromRows, recurringPayeesFromRows, runForecast } from "./engine";
import { fixOptionsFrom } from "./fixes";
import { demoScenarioRows, type DemoScenario } from "./load";

/**
 * The demo story's numbers, from the real forecast on the real seed: Chashni Sweets, a mithai shop in Jaipur.
 * Today is Thu 3 Dec 2026. If the seed changes, these tell you exactly which number moved.
 */
const TODAY = "2026-12-03";
const STORE = "st_story";
const input = (scenario: DemoScenario = {}) => inputFromRows(demoScenarioRows(STORE, TODAY, scenario), STORE, TODAY);
const run = (scenario: DemoScenario = {}) => runForecast(input(scenario));
const forecast = (scenario: DemoScenario = {}) => forecastFrom(input(scenario));
const closings = (scenario: DemoScenario = {}) => run(scenario).days.map((d) => d.closingCents);
const PAID = { recovered: true } as const;

describe("Spot: regular payments found in the shop's history", () => {
  const payees = recurringPayeesFromRows(demoScenarioRows(STORE, TODAY), STORE, TODAY);
  const find = (name: string) => payees.find((p) => p.name === name)!;

  it("finds Doodhwala Dairy at about ₹60,000 every 10 days, next on Thu 10 Dec, waiting for Lakshmi to confirm", () => {
    expect(find("Doodhwala Dairy")).toMatchObject({
      status: "DETECTED",
      typicalAmountCents: 60_000_00,
      cadence: { every: "DAYS", days: 10 },
      nextDueOn: "2026-12-10",
      summary: "We think Doodhwala Dairy is paid about ₹60,000 every 10 days, next on Thu 10 Dec.",
    });
  });

  it("finds the ₹499 UPI soundbox rental nobody wrote down", () => {
    expect(find("UPI soundbox")).toMatchObject({ status: "DETECTED", typicalAmountCents: 499_00, cadence: { every: "MONTH", dayOfMonth: 13 }, nextDueOn: "2026-12-13" });
  });

  it("knows the confirmed bills, with rent on Thu 10 Dec and staff pay on Mon 7 Dec", () => {
    expect(find("Shop rent")).toMatchObject({ status: "CONFIRMED", typicalAmountCents: 35_000_00, cadence: { every: "MONTH", dayOfMonth: 10 }, nextDueOn: "2026-12-10" });
    expect(find("Staff pay")).toMatchObject({ typicalAmountCents: 90_000_00, nextDueOn: "2026-12-07" });
    expect(payees.filter((p) => p.status === "CONFIRMED").map((p) => p.name)).toEqual([
      "Electricity", "Jwala Gas Agency", "Staff pay", "Shop rent", "Bhatti loan EMI", "Ghee Shakkar Traders", "GST payment",
    ]);
  });

  it("adds up to ₹4,12,999 of must-pays in December (nothing was due on the 1st or 2nd)", () => {
    const december = run().days.filter((d) => d.date.startsWith("2026-12")).flatMap((d) => d.dues);
    expect(december.reduce((sum, d) => sum + d.amountCents, 0)).toBe(4_12_999_00);
  });
});

describe("story step 1: the 30-day forecast on Thu 3 Dec", () => {
  it("averages 8 weeks of sales by weekday (about ₹19,500 on weekdays, ₹31,000 at weekends), with high confidence", () => {
    const i = input();
    expect(i.startBalanceCents).toBe(67_968_47);
    expect(i.expectedByWeekday).toEqual([30_002_88, 19_804_38, 19_280_13, 19_178_88, 19_467_25, 18_880_38, 31_950_38]);
    expect(i.confidence).toBe("high");
    expect(i.confidenceReason).toBe("Based on 8 weeks of sales. A usual week lands within about 1% of the average.");
  });

  it("closes each of the 30 days at these balances", () => {
    expect(closings()).toEqual([
      87_435_72, 1_06_316_10, 1_20_266_48, 1_50_269_36, 80_073_74, 99_353_87, 1_18_532_75, 43_000_00, 61_880_38, 84_830_76,
      1_14_334_64, 1_34_139_02, 1_46_919_15, 1_66_098_03, 1_85_565_28, 1_62_445_66, 1_85_396_04, 1_41_398_92, 1_61_203_30, 1_80_483_43,
      1_99_662_31, 2_19_129_56, 2_38_009_94, 2_60_960_32, 2_90_963_20, 3_10_767_58, 3_30_047_71, 2_89_226_59, 3_08_693_84, 3_27_574_22,
    ]);
  });

  it("is exactly ₹7,000 short on Thu 10 Dec: rent and the milk bill land together, ₹88,000 of ₹95,000 ready", () => {
    const r = run();
    expect(r.firstShortfall).toEqual({
      date: "2026-12-10",
      amountCents: 7_000_00,
      dueIds: [`${STORE}_due_rent_2026-12-10`, `${STORE}_payee_milk_due_2026-12-10`],
      reason: "the milk bill and rent land the same day",
    });
    expect(r.days.filter((d) => d.state !== "covered").map((d) => [d.date, d.state])).toEqual([["2026-12-10", "short"], ["2026-12-11", "tight"]]);
    const thu = r.days[7]!;
    expect(thu.dues.map((d) => [d.payeeName, d.amountCents, d.readyCents])).toEqual([
      ["Shop rent", 35_000_00, 35_000_00],
      ["Doodhwala Dairy", 60_000_00, 53_000_00],
    ]);
  });

  it("stays covered on Mon 7 Dec, when staff pay goes out", () => {
    expect(run().days[4]).toMatchObject({ date: "2026-12-07", state: "covered", closingCents: 80_073_74 });
  });

  it("reads the story's opening sentence", () => {
    expect(buildHeadline(forecast()).text).toBe("Clear until Wednesday. On Thu 10 Dec you'll be ₹7,000 short: the milk bill and rent land the same day.");
  });

  it("leaves the two risky pending orders out of money in, and shows them as held for a risk check", () => {
    const seed = buildDemoSeed(STORE, TODAY, "run_x");
    expect(seed.orders.filter((o) => o.status === "PENDING").map((o) => o.totalCents)).toEqual([24_000_00, 9_750_00]);
    // UPI to a shop has no fee, so the held amount is the full order total.
    expect(run().days[0]).toMatchObject({ expectedInCents: 19_467_25, heldInCents: 33_750_00 });
  });

  it("offers to move the milk bill or take a simulated ₹7,000 loan", () => {
    expect(fixOptionsFrom(input()).map((f) => [f.kind, f.title, f.resultingState, f.simulated])).toEqual([
      ["MOVE_PAYMENT", "Move Doodhwala Dairy's ₹60,000 payment to Sat 12 Dec", "covered", true],
      ["GAP_LOAN", "Take a ₹7,000 short-term loan", "tight", true],
    ]);
    expect(fixOptionsFrom(input())[1]!.detail).toBe("Paid in today, ₹7,140.00 back on Sat 12 Dec. Simulated: no real loan is made.");
  });
});

describe("story step 3: Shubh Vivah Caterers pay their ₹48,000 wedding order", () => {
  it("covers Thu 10 Dec, and every other day", () => {
    const r = run(PAID);
    expect(r.firstShortfall).toBeNull();
    expect(r.days.every((d) => d.state === "covered")).toBe(true);
    expect(r.days[7]!.closingCents).toBe(91_000_00);
    expect(buildHeadline(forecast(PAID)).text).toBe("Clear for the next 30 days. Thu 10 Dec is covered too, when rent and the milk bill go out.");
  });
});

describe("can I afford a ₹20,000 order on Monday?", () => {
  it("yes, once Shubh Vivah has paid", () => {
    expect(affordability(input(PAID), 20_000_00, "2026-12-07")).toMatchObject({ affordable: true, balanceAfterOnDateCents: 1_08_073_74, shortfallBefore: null, shortfallAfter: null });
  });

  it("not before: the same order makes Thu 10 Dec ₹27,000 short", () => {
    const check = affordability(input(), 20_000_00, "2026-12-07");
    expect(check).toMatchObject({ affordable: false, balanceAfterOnDateCents: 60_073_74, shortfallBefore: { amountCents: 7_000_00 }, shortfallAfter: { amountCents: 27_000_00 } });
  });
});
