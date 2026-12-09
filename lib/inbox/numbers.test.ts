import { describe, expect, it } from "vitest";
import { advanceSplit, amountOf, amountsIn, perUnitPrice, replacedAmount, saysAdvance } from "./numbers";

const cents = (text: string) => amountsIn(text).map((a) => a.cents);

describe("amounts the way they arrive on an Indian shop's phone", () => {
  it("reads digits with ₹, Rs and Indian grouping", () => {
    expect(cents("ghee aur shakkar ka bill ₹42,000 hai")).toEqual([42_000_00]);
    expect(cents("Rs. 1,50,000/- pending")).toEqual([1_50_000_00]);
    expect(cents("paid Rs 499.50")).toEqual([499_50]);
  });

  it("reads 62k, hazaar, lakh and ranges", () => {
    expect(cents("doodh ka bill 62k ho gaya")).toEqual([62_000_00]);
    expect(cents("8-9 hazaar ki aayegi")).toEqual([8_000_00, 9_000_00]);
    expect(cents("2 lakh ka order")).toEqual([2_00_000_00]);
    expect(cents("1.5 lakh")).toEqual([1_50_000_00]);
  });

  it("counts a plain number of 100 or more as money, but never a weight, a date or a reference", () => {
    expect(cents("48000 ka payment kal")).toEqual([48_000_00]);
    expect(cents("20 kg kaju katli 15 tareek ko")).toEqual([]);
    expect(cents("500 g kaju, 2 box")).toEqual([]);
    expect(cents("UTR 612345678901, call 9876543210")).toEqual([]);
    expect(cents("UTR 4000 0000 1648, call 98765 43210")).toEqual([]);
    expect(cents("from January 2027")).toEqual([]);
    expect(cents("Order 1648, bill no. 1184, #1650 ka ₹1,760")).toEqual([1_760_00]);
  });

  it("reads Hindi number words before हज़ार, लाख or a currency word", () => {
    expect(cents("दूध का बिल बासठ हज़ार रुपये है")).toEqual([62_000_00]);
    expect(cents("डेढ़ लाख")).toEqual([1_50_000_00]);
    expect(cents("सवा लाख")).toEqual([1_25_000_00]);
    expect(cents("ढाई हजार")).toEqual([2_500_00]);
    expect(cents("साठ हजार पाँच सौ")).toEqual([60_500_00]);
    expect(cents("saath hazaar dena hai")).toEqual([60_000_00]);
  });

  it("doesn't read everyday words that are also numbers", () => {
    expect(cents("tumhare saath chalenge, do din baad")).toEqual([]);
    expect(cents("दो दिन में भेज दो")).toEqual([]);
  });

  it("reads a speech-to-text slip loosely, and says so", () => {
    // Whisper wrote बासत for बासठ (62) in our test voice note.
    expect(amountsIn("बिल बासत हजार रुपए है")).toEqual([{ cents: 62_000_00, text: "बासत हजार", approximate: true }]);
    // सात (7) and साठ (60) share a loose spelling, so neither is guessed loosely.
    expect(cents("सात हजार")).toEqual([7_000_00]);
    expect(cents("साठ हजार")).toEqual([60_000_00]);
  });

  it("reads a model's span as one amount, the top of a range", () => {
    expect(amountOf("Rs 62,000")?.cents).toBe(62_000_00);
    expect(amountOf("8,000 to 9,000")?.cents).toBe(9_000_00);
    expect(amountOf("12")?.cents).toBe(12_00);
    expect(amountOf("basat thousand rupees")).toBeNull();
  });

  it("reads \"bill 63,000\" as money, and says which amount is new when the message does", () => {
    expect(cents("dairy wale bol rahe the 20 tareek wala bill 63,000 hoga")).toEqual([63_000_00]);
    expect(replacedAmount("is Saturday se 9000 ki jagah 9,600 lagega")).toMatchObject({ from: { cents: 9_000_00 }, to: { cents: 9_600_00 }, words: "ki jagah" });
    expect(replacedAmount("it will be Rs 9,600 instead of Rs 9,000")).toMatchObject({ from: { cents: 9_000_00 }, to: { cents: 9_600_00 } });
    expect(replacedAmount("Bill 61,000 ya 62,000 ke beech aayega")).toBeNull();
  });
});

describe("an order and its advance in one message", () => {
  const split = (text: string) => {
    const r = advanceSplit(text, amountsIn(text));
    return r ? { order: r.order.cents, advance: r.advance.cents } : null;
  };
  it("keeps the advance apart from the order when each has its own clause", () => {
    expect(split("1.5 lakh ka order, advance 25k bhej diya")).toEqual({ order: 1_50_000_00, advance: 25_000_00 });
    expect(split("25k advance bheja hai aur total order 1.2 lakh ka hai")).toEqual({ order: 1_20_000_00, advance: 25_000_00 });
  });
  it("stays unsure when nothing, or everything, says advance", () => {
    expect(split("1.5 lakh ka order, 25k bhej diya")).toBeNull();
    expect(split("advance 25k ya 30k, order 1.5 lakh")).toBeNull();
  });
});

describe("what an amount is said to be", () => {
  const first = (text: string) => amountsIn(text)[0]!;
  it("an advance, when its own clause says so", () => {
    const text = "2 kg kaju katli chahiye 12 tarikh ko, 1000 advance bhej rahi hoon";
    expect(saysAdvance(text, first(text))).toBe(true);
    const plain = "2 kg kaju katli chahiye, 1000 bhej rahi hoon";
    expect(saysAdvance(plain, first(plain))).toBe(false);
  });
  it("the price of one, not the total", () => {
    for (const text of ["2 naye chahiye, 1100 ka ek", "two cylinders at 1100 each", "2 चाहिए, एक का 1100"]) expect(perUnitPrice(text, first(text))).toBe(true);
    const total = "2 naye cylinder chahiye, 2200 lagenge";
    expect(perUnitPrice(total, first(total))).toBe(false);
  });
});
