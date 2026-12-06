import { describe, expect, it } from "vitest";
import { buildDemoSeed } from "@/lib/demo";
import { orderTotal, pricedLines, quantitiesInMessage, readOrder, unitOf, type PriceListItem } from "./order";

/** The demo shop's price list (Chashni Sweets): kaju katli ₹650 a 500 g box, ladoo ₹560 a kg, ghewar ₹480 for 4. */
const priceList: PriceListItem[] = buildDemoSeed("st_test", "2026-12-03", "run_test").products.map((p) => ({ id: p.id, sku: p.sku, name: p.name, priceCents: p.priceCents }));
const read = (text: string) => readOrder(text, priceList);
const summary = (text: string) => read(text).lines.map((l) => [l.productName, l.quantity, l.lineCents]);

describe("a product's unit, from its name", () => {
  it("reads grams, kilos, 'per kg' and pieces", () => {
    expect(unitOf("Kaju katli, 500 g")).toEqual({ kind: "grams", size: 500 });
    expect(unitOf("Motichoor ladoo, 1 kg")).toEqual({ kind: "grams", size: 1000 });
    expect(unitOf("Wedding mithai, per kg")).toEqual({ kind: "grams", size: 1000 });
    expect(unitOf("Malai ghewar, 4 pieces")).toEqual({ kind: "pieces", size: 4 });
    expect(unitOf("Something")).toEqual({ kind: "each" });
  });
});

describe("reading an order against the price list", () => {
  it("prices a Hinglish order: 2 kg of a 500 g box is 4 boxes", () => {
    const r = read("Bhaiya Saturday ko 2 kg kaju katli aur 3 kg motichoor ladoo chahiye, shaam tak ready rakhna");
    expect(r.problems).toEqual([]);
    expect(summary("Bhaiya Saturday ko 2 kg kaju katli aur 3 kg motichoor ladoo chahiye")).toEqual([
      ["Kaju katli, 500 g", 4, 2_600_00],
      ["Motichoor ladoo, 1 kg", 3, 1_680_00],
    ]);
    expect(orderTotal(r.lines)).toBe(4_280_00);
    expect(pricedLines(r.lines)).toBe("2 kg kaju katli: 4 × Kaju katli, 500 g at ₹650 = ₹2,600. 3 kg motichoor ladoo: 3 × Motichoor ladoo, 1 kg at ₹560 = ₹1,680.");
  });

  it("finds the quantity after the name too, glued units, boxes and Hindi number words", () => {
    expect(summary("kaju katli 2kg, ladoo 3 kg")).toEqual([["Kaju katli, 500 g", 4, 2_600_00], ["Motichoor ladoo, 1 kg", 3, 1_680_00]]);
    expect(summary("kaju katli ke 2 dabbe aur do kilo rasgulla")).toEqual([["Kaju katli, 500 g", 2, 1_300_00], ["Rasgulla tin, 1 kg", 2, 760_00]]);
    expect(summary("aadha kilo kaju katli")).toEqual([["Kaju katli, 500 g", 1, 650_00]]);
    expect(summary("40 kg shaadi ki mithai")).toEqual([["Wedding mithai, per kg", 40, 48_000_00]]);
    expect(summary("दो किलो काजू कतली")).toEqual([["Kaju katli, 500 g", 4, 2_600_00]]);
    expect(summary("12 pieces ghewar")).toEqual([["Malai ghewar, 4 pieces", 3, 1_440_00]]);
  });

  it("never takes a quantity twice, or a word that only looks like a number", () => {
    expect(summary("kaju katli 2 kg ladoo 3 kg")).toEqual([["Kaju katli, 500 g", 4, 2_600_00], ["Motichoor ladoo, 1 kg", 3, 1_680_00]]);
    // "bhej do" is "send", not 2.
    expect(read("kal bhej do kaju katli").problems).toEqual(["How much kaju katli?"]);
  });

  it("counts a product named twice once", () => {
    expect(summary("motichoor ke ladoo 2 kg wale, motichoor achhe wale")).toEqual([["Motichoor ladoo, 1 kg", 2, 1_120_00]]);
  });

  it("asks instead of guessing", () => {
    expect(read("2.3 kg kaju katli").problems).toEqual(['"2.3 kg kaju katli": Kaju katli, 500 g comes in 500 g. Is that 4 or 5?']);
    expect(read("8 ghewar").problems).toEqual(['Is "8 ghewar" 8 packs of Malai ghewar, 4 pieces, or 8 pieces?']);
    expect(read("3 kg barfi aur 2 kg kaju katli").problems).toEqual(['"3 kg barfi" isn\'t on your price list. Which item is it, and at what price?']);
    expect(read("thodi mithai bhej dena").problems).toEqual(["Which items, and how much of each? Nothing in the message matches your price list."]);
    expect(read("500 ki kaju katli").problems).toEqual(['Is "500 ki kaju katli" 500 of Kaju katli, 500 g, or ₹500 worth?']);
    expect(read("₹500 ka kaju katli").problems).toEqual(["How much kaju katli?"]);
  });
});

describe("quantities read from the English must be in the message", () => {
  it("accepts digits and number words the customer wrote, and rejects ones the tidy step added", () => {
    expect(quantitiesInMessage("2 kg kaju katli", "do kilo kaju katli bhejna")).toBe(true);
    expect(quantitiesInMessage("2 kg kaju katli", "2 kilo kaju katli")).toBe(true);
    expect(quantitiesInMessage("5 kg kaju katli", "kaju katli bhejna")).toBe(false);
  });
});
