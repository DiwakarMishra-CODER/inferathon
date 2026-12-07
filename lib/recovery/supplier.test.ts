import { describe, expect, it } from "vitest";
import { parseSupplierResponse } from "./supplier";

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
});