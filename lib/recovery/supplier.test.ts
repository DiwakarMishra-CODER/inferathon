import { describe, expect, it } from "vitest";
import { parseSupplierResponse, pickWaitingSupplierAction } from "./supplier";
import { isDuplicateSupplierAsk, supplierAskIdempotencyKey } from "./index";

describe("supplier response parsing", () => {
  it("accepts a delay with a day", () => {
    const r = parseSupplierResponse("theek hai, 12 ko de dena");
    expect(r.accepted).toBe(true);
    expect(r.refused).toBe(false);
    expect(r.date).toBe("2026-12-12");
  });

  it("refuses", () => {
    const r = parseSupplierResponse("nahi, abhi nahi");
    expect(r.refused).toBe(true);
    expect(r.accepted).toBe(false);
  });

  it("reads a Devanagari refusal", () => {
    const r = parseSupplierResponse("नहीं, 12 को ही payment chahiye");
    expect(r.refused).toBe(true);
    expect(r.accepted).toBe(false);
  });

  it("reads a Devanagari acceptance", () => {
    const r = parseSupplierResponse("ठीक है, 12 को दे देंगे");
    expect(r.accepted).toBe(true);
    expect(r.refused).toBe(false);
  });

  it("does not treat a bill number as a refusal", () => {
    const r = parseSupplierResponse("Bill no 42, total 60000");
    expect(r.refused).toBe(false);
  });

  it("resolves relative days against the day passed in (the store's own date)", () => {
    expect(parseSupplierResponse("theek hai, kal pakka", "2026-12-03").date).toBe("2026-12-04");
    expect(parseSupplierResponse("theek hai, kal pakka", "2026-12-20").date).toBe("2026-12-21");
  });
});

describe("waiting supplier ask linkage", () => {
  const waiting = [
    { id: "ra_1", dueId: "due_1" },
    { id: "ra_2", dueId: "due_2" },
  ];

  it("prefers the exact due when several asks are waiting", () => {
    expect(pickWaitingSupplierAction(waiting, null, "due_2")?.id).toBe("ra_2");
  });

  it("uses an explicit recovery action id when given", () => {
    expect(pickWaitingSupplierAction(waiting, "ra_1", "due_2")?.id).toBe("ra_1");
  });

  it("guesses nothing when several asks wait and no due is known", () => {
    expect(pickWaitingSupplierAction(waiting)).toBeNull();
  });

  it("falls back to the only waiting ask", () => {
    expect(pickWaitingSupplierAction([waiting[0]!])?.id).toBe("ra_1");
  });
});

describe("supplier ask dedupe", () => {
  it("scopes the idempotency key to the bill, keeping the payee as its target", () => {
    const base = "run1:ASK_SUPPLIER:payee_milk:2";
    expect(supplierAskIdempotencyKey(base, "payee_milk", "due_10")).toBe("run1:ASK_SUPPLIER:payee_milk:due_10:2");
    expect(supplierAskIdempotencyKey(base, "payee_milk", null)).toBe(base);
  });

  it("blocks the same bill again but allows a second bill for the same supplier", () => {
    const existing = [{ params: { payeeId: "payee_milk", dueId: "due_10", message: "Namaste" }, idempotencyKey: "run1:ASK_SUPPLIER:payee_milk:due_10:1" }];
    expect(isDuplicateSupplierAsk(existing, "payee_milk", "due_10")).toBe(true);
    expect(isDuplicateSupplierAsk(existing, "payee_milk", "due_20")).toBe(false);
    expect(isDuplicateSupplierAsk(existing, "payee_ghee", "due_10")).toBe(false);
  });
});