import { describe, expect, it } from "vitest";
import type { PersonalSpan, SieApi } from "@/lib/sie";
import { PII_MODEL, shieldFor, spansToHide } from "./shield";

/**
 * The privacy shield. RECORDED: what superlinked/pii-redact on SIE Serverless answered for this made-up message in our
 * one live test on 6 Dec 2026 (1 credit): two people, the UPI ID twice (once with "UPI " in front), the phone number.
 */
const MESSAGE = "Shubh Vivah Caterers ke Ramesh Agarwal bol rahe hain, 48000 Monday ko bhejenge. UPI ramesh.agarwal@sim, phone 98765 43210. Lakshmi ji ko bata dena.";
const RECORDED: PersonalSpan[] = [
  { text: "Ramesh Agarwal", label: "person", score: 0.999, start: 24, end: 38 },
  { text: "UPI ramesh.agarwal@sim", label: "email address", score: 0.991, start: 80, end: 102 },
  { text: "ramesh.agarwal@sim", label: "email address", score: 0.911, start: 84, end: 102 },
  { text: "98765 43210", label: "phone number", score: 0.998, start: 110, end: 121 },
  { text: "Lakshmi ji", label: "person", score: 0.846, start: 123, end: 133 },
];

function sieAnswering(spans: PersonalSpan[] | Error | "never"): SieApi {
  return {
    async findPersonal(model: string) {
      if (spans === "never") return new Promise(() => undefined);
      if (spans instanceof Error) throw spans;
      return { spans, info: { model, ms: 300, credits: 1 } };
    },
  } as unknown as SieApi;
}

describe("the privacy shield", () => {
  it("keeps the confident spans, merges the UPI ID found twice, and trims it to the ID", () => {
    expect(spansToHide(RECORDED)).toEqual([
      { value: "Ramesh Agarwal", kind: "PERSON" },
      { value: "ramesh.agarwal@sim", kind: "UPI_ID" },
      { value: "98765 43210", kind: "PHONE" },
      { value: "Lakshmi ji", kind: "PERSON" },
    ]);
  });

  it("hides names, the phone number and the UPI ID from Gemini, keeps the business and the amount, and puts them back", async () => {
    const { shield, report } = await shieldFor([MESSAGE], { sie: sieAnswering(RECORDED) });
    const hidden = shield.hide(MESSAGE);
    expect(hidden).toBe("Shubh Vivah Caterers ke PERSON_1 bol rahe hain, 48000 Monday ko bhejenge. UPI UPI_ID_1, phone PHONE_1. PERSON_2 ko bata dena.");
    expect(shield.restore(hidden)).toBe(MESSAGE);
    expect(report).toMatchObject({ model: PII_MODEL, note: `Hidden from Gemini: 2 names, 1 phone number and 1 UPI ID (${PII_MODEL} on SIE).` });
  });

  it("still hides phone numbers, UPI IDs and known names when SIE fails or is too slow", async () => {
    for (const sie of [sieAnswering(new Error("SIE is busy")), sieAnswering("never"), null]) {
      const { shield, report } = await shieldFor([MESSAGE], { sie, known: ["Ramesh Agarwal"], waitMs: 20 });
      expect(shield.hide(MESSAGE)).toBe("Shubh Vivah Caterers ke PERSON_1 bol rahe hain, 48000 Monday ko bhejenge. UPI UPI_ID_1, phone PHONE_1. Lakshmi ji ko bata dena.");
      expect(report.model).toBeNull();
      expect(report.note).toContain("by code; SIE's PII model didn't answer in time");
    }
  });

  it("hides a known customer's first name too, and restores however the model wrote the placeholder", async () => {
    const { shield } = await shieldFor([], { sie: null, known: ["Ramesh Agarwal"] });
    const facts = shield.hideDeep({ customer: "Ramesh Agarwal", greeting: "Ramesh ji", amount: "₹48,000", order: 1650 });
    expect(facts).toEqual({ customer: "PERSON_1", greeting: "PERSON_2 ji", amount: "₹48,000", order: 1650 });
    expect(shield.restore("Namaste PERSON_2 ji, [person_1] ka order")).toBe("Namaste Ramesh ji, Ramesh Agarwal ka order");
    expect(shield.restoreDeep({ body: "Namaste PERSON 2 ji", n: 1 })).toEqual({ body: "Namaste Ramesh ji", n: 1 });
  });

  it("never mistakes a UTR, an amount or a date for a phone number", async () => {
    const { shield } = await shieldFor([], { sie: null });
    const text = "UTR 612345678901, ₹48,000 (4800000 paise), due 2026-12-10, order #1650";
    expect(shield.hide(text)).toBe(text);
  });
});
