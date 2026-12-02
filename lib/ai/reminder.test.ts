import { beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { forgetAiTextsForTests } from "./run";
import { draftReminder, greetingName, reminderTemplate, type DraftInput } from "./reminder";

beforeEach(() => forgetAiTextsForTests());

const BANNED = ["!", "unlock", "seamless", "supercharge", "AI-powered"];
const SHUBH: DraftInput = { shopName: "Chashni Sweets", customerName: "Shubh Vivah Caterers", orderNumber: 1090, amountCents: 48_000_00, items: ["Wedding mithai (per kg)"], sequence: 1 };

describe("the greeting", () => {
  it("greets a person by first name with 'ji', and a business by its name", () => {
    expect(greetingName("Sunita Sharma")).toBe("Sunita ji");
    expect(greetingName("Shubh Vivah Caterers")).toBe("Shubh Vivah Caterers");
    expect(greetingName("Agarwal & Sons")).toBe("Agarwal & Sons");
  });
});

describe("the reminder template", () => {
  it("names the customer, the order, the amount, and has a place for the UPI link", () => {
    expect(reminderTemplate(SHUBH)).toEqual({
      subject: "Chashni Sweets: order #1090",
      body: "Namaste Shubh Vivah Caterers, a gentle reminder from Chashni Sweets about order #1090 (wedding mithai (per kg)): ₹48,000 is still to be paid. You can pay by UPI here: {payment_link}. Thank you.",
      source: "template",
    });
  });

  it("says a follow-up is the last one, and to ignore it if already paid", () => {
    const d = reminderTemplate({ ...SHUBH, customerName: "Sunita Sharma", amountCents: 450_00, items: ["Motichoor ladoo", "Bhujia"], sequence: 2 });
    expect(d.subject).toBe("A last reminder about Chashni Sweets order #1090");
    expect(d.body).toBe(
      "Namaste Sunita ji, one last gentle reminder about order #1090 (motichoor ladoo and bhujia), ₹450. If it's already paid, please ignore this. Otherwise you can pay by UPI here: {payment_link}. Thank you, Chashni Sweets.",
    );
  });

  it("follows the voice rules: no exclamation marks, no banned words, one link", () => {
    for (const sequence of [1, 2]) {
      const { subject, body } = reminderTemplate({ ...SHUBH, sequence });
      for (const word of BANNED) expect(`${subject} ${body}`.toLowerCase()).not.toContain(word.toLowerCase());
      expect(body.split("{payment_link}")).toHaveLength(2);
    }
  });
});

describe("the AI draft", () => {
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
  const writes = (subject: string, body: string) =>
    new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: "text", text: JSON.stringify({ subject, body }) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }) });

  it("is used when it passes every check, the exact amount included", async () => {
    const body = "Namaste Shubh Vivah Caterers, hope the wedding season is going well. Order #1090 for ₹48,000 is still pending; you can pay by UPI here: {payment_link}. Thank you, Chashni Sweets.";
    expect(await draftReminder(SHUBH, writes("Chashni Sweets: order #1090", body))).toMatchObject({ source: "ai", body });
  });

  it("falls back to the template for a wrong amount, an exclamation mark, a missing link, a missing name, or no AI", async () => {
    const template = reminderTemplate(SHUBH);
    for (const body of [
      "Namaste Shubh Vivah Caterers, order #1090 for ₹50,000 is pending: {payment_link}. Thank you, Chashni Sweets.",
      "Namaste Shubh Vivah Caterers, please pay today! {payment_link}. Thank you, Chashni Sweets.",
      "Namaste Shubh Vivah Caterers, order #1090 is still pending. Thank you, Chashni Sweets.",
      "Namaste ji, order #1090 is still pending: {payment_link}. Thank you, Chashni Sweets.",
    ]) {
      expect(await draftReminder(SHUBH, writes("Your order", body))).toEqual(template);
    }
    expect(await draftReminder(SHUBH, null)).toEqual(template);
  });
});
