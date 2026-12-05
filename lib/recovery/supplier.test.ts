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
});