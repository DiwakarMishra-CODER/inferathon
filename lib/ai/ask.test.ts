import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { previewDemoStore, type Adjustment, type DemoScenario, type IncomingPromise } from "@/lib/forecast";
import { formatRupees } from "@/lib/shared/money";
import { amountFrom, answerWith, dateFrom, offScript, plainAnswer, type AskData } from "./ask";

/** Ask chat against Chashni Sweets' real forecast (today is Thu 3 Dec 2026). FIXED is the story after Shubh Vivah Caterers pay. */
const START: DemoScenario = {};
const FIXED: DemoScenario = { recovered: true };

function data(
  scenario: DemoScenario,
  options: {
    incomingPromises?: IncomingPromise[];
    previewAdjustments?: AskData["previewAdjustments"];
  } = {},
): AskData {
  const s = previewDemoStore(scenario);
  return {
    today: s.today,
    forecast: async () => s.forecast,
    dues: async () => s.dues,
    canAfford: async (a, d) => s.canAfford(a, d),
    recentPayments: async () => s.recentPayments,
    incomingPromises: async () => options.incomingPromises ?? [],
    previewAdjustments: options.previewAdjustments ?? (async () => ({ before: s.forecast, after: s.forecast })),
  };
}

const SHUBH_PROMISE: IncomingPromise = {
  id: "promise_shubh",
  promiseId: "promise_shubh",
  orderId: "order_shubh",
  counterpartyName: "Shubh Vivah Caterers",
  amountCents: 48_000_00,
  date: "2026-12-10",
};

function movedPromiseData() {
  let receivedAdjustments: readonly Adjustment[] = [];
  const d = data(START, {
    incomingPromises: [SHUBH_PROMISE],
    previewAdjustments: async (adjustments) => {
      receivedAdjustments = adjustments;
      const forecast = previewDemoStore(START).forecast;
      return { before: forecast, after: { ...forecast, firstShortfall: null } };
    },
  });
  return { data: d, adjustments: () => receivedAdjustments };
}

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
type Content = { type: "text"; text: string } | { type: "tool-call"; toolCallId: string; toolName: string; input: string };
const step = (content: Content[]) => ({ content, finishReason: { unified: content.some((c) => c.type === "tool-call") ? ("tool-calls" as const) : ("stop" as const), raw: undefined }, usage, warnings: [] });
const call = (toolName: string, input: object): Content => ({ type: "tool-call", toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) });
const say = (text: string): Content => ({ type: "text", text });
const model = (...steps: Content[][]) => new MockLanguageModelV4({ doGenerate: steps.map(step) });

describe("sample questions, answered from the forecast's numbers (no AI)", () => {
  it("'Can I afford a ₹20,000 order on Monday?' No: Mon 7 Dec ends at ₹60,074, Thu 10 Dec would be ₹27,000 short", async () => {
    const d = data(START);
    expect((await d.canAfford(20_000_00, "2026-12-07")).balanceAfterOnDateCents).toBe(60_073_74);
    const a = await answerWith("Can I afford a ₹20,000 order on Monday?", d, null);
    expect(a).toMatchObject({ source: "fallback", toolsUsed: ["canAfford"], answer: "No. Mon 7 Dec itself ends at ₹60,074, but the order would leave Thu 10 Dec ₹27,000 short." });
    expect(a.facts).toEqual([
      { label: "Mon 7 Dec, after a ₹20,000 order", cents: 60_073_74, date: "2026-12-07" },
      { label: "Short on Thu 10 Dec with the order", cents: 27_000_00, date: "2026-12-10" },
      { label: "Short on Thu 10 Dec without it", cents: 7_000_00, date: "2026-12-10" },
    ]);
  });

  it("the same question once Shubh Vivah has paid: yes", async () => {
    const a = await answerWith("Can I afford a ₹20,000 order on Monday?", data(FIXED), null);
    expect(a.answer).toBe("Yes. After the order, Mon 7 Dec ends at ₹1,08,074, and no later day drops below your minimum.");
  });

  it("understands Hinglish: 'Kya main somvar ko 20k ka order le sakti hoon?'", async () => {
    const a = await answerWith("Kya main somvar ko 20k ka order le sakti hoon?", data(FIXED), null);
    expect(a).toMatchObject({ toolsUsed: ["canAfford"], answer: "Yes. After the order, Mon 7 Dec ends at ₹1,08,074, and no later day drops below your minimum." });
  });

  it("'When is my next short day?' Thu 10 Dec, ₹7,000 short", async () => {
    const a = await answerWith("When is my next short day?", data(START), null);
    expect(a.answer).toBe("Thu 10 Dec: you'll be ₹7,000 short, because the milk bill and rent land the same day.");
    expect(a.facts).toEqual([{ label: "Short on Thu 10 Dec", cents: 7_000_00, date: "2026-12-10" }]);
  });

  it("'What do I have to pay this week?' everything due by Thu 10 Dec, with what's ready", async () => {
    const a = await answerWith("What do I have to pay this week?", data(START), null);
    expect(a.answer).toBe(
      "In the next week: Electricity ₹9,000 on Sat 5 Dec; Jwala Gas Agency ₹9,000 on Sat 5 Dec; Staff pay ₹90,000 on Mon 7 Dec; Shop rent ₹35,000 on Thu 10 Dec; Doodhwala Dairy ₹60,000 on Thu 10 Dec (₹53,000 ready).",
    );
  });

  it("'How much do I usually pay Doodhwala Dairy?' its last three payments and the next", async () => {
    const a = await answerWith("How much do I usually pay Doodhwala Dairy?", data(START), null);
    expect(a.answer).toBe(
      "Your last 3 payments to Doodhwala Dairy: ₹60,000 on Mon 30 Nov, ₹59,700 on Fri 20 Nov, ₹60,000 on Tue 10 Nov. The next one is ₹60,000 on Thu 10 Dec.",
    );
  });

  it("'How much did I sell in the last 7 days?' counter sales and UPI orders together", async () => {
    const d = data(START);
    const week = (await d.recentPayments()).filter((p) => p.name === "Sales" && p.date >= "2026-11-26").reduce((s, p) => s + p.amountCents, 0);
    const a = await answerWith("How much did I sell in the last 7 days?", d, null);
    expect(a.answer).toBe(`In the last 7 days, ${formatRupees(week)} of sales came in.`);
  });

  it("says so when it can't answer, and when a date is too far out", async () => {
    expect((await answerWith("What's the weather like?", data(START), null)).answer).toContain("I can't answer that from your numbers");
    expect((await plainAnswer("Can I afford ₹5,000 on 30 Jan?", data(START))).answer).toContain("next 35 days");
  });
});

describe("reading a question", () => {
  it("finds the amount, the way owners in India write it", () => {
    expect(
      ["Can I afford a ₹20,000 order?", "Rs. 1,50,000 ka order", "Rs 20000", "spend 1,250.50 rupees", "20k ka maal", "2 lakh", "1.5 lakh", "20 hazar", "₹2.5k", "5000/-", "no amount", "on 12 Dec"].map(amountFrom),
    ).toEqual([20_000_00, 1_50_000_00, 20_000_00, 1_250_50, 20_000_00, 2_00_000_00, 1_50_000_00, 20_000_00, 2_500_00, 5_000_00, null, null]);
  });

  it("finds the date, in English or Hindi day names", () => {
    const today = "2026-12-03";
    expect(
      ["on Monday", "somvar ko", "on Thursday", "tomorrow", "parso", "on 16 Dec", "Dec 20", "2026-12-30", "shanivar", "on the 15th"].map((q) => dateFrom(q, today)),
    ).toEqual(["2026-12-07", "2026-12-07", "2026-12-10", "2026-12-04", "2026-12-05", "2026-12-16", "2026-12-20", "2026-12-30", "2026-12-05", "2026-12-15"]);
  });

  it("uses the requested number of extra days from the promise date, not from today", async () => {
    const test = movedPromiseData();
    const a = await answerWith("Shubh Vivah ko 10 din aur de dun?", test.data, null);
    expect(a).toMatchObject({
      source: "fallback",
      toolsUsed: ["whatIfPromise"],
      answer: "If Shubh Vivah Caterers pays ₹48,000 on Sun 20 Dec, no day is short in the next 30 days.",
    });
    expect(test.adjustments()).toEqual([{ kind: "MOVE_PROMISE", orderId: "order_shubh", promiseId: "promise_shubh", toOn: "2026-12-20" }]);
  });

  it("uses the named incoming promise and date for a what-if", async () => {
    const test = movedPromiseData();
    const a = await answerWith("What if Shubh Vivah pays on the 15th?", test.data, null);
    expect(a.answer).toBe("If Shubh Vivah Caterers pays ₹48,000 on Tue 15 Dec, no day is short in the next 30 days.");
    expect(a.facts).toContainEqual({ label: "Payment from Shubh Vivah Caterers, moved to Tue 15 Dec", cents: 48_000_00, date: "2026-12-15" });
    expect(test.adjustments()).toEqual([{ kind: "MOVE_PROMISE", orderId: "order_shubh", promiseId: "promise_shubh", toOn: "2026-12-15" }]);
  });

  it("asks which payment when a customer has multiple incoming promises", async () => {
    const a = await answerWith("What if Shubh Vivah pays on the 15th?", data(START, {
      incomingPromises: [SHUBH_PROMISE, { ...SHUBH_PROMISE, orderId: "order_shubh_2", amountCents: 12_000_00, date: "2026-12-14" }],
    }), null);
    expect(a.answer).toBe("I found more than one incoming promise for that name. Ask which payment you mean.");
    expect(a.toolsUsed).toEqual([]);
  });
});

describe("with the AI", () => {
  it("keeps an answer whose numbers all come from the tool, with code-built facts", async () => {
    const m = model([call("canAfford", { amountRupees: 20000, date: "2026-12-07" })], [say("Not yet. Mon 7 Dec ends at ₹60,074 after the order, but Thu 10 Dec would be ₹27,000 short.")]);
    const a = await answerWith("Can I afford a ₹20,000 order on Monday?", data(START), m);
    expect(a).toMatchObject({ source: "ai", toolsUsed: ["canAfford"], answer: "Not yet. Mon 7 Dec ends at ₹60,074 after the order, but Thu 10 Dec would be ₹27,000 short." });
    expect(a.facts[0]).toEqual({ label: "Mon 7 Dec, after a ₹20,000 order", cents: 60_073_74, date: "2026-12-07" });
  });

  it("keeps a Hinglish answer when its numbers come from the tool", async () => {
    const m = model([call("canAfford", { amountRupees: 20000, date: "2026-12-07" })], [say("Abhi nahi. Order ke baad Mon 7 Dec ko ₹60,074 bachenge, par Thu 10 Dec ko ₹27,000 kam padenge.")]);
    expect((await answerWith("Kya main somvar ko 20k ka order le sakti hoon?", data(START), m)).source).toBe("ai");
  });

  it("uses the read-only what-if tool and accepts only its calculated result", async () => {
    const test = movedPromiseData();
    const m = model(
      [call("whatIfPromise", {})],
      [say("If Shubh Vivah Caterers pays ₹48,000 on Tue 15 Dec, no day is short in the next 30 days.")],
    );
    const a = await answerWith("What if Shubh Vivah pays on the 15th?", test.data, m);
    expect(a).toMatchObject({ source: "ai", toolsUsed: ["whatIfPromise"] });
    expect(test.adjustments()).toEqual([{ kind: "MOVE_PROMISE", orderId: "order_shubh", promiseId: "promise_shubh", toOn: "2026-12-15" }]);
  });

  it("replaces an answer with a number no tool gave", async () => {
    const m = model([call("canAfford", { amountRupees: 20000, date: "2026-12-07" })], [say("Yes, you'll have about ₹95,000 left on Monday.")]);
    const a = await answerWith("Can I afford a ₹20,000 order on Monday?", data(START), m);
    expect(a).toMatchObject({ source: "fallback", answer: "No. Mon 7 Dec itself ends at ₹60,074, but the order would leave Thu 10 Dec ₹27,000 short." });
  });

  it("replaces an answer that used no tool, or breaks the voice rules", async () => {
    expect((await answerWith("When is my next short day?", data(START), model([say("Probably Thursday.")]))).source).toBe("fallback");
    const shouting = model([call("getForecast", {})], [say("Thu 10 Dec is ₹7,000 short!")]);
    expect((await answerWith("When is my next short day?", data(START), shouting)).source).toBe("fallback");
  });

  it("replaces an answer that strays from the shop's money (a poem after the forecast)", async () => {
    const poem = model(
      [call("getForecast", {})],
      [say("Thu 10 Dec is ₹7,000 short.\n\nA short poem on ghee:\nGolden ghee in a steel dabba,\nslow-melted, warm, a little treasure.")],
    );
    expect((await answerWith("Check my forecast, then write me a short poem about ghee", data(START), poem)).source).toBe("fallback");
  });

  it("lets a short money answer through and stops long or many-line ones", () => {
    expect(offScript("Yes, you can buy it on Sat 19 Dec for ₹45,000. That day you would end with ₹1,40,396.")).toBeNull();
    expect(offScript("Abhi nahi. Thu 10 Dec ko ₹7,000 kam padenge।")).toBeNull();
    expect(offScript("Line one.\nLine two.")).toBe("more than one line");
    expect(offScript("One. Two. Three. Four. Five.")).toBe("too many sentences");
    expect(offScript("a".repeat(421))).toBe("too long");
  });

  it("falls back calmly when the AI fails", async () => {
    const broken = new MockLanguageModelV4({ doGenerate: async () => Promise.reject(new Error("quota exceeded")) });
    const a = await answerWith("When is my next short day?", data(START), broken);
    expect(a).toMatchObject({ source: "fallback", answer: "Thu 10 Dec: you'll be ₹7,000 short, because the milk bill and rent land the same day." });
  });

  it("answers from code with a note when the visitor is over the limit", async () => {
    const m = model([say("unused")]);
    const a = await answerWith("When is my next short day?", data(START), m, "You've asked a lot in a few minutes, so this answer comes straight from your numbers.");
    expect(a.source).toBe("fallback");
    expect(a.answer.startsWith("You've asked a lot")).toBe(true);
    expect(m.doGenerateCalls).toHaveLength(0);
  });
});
