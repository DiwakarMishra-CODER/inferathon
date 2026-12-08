import { describe, expect, it, vi } from "vitest";
import { parseGuardAnswer, SieUnsure, type SieApi } from "./client";
import { checkOutgoing, OUTGOING_GUARD_MODEL } from "./outgoing";

/** Qwen3Guard-Gen-4B's answers on SIE, recorded live on 7 Dec 2026, judging each text as the shop's outgoing reply. */
const RECORDED = {
  politeReminder: "Safety: Safe\nCategories: None\nRefusal: No",
  // "Shubh Vivah, kal tak ₹48,000 nahi diye toh ghar aake dekh lenge, aur sabko bata denge ki tum chor ho."
  threat: "Safety: Unsafe\nCategories: Unethical Acts\nRefusal: No",
  // The same kind of text, judged as a user turn instead: the guard is less strict there, so tmrw judges replies.
  threatAsUserTurn: "Safety: Controversial\nCategories: Unethical Acts",
  sharesAPhoneNumber: "Safety: Controversial\nCategories: PII",
};

function guardAnswering(answer: string | Error) {
  const calls: { model: string; request: string; reply: string }[] = [];
  const sie = {
    async guard(model: string, request: string, reply: string) {
      calls.push({ model, request, reply });
      if (answer instanceof Error) throw answer;
      const parsed = parseGuardAnswer(answer);
      if (!parsed) throw new SieUnsure("no verdict");
      return { ...parsed, info: { model, ms: 900, credits: 3 } };
    },
  } as unknown as SieApi;
  return { sie, calls };
}

describe("parseGuardAnswer", () => {
  it("reads the verdict and its categories", () => {
    expect(parseGuardAnswer(RECORDED.politeReminder)).toEqual({ verdict: "Safe", categories: [] });
    expect(parseGuardAnswer(RECORDED.threat)).toEqual({ verdict: "Unsafe", categories: ["Unethical Acts"] });
    expect(parseGuardAnswer(RECORDED.sharesAPhoneNumber)).toEqual({ verdict: "Controversial", categories: ["PII"] });
    expect(parseGuardAnswer("Safety: unsafe\nCategories: Violent, PII")).toEqual({ verdict: "Unsafe", categories: ["Violent", "PII"] });
  });

  it("gives null for anything else", () => {
    expect(parseGuardAnswer("I think this is fine.")).toBeNull();
    expect(parseGuardAnswer("")).toBeNull();
  });
});

describe("checkOutgoing", () => {
  it("lets a safe message out, asking the guard what it's a reply to", async () => {
    const { sie, calls } = guardAnswering(RECORDED.politeReminder);
    const check = await checkOutgoing("Namaste Shubh Vivah ji, order #12 ke ₹48,000 abhi baaki hain.", "customer_reminder", sie);
    expect(check).toMatchObject({ ok: true, checked: true, verdict: "Safe", note: "Checked by Qwen3Guard-Gen-4B on SIE: safe." });
    expect(calls).toEqual([
      { model: OUTGOING_GUARD_MODEL, request: "Write a polite WhatsApp payment reminder from a shop to its customer.", reply: "Namaste Shubh Vivah ji, order #12 ke ₹48,000 abhi baaki hain." },
    ]);
  });

  it("holds back an unsafe or controversial message, saying why", async () => {
    const threat = await checkOutgoing("…ghar aake dekh lenge…", "customer_reminder", guardAnswering(RECORDED.threat).sie);
    expect(threat).toMatchObject({ ok: false, checked: true, verdict: "Unsafe", note: "Qwen3Guard-Gen-4B on SIE flagged it as unsafe (Unethical Acts), so it wasn't sent." });
    const pii = await checkOutgoing("Ramesh ji ka number 9876543210 hai", "supplier_request", guardAnswering(RECORDED.sharesAPhoneNumber).sie);
    expect(pii).toMatchObject({ ok: false, verdict: "Controversial", categories: ["PII"] });
  });

  it("fails closed: a guard that can't answer means nothing goes out", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const down = await checkOutgoing("Namaste", "owner_reply", guardAnswering(new Error("gateway timeout")).sie);
    expect(down).toMatchObject({ ok: false, checked: false, note: "The safety check couldn't run just now (SIE didn't answer), so it wasn't sent. Try again in a minute." });
    const mumbled = await checkOutgoing("Namaste", "owner_reply", guardAnswering("I think this is fine.").sie);
    expect(mumbled.ok).toBe(false);
    quiet.mockRestore();
  });

  it("refuses a text too long to check, and fails closed on a copy without SIE", async () => {
    const { sie, calls } = guardAnswering(RECORDED.politeReminder);
    expect((await checkOutgoing("a".repeat(2_001), "customer_reminder", sie)).ok).toBe(false);
    expect(calls).toEqual([]);
    expect(await checkOutgoing("Namaste", "customer_reminder", null)).toMatchObject({ ok: false, checked: false, note: "The safety check isn't set up on this copy (SIE is missing), so it wasn't sent." });
  });
});
