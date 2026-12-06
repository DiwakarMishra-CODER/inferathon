import { describe, expect, it } from "vitest";
import { creditOnBill } from "./credits";

/** The dairy promised ₹4,000 off for spoilt milk; its bill is usually ₹60,000. */
describe("does the bill show the money off the supplier promised?", () => {
  it("is shown when a line takes the promised amount off", () => {
    expect(creditOnBill("Doodh: 60,000\nLess: 10 L kharab doodh 4,000\nTotal: 56,000", 4_000_00, 56_000_00, 60_000_00)).toEqual({ kind: "shown", line: "Less: 10 L kharab doodh 4,000" });
    expect(creditOnBill("Adjustment -₹4,000", 4_000_00, null, null).kind).toBe("shown");
    expect(creditOnBill("पिछला खराब दूध कटौती ₹4,000", 4_000_00, null, null).kind).toBe("shown");
  });

  it("only asks when the total is lower but no line says why: fewer goods would do that too", () => {
    expect(creditOnBill("Doodh ka bill 56,000", 4_000_00, 56_000_00, 60_000_00)).toEqual({ kind: "lower", byCents: 4_000_00 });
  });

  it("is missing when the bill is the full amount, or a money-off line is for another amount", () => {
    expect(creditOnBill("Doodh ka bill 62,000", 4_000_00, 62_000_00, 60_000_00)).toEqual({ kind: "missing" });
    expect(creditOnBill("Less: discount 500\nTotal 61,500", 4_000_00, 61_500_00, 60_000_00).kind).toBe("missing");
  });
});
