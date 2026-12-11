import { describe, expect, it } from "vitest";
import { billAddsUp, billTotal, dueLine, plainLines, upiIdsIn, utrIn } from "./documents";
import { OCR_DAIRY_PARCHI, OCR_GHEE_BILL, OCR_UPI_FAKE, OCR_UPI_GENUINE } from "./recorded-ocr";

const ghee = plainLines(OCR_GHEE_BILL);
const parchi = plainLines(OCR_DAIRY_PARCHI);

describe("what OCR gives back, read by code (recorded SIE replies)", () => {
  it("turns the printed bill's HTML table into plain lines", () => {
    expect(ghee).not.toMatch(/<|\*\*|#/);
    expect(ghee.split("\n")).toContain("Desi ghee, 15 kg tin | 3 | 9,500.00 | 28,500.00");
    expect(ghee.split("\n")).toContain("TOTAL AMOUNT DUE | Rs 42,000.00");
  });

  it("finds the total on the bill's own total line, never an item line or the sub total", () => {
    expect(billTotal(ghee)).toEqual({ cents: 42_000_00, line: "TOTAL AMOUNT DUE | Rs 42,000.00" });
    expect(billTotal(parchi)).toEqual({ cents: 62_000_00, line: "Total = Rs 62,000" });
  });

  it("checks the bill adds up: sub total plus GST, or the hand-written = lines", () => {
    expect(billAddsUp(ghee, 42_000_00)).toEqual({ ok: true, words: "₹40,000 + ₹2,000 = ₹42,000" });
    expect(billAddsUp(parchi, 62_000_00)).toEqual({ ok: true, words: "₹52,000 + ₹10,000 = ₹62,000" });
    expect(billAddsUp(parchi, 65_000_00)).toEqual({ ok: false, words: "₹52,000 + ₹10,000 = ₹62,000, not ₹65,000" });
  });

  it("finds the line that says when to pay", () => {
    expect(dueLine(ghee)).toBe("Payment due by: 18/12/2026 (30 days credit)");
    expect(dueLine(parchi)).toBe("Guruvar 10/12 tak dena");
    expect(plainLines("Doodh: $1300 \\, \\text{L} \\times 40 = 52,000$")).toBe("Doodh: 1300 L x 40 = 52,000");
    expect(dueLine("Bill: 1/12 to 10/12\nTOTAL = 62,000\nGurwar 10/12 take dena")).toBe("Gurwar 10/12 take dena");
    // However OCR spells "tak", a weekday beside a date is the day to pay; the bill's period never is.
    expect(dueLine("OODHWALA DAIRY\nBill: 1/12 to 10/12\nTOTAL = 62,000\nGurwar 10/12 tab dena")).toBe("Gurwar 10/12 tab dena");
    expect(dueLine("Bill: 1/12 to 10/12\nTOTAL = 62,000")).toBeNull();
  });

  it("reads a screenshot's spaced UTR and its UPI IDs", () => {
    expect(utrIn(OCR_UPI_GENUINE)).toBe("400000001648");
    expect(utrIn(OCR_UPI_FAKE)).toBe("612345678901");
    expect(upiIdsIn(OCR_UPI_FAKE)).toEqual(["chashni.sweets@sim", "shubhvivah@sim"]);
  });
});
