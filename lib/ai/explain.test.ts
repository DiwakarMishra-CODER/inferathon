import { beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { forgetAiTextsForTests } from "./run";
import { previewDemoStore } from "@/lib/forecast";
import { explainRegularPayment, explainShortfall, regularPaymentTemplate, shortfallTemplate } from "./explain";

beforeEach(() => forgetAiTextsForTests());

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
const writes = (text: string) => new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }) });
const store = previewDemoStore();

describe("the shortfall explanation", () => {
  it("has a code-built line with the day's real numbers", () => {
    expect(shortfallTemplate(store.forecast)).toBe(
      "On Thu 10 Dec you'll have ₹88,000 to spend above your ₹50,000 minimum, but rent (₹35,000) and the milk bill (₹60,000) come to ₹95,000. That's ₹7,000 too much.",
    );
    expect(shortfallTemplate(previewDemoStore({ recovered: true }).forecast)).toBeNull();
  });

  it("uses the AI's sentence only when its numbers are the day's", async () => {
    const good = "Rent (₹35,000) and the milk bill (₹60,000) both land on Thu 10 Dec, which is ₹7,000 more than the ₹88,000 above your minimum.";
    expect(await explainShortfall({ ...store.forecast, storeId: "st_e1" }, writes(good))).toBe(good);
    // Remembered for later visitors at the same story step: no second Gemini request.
    const counted = writes("unused");
    expect(await explainShortfall({ ...store.forecast, storeId: "st_e3" }, counted)).toBe(good);
    expect(counted.doGenerateCalls).toHaveLength(0);
    forgetAiTextsForTests();
    expect(await explainShortfall({ ...store.forecast, storeId: "st_e2" }, writes("You'll be about ₹10,000 short on Thursday."))).toBe(shortfallTemplate(store.forecast));
    expect(await explainShortfall(store.forecast, null)).toBe(shortfallTemplate(store.forecast));
  });
});

describe("the regular payment explanation", () => {
  const dairy = store.payees.find((p) => p.name === "Doodhwala Dairy")!;
  const evidence = store.evidence.find((e) => e.payeeId === dairy.id)!;
  it("says what the pattern was found from", async () => {
    expect(regularPaymentTemplate(evidence)).toBe("Found from 9 payments between Fri 11 Sep and Mon 30 Nov, each between ₹59,300 and ₹60,900.");
    expect(await explainRegularPayment(dairy, evidence, writes("Doodhwala Dairy was paid 9 times, about ₹60,000 each, every 10 days since 2020!"))).toBe(regularPaymentTemplate(evidence));
  });
});
