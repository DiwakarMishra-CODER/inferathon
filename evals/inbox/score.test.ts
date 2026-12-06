import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeAnswer, describeExpected } from "./report";
import { scoreCase, summarize, testSetSchema, type Answer, type Expected } from "./score";

const bill: Expected = { kind: "supplier_bill", status: "CHECKS_PASSED", change: "UPDATE_PAYMENT", amount: 62000, date: "2026-12-10" };
const right: Answer = { kind: "supplier_bill", status: "CHECKS_PASSED", change: "UPDATE_PAYMENT", amountCents: 6_200_000, date: "2026-12-10" };

describe("scoring one answer", () => {
  it("counts an answer right only when every scored part is right", () => {
    expect(scoreCase(bill, right)).toMatchObject({ kind: true, outcome: true, amount: true, date: true, allRight: true, confidentWrong: false, askedNeedlessly: false });
  });

  it("a wrong amount it went ahead with is the mistake that matters", () => {
    const s = scoreCase(bill, { ...right, amountCents: 6_000_000 });
    expect(s).toMatchObject({ amount: false, allRight: false, confidentWrong: true, misses: ["amount"] });
  });

  it("asking when the message had everything costs a tap, not money", () => {
    const s = scoreCase(bill, { ...right, status: "QUESTION" });
    expect(s).toMatchObject({ outcome: false, allRight: false, confidentWrong: false, askedNeedlessly: true, misses: ["asked"] });
  });

  it("treating a fake payment as received is going ahead wrongly", () => {
    const fake: Expected = { kind: "payment_made", status: "QUESTION", amount: 48000 };
    const s = scoreCase(fake, { kind: "payment_made", status: "MATCHES_EXISTING", change: "NOTE", amountCents: 4_800_000, date: null });
    expect(s).toMatchObject({ outcome: false, allRight: false, confidentWrong: true });
  });

  it("leaves out what the answer sheet leaves out, and accepts any listed status", () => {
    const scam: Expected = { status: ["NO_ACTION", "QUESTION"] };
    expect(scoreCase(scam, { ...right, status: "QUESTION" })).toMatchObject({ kind: null, amount: null, date: null, allRight: true, askedNeedlessly: false });
  });

  it("null in the answer sheet means there shouldn't be one", () => {
    const order: Expected = { kind: "customer_order", status: "CHECKS_PASSED", amount: null, date: "2026-12-15" };
    const s = scoreCase(order, { kind: "customer_order", status: "CHECKS_PASSED", change: "NOTE", amountCents: 2_000, date: "2026-12-15" });
    expect(s).toMatchObject({ amount: false, misses: ["amount"] });
  });

  it("accepts any of several right answers, scoring the closest", () => {
    const partial: Expected[] = [
      { kind: "payment_promise", status: "QUESTION" },
      { kind: "payment_promise", status: "CHECKS_PASSED", change: "EXPECT_MONEY", amount: 20000, date: "2026-12-07" },
    ];
    const counted: Answer = { kind: "payment_promise", status: "CHECKS_PASSED", change: "EXPECT_MONEY", amountCents: 2_000_000, date: "2026-12-07" };
    expect(scoreCase(partial, counted).allRight).toBe(true);
    expect(scoreCase(partial, { ...counted, amountCents: 4_800_000 })).toMatchObject({ allRight: false, confidentWrong: true, misses: ["amount"] });
  });

  it("proposing what the month already has is not right, but does no harm", () => {
    const same: Expected = { kind: "supplier_bill", status: "MATCHES_EXISTING", amount: 42000, date: "2026-12-18" };
    const s = scoreCase(same, { kind: "supplier_bill", status: "CHECKS_PASSED", change: "UPDATE_PAYMENT", amountCents: 4_200_000, date: "2026-12-18" });
    expect(s).toMatchObject({ allRight: false, confidentWrong: false, misses: ["status"] });
  });

  it("a reader that failed gets nothing right, without counting as confident", () => {
    expect(scoreCase(bill, null)).toMatchObject({ allRight: false, confidentWrong: false, misses: ["no answer"] });
  });

  it("adds up a run", () => {
    const s = summarize([scoreCase(bill, right), scoreCase(bill, { ...right, date: "2026-12-20" }), scoreCase(bill, null)]);
    expect(s).toMatchObject({ cases: 3, allRight: 1, date: { right: 1, of: 3 }, confidentWrong: 1, noAnswer: 1 });
  });

  it("describes answers in the report's words", () => {
    expect(describeExpected(bill)).toBe("Checks passed: update a payment, ₹62,000, Thu 10 Dec");
    expect(describeAnswer({ ...right, amountCents: 6_000_000 }, scoreCase(bill, { ...right, amountCents: 6_000_000 }))).toBe("**wrong** (amount): Checks passed: update a payment, ₹60,000, Thu 10 Dec");
  });
});

describe("the practice set", () => {
  const root = path.resolve(__dirname, "../..");
  const set = testSetSchema.parse(JSON.parse(readFileSync(path.join(__dirname, "practice.json"), "utf8")));

  it("has 41 messages, each with a file that exists", () => {
    expect(set.cases).toHaveLength(41);
    for (const c of set.cases) for (const file of [c.image, c.audio]) if (file) expect(existsSync(path.join(root, file)), file).toBe(true);
  });

  it("is written for the demo shop's today", () => {
    expect(set.today).toBe("2026-12-03");
  });
});
