import { beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { forgetAiTextsForTests } from "./run";
import {
  draftSupplierExtension,
  supplierExtensionTemplate,
  supplierMessageProblem,
  type SupplierExtensionInput,
} from "./supplier";

beforeEach(() => forgetAiTextsForTests());

const BASE: SupplierExtensionInput = {
  shopName: "Chashni Sweets",
  supplierName: "Doodhwala Dairy",
  amountCents: 60_000_00,
  originalDueOn: "2026-12-10",
  requestedOn: "2026-12-12",
  language: "en",
};

const SUBJECT = "Chashni Sweets: payment due Thu 10 Dec";

describe("the supplier extension template", () => {
  it("writes the exact amount and both formatted dates in English", () => {
    const draft = supplierExtensionTemplate(BASE);
    expect(draft).toEqual({
      subject: SUBJECT,
      body: `Namaste Doodhwala ji, the ${formatRupees(BASE.amountCents)} payment is due on ${formatDay(BASE.originalDueOn)}. Could we please pay it on ${formatDay(BASE.requestedOn)} instead? Thank you, Chashni Sweets.`,
      source: "template",
    });
    expect(draft.body).toContain("₹60,000");
    expect(draft.body).toContain("Thu 10 Dec");
    expect(draft.body).toContain("Sat 12 Dec");
    expect(supplierMessageProblem(draft.body, BASE)).toBeNull();
  });

  it("writes the exact amount and both formatted dates in Hinglish", () => {
    const input: SupplierExtensionInput = { ...BASE, language: "hinglish" };
    const draft = supplierExtensionTemplate(input);
    expect(draft.body).toBe(
      `Namaste Doodhwala ji, ₹60,000 ka payment Thu 10 Dec ko due hai. Kya hum ise Sat 12 Dec tak clear kar sakte hain? Thank you, Chashni Sweets.`,
    );
    expect(draft.body).toContain("₹60,000");
    expect(draft.body).toContain("Thu 10 Dec");
    expect(draft.body).toContain("Sat 12 Dec");
    expect(supplierMessageProblem(draft.body, input)).toBeNull();
  });

  it("writes the exact amount and both formatted dates in Hindi (Devanagari)", () => {
    const input: SupplierExtensionInput = { ...BASE, language: "hi" };
    const draft = supplierExtensionTemplate(input);
    expect(draft.body).toContain("नमस्ते");
    expect(draft.body).toContain("₹60,000");
    expect(draft.body).toContain("Thu 10 Dec");
    expect(draft.body).toContain("Sat 12 Dec");
    expect(supplierMessageProblem(draft.body, input)).toBeNull();
  });

  it("defaults to Hinglish when no language is given", () => {
    const withoutLanguage: SupplierExtensionInput = {
      shopName: BASE.shopName,
      supplierName: BASE.supplierName,
      amountCents: BASE.amountCents,
      originalDueOn: BASE.originalDueOn,
      requestedOn: BASE.requestedOn,
    };
    expect(supplierExtensionTemplate(withoutLanguage)).toEqual(supplierExtensionTemplate({ ...BASE, language: "hinglish" }));
  });

  it("follows the voice rules: no exclamation marks or banned words", () => {
    for (const language of ["en", "hinglish", "hi"] as const) {
      const { subject, body } = supplierExtensionTemplate({ ...BASE, language });
      const text = `${subject} ${body}`.toLowerCase();
      expect(text).not.toContain("!");
      for (const word of ["unlock", "seamless", "supercharge", "ai-powered"]) expect(text).not.toContain(word);
    }
  });
});

describe("the requested date check", () => {
  it("rejects a requested date that is not after the due date", () => {
    const body = supplierExtensionTemplate(BASE).body;
    expect(supplierMessageProblem(body, { ...BASE, requestedOn: BASE.originalDueOn })).toBe("requested date is not after the due date");
    expect(supplierMessageProblem(body, { ...BASE, requestedOn: "2026-12-09" })).toBe("requested date is not after the due date");
  });
});

describe("the AI draft", () => {
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
  const writes = (subject: string, body: string) =>
    new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: "text", text: JSON.stringify({ subject, body }) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }) });

  it("uses a valid English message", async () => {
    const body =
      "Namaste Doodhwala ji, the ₹60,000 payment is due on Thu 10 Dec. Could we please pay it on Sat 12 Dec instead? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toMatchObject({ source: "ai", body });
  });

  it("uses a valid Hinglish message naming day and month together (12 Dec tareekh)", async () => {
    const input: SupplierExtensionInput = { ...BASE, language: "hinglish" };
    const body =
      "Namaste Doodhwala ji, ₹60,000 ka payment 10 Dec ko due hai. Kya hum ise 12 Dec tareekh tak clear kar sakte hain? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(input, writes(SUBJECT, body))).toMatchObject({ source: "ai", body });
  });

  it("falls back to the template for the right day numbers in the wrong month", async () => {
    const body =
      "Namaste Doodhwala ji, the ₹60,000 payment is due on 10 Nov. Could we please pay it on 12 Nov instead? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(BASE));
  });

  it("falls back to the template for a payment statement that never asks permission", async () => {
    for (const body of [
      "Namaste Doodhwala ji, the ₹60,000 payment is due on Thu 10 Dec. We will pay it on Sat 12 Dec. Thank you, Chashni Sweets.",
      "Namaste Doodhwala ji, ₹60,000 ka payment Thu 10 Dec ko due hai. Hum pakka Sat 12 Dec tak de denge. Thank you, Chashni Sweets.",
    ]) {
      expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(BASE));
    }
  });

  it("uses a valid Hindi (Devanagari) message with the amount and dates written exactly", async () => {
    const input: SupplierExtensionInput = { ...BASE, language: "hi" };
    const body =
      "नमस्ते Doodhwala ji, ₹60,000 का भुगतान Thu 10 Dec को देय है। क्या हम इसे Sat 12 Dec तक चुका सकते हैं? धन्यवाद, Chashni Sweets।";
    expect(await draftSupplierExtension(input, writes(SUBJECT, body))).toMatchObject({ source: "ai", body });
  });

  it("falls back to the template for a wrong amount", async () => {
    const body =
      "Namaste Doodhwala ji, the ₹50,000 payment is due on Thu 10 Dec. Could we please pay it on Sat 12 Dec instead? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(BASE));
  });

  it("falls back to the template for a wrong requested date number", async () => {
    const input: SupplierExtensionInput = { ...BASE, language: "hinglish" };
    const body =
      "Namaste Doodhwala ji, ₹60,000 ka payment Thu 10 Dec ko due hai. Kya hum ise 15 tareekh tak clear kar sakte hain? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(input, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(input));
  });

  it("falls back to the template for an invented commitment (discount, guarantee)", async () => {
    for (const tail of [
      "We will give you a discount on the next bill. Thank you, Chashni Sweets.",
      "We guarantee the full payment by then. Thank you, Chashni Sweets.",
    ]) {
      const body = `Namaste Doodhwala ji, the ₹60,000 payment is due on Thu 10 Dec. Could we please pay it on Sat 12 Dec instead? ${tail}`;
      expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(BASE));
    }
  });

  it("falls back to the template when the amount is missing", async () => {
    const body =
      "Namaste Doodhwala ji, the payment is due on Thu 10 Dec. Could we please pay it on Sat 12 Dec instead? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(BASE, writes(SUBJECT, body))).toEqual(supplierExtensionTemplate(BASE));
  });

  it("falls back to the template when there is no model", async () => {
    expect(await draftSupplierExtension(BASE, null)).toEqual(supplierExtensionTemplate(BASE));
  });

  it("falls back to the template when the model throws", async () => {
    const throwing = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("model is down");
      },
    });
    expect(await draftSupplierExtension(BASE, throwing)).toEqual(supplierExtensionTemplate(BASE));
  });

  it("falls back to the template when the model returns garbage instead of the object", async () => {
    const garbage = new MockLanguageModelV4({
      doGenerate: async () => ({ content: [{ type: "text", text: "not json at all" }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
    });
    expect(await draftSupplierExtension(BASE, garbage)).toEqual(supplierExtensionTemplate(BASE));
  });

  it("throws when the requested date is not after the due date, with or without a model", async () => {
    const input: SupplierExtensionInput = { ...BASE, requestedOn: BASE.originalDueOn };
    const body =
      "Namaste Doodhwala ji, the ₹60,000 payment is due on Thu 10 Dec. Could we please pay it on Thu 10 Dec instead? Thank you, Chashni Sweets.";
    await expect(draftSupplierExtension(input, writes(SUBJECT, body))).rejects.toThrow("requested date is not after the due date");
    await expect(draftSupplierExtension(input, null)).rejects.toThrow("requested date is not after the due date");
  });
});

describe("the payment history line", () => {
  const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
  const writes = (subject: string, body: string) =>
    new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: "text", text: JSON.stringify({ subject, body }) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }) });

  it("adds the code-counted number of past payments to the template, in each language", () => {
    expect(supplierExtensionTemplate({ ...BASE, pastPayments: 9 }).body).toContain("We have made 9 payments to you so far.");
    expect(supplierExtensionTemplate({ ...BASE, language: "hinglish", pastPayments: 9 }).body).toContain("Humne ab tak aapko 9 payments kiye hain.");
    expect(supplierExtensionTemplate({ ...BASE, language: "hi", pastPayments: 9 }).body).toContain("9 भुगतान");
  });

  it("leaves the line out below three payments, so a thin history isn't oversold", () => {
    expect(supplierExtensionTemplate({ ...BASE, pastPayments: 2 })).toEqual(supplierExtensionTemplate(BASE));
    expect(supplierExtensionTemplate({ ...BASE, pastPayments: 0 })).toEqual(supplierExtensionTemplate(BASE));
  });

  it("keeps every template, with the line, passing its own checks", () => {
    for (const language of ["en", "hinglish", "hi"] as const) {
      const input: SupplierExtensionInput = { ...BASE, language, pastPayments: 9 };
      expect(supplierMessageProblem(supplierExtensionTemplate(input).body, input)).toBeNull();
    }
  });

  it("accepts a draft that uses the real count and rejects one that inflates it", async () => {
    const input: SupplierExtensionInput = { ...BASE, pastPayments: 9 };
    const real = "Namaste Doodhwala ji, the ₹60,000 payment is due on Thu 10 Dec. We have made 9 payments to you so far. Could we please pay it on Sat 12 Dec instead? Thank you, Chashni Sweets.";
    expect(await draftSupplierExtension(input, writes(SUBJECT, real))).toMatchObject({ source: "ai", body: real });
    forgetAiTextsForTests();
    const inflated = real.replace("9 payments", "20 payments");
    expect(await draftSupplierExtension(input, writes(SUBJECT, inflated))).toEqual(supplierExtensionTemplate(input));
  });
});
