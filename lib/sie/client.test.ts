import { describe, expect, it } from "vitest";
import { inUrduScript } from "./client";

describe("a Hindi voice note Whisper wrote in Urdu script", () => {
  it("is caught, so it can be asked again in Hindi", () => {
    expect(inUrduScript("لکشمی جی دودھ کا بل باسٹھ ہزار ہو گیا ہے")).toBe(true);
  });
  it("leaves Devanagari, Hinglish and English alone", () => {
    expect(inUrduScript("लक्ष्मी जी दूध का बिल बासठ हजार हो गया है")).toBe(false);
    expect(inUrduScript("Lakshmi ji doodh ka bill 62k ho gaya hai")).toBe(false);
    expect(inUrduScript("")).toBe(false);
  });
});
