import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/shared/dates";
import { buildDemoSeed, DEMO_STORE_SETTINGS } from "./seed";

const TODAY = "2026-12-03";
const build = (storeId = "st_test01", runId = "run_a") => buildDemoSeed(storeId, TODAY, runId);

describe("buildDemoSeed: Chashni Sweets, a mithai shop in Jaipur", () => {
  it("is deterministic: two builds differ only in the demo run id", () => {
    const a = build("st_same", "run_a");
    const b = build("st_same", "run_b");
    expect({ ...a, store: { ...a.store, demoRunId: "x" } }).toEqual({ ...b, store: { ...b.store, demoRunId: "x" } });
  });

  it("gives every row the store id, and different stores never share row ids", () => {
    const a = build("st_aaaa");
    const b = build("st_bbbb");
    const rows = (s: ReturnType<typeof build>) => [
      ...s.products, ...s.customers, ...s.payees, ...s.orders, ...s.orderItems, ...s.ledgerEntries, ...s.dues,
    ];
    expect(rows(a).every((r) => r.storeId === "st_aaaa")).toBe(true);
    const idsA = new Set(rows(a).map((r) => r.id));
    expect(rows(b).some((r) => idsA.has(r.id))).toBe(false);
    expect(idsA.size).toBe(rows(a).length);
  });

  it("is a rupee shop on India time that pays suppliers by UPI", () => {
    const { store } = build();
    expect(store).toMatchObject({ name: "Chashni Sweets", currency: "INR", timezone: "Asia/Kolkata", supplierPaymentMethod: "UPI", minimumBalanceCents: 50_000_00 });
  });

  it("has 8 products with price and cost in whole paise", () => {
    const { products } = build();
    expect(products).toHaveLength(8);
    for (const p of products) {
      expect(Number.isInteger(p.priceCents) && Number.isInteger(p.costCents)).toBe(true);
      expect(p.costCents).toBeLessThan(p.priceCents);
    }
  });

  it("has 90 days of counter sales and UPI orders ending yesterday, with no fee taken", () => {
    const { ledgerEntries, orders } = build();
    const sales = ledgerEntries.filter((e) => e.category === "SALE");
    expect(sales[0]!.occurredOn).toBe(addDays(TODAY, -90));
    expect(sales.at(-1)!.occurredOn).toBe(addDays(TODAY, -1));
    expect(ledgerEntries.every((e) => e.simulated && Number.isInteger(e.amountCents) && e.amountCents > 0)).toBe(true);
    expect(sales.filter((e) => e.description === "Counter sales, UPI and cash")).toHaveLength(90);
    const paid = orders.filter((o) => o.status === "PAID");
    expect(paid).toHaveLength(sales.length - 90);
    for (const o of paid) {
      expect(o).toMatchObject({ feeCents: 0, netCents: o.totalCents });
      expect(o.utr).toMatch(/^\d{12}$/);
    }
  });

  it("paid Doodhwala Dairy about ₹60,000 every 10 days, last on Mon 30 Nov, so the next lands with rent on Thu 10 Dec", () => {
    const { ledgerEntries, dues } = build();
    const milk = ledgerEntries.filter((e) => e.payeeId?.endsWith("_payee_milk"));
    const dates = milk.map((e) => e.occurredOn);
    expect(dates.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < dates.length; i++) expect(Date.parse(dates[i]!) - Date.parse(dates[i - 1]!)).toBe(10 * 86_400_000);
    for (const e of milk) expect(Math.abs(e.amountCents - 60_000_00)).toBeLessThanOrEqual(900_00);
    expect(dates.at(-1)).toBe("2026-11-30");
    // The dairy isn't confirmed yet, so it has no dues of its own: lib/forecast projects its next payment.
    const on10th = dues.filter((d) => d.dueOn === "2026-12-10").map((d) => d.payeeId.split("_payee_")[1]);
    expect(on10th).toEqual(["rent"]);
  });

  it("pays staff on Mon 7 Dec, before rent and milk on Thu 10 Dec", () => {
    const { dues } = build();
    const staff = dues.filter((d) => d.payeeId.endsWith("_payee_staff")).map((d) => [d.dueOn, d.amountCents]);
    expect(staff[0]).toEqual(["2026-12-07", 90_000_00]);
  });

  it("includes the bills and suppliers; the UPI soundbox rental is only in history, for Spot to find", () => {
    const { payees, dues } = build();
    expect(payees.map((p) => p.name)).toEqual([
      "Doodhwala Dairy", "Shop rent", "UPI soundbox", "Ghee Shakkar Traders", "Electricity", "Jwala Gas Agency", "Bhatti loan EMI", "GST payment", "Staff pay",
    ]);
    expect(payees.filter((p) => p.status === "DETECTED").map((p) => p.name)).toEqual(["Doodhwala Dairy", "UPI soundbox"]);
    // Only confirmed payees have dues written by the seed.
    const confirmed = new Set(payees.filter((p) => p.status === "CONFIRMED").map((p) => p.id));
    expect(dues.every((d) => confirmed.has(d.payeeId))).toBe(true);
  });

  it("has Shubh Vivah Caterers' unpaid ₹48,000 wedding order, two days overdue, from a customer who allowed contact", () => {
    const { orders, customers } = build();
    const unpaid = orders.filter((o) => o.status === "ABANDONED" && o.totalCents === 48_000_00);
    expect(unpaid).toHaveLength(1);
    expect(unpaid[0]!.dueOn).toBe("2026-12-01");
    const buyer = customers.find((c) => c.id === unpaid[0]!.customerId)!;
    expect(buyer.name).toBe("Shubh Vivah Caterers");
    expect(buyer.contactConsent).toBe(true);
  });

  it("has twelve households on the khata, ₹5,350 in all, settling on Thu 31 Dec", () => {
    const { orders } = build();
    const khata = orders.filter((o) => o.status === "ABANDONED" && o.dueOn === "2026-12-31");
    expect(khata).toHaveLength(12);
    expect(khata.reduce((sum, o) => sum + o.totalCents, 0)).toBe(5_350_00);
  });

  it("works the opening balance back so today's balance is ₹67,968.47, and no past day ends below ₹0", () => {
    const { store, ledgerEntries } = build();
    let balance = store.openingBalanceCents;
    const dayEnds = new Map<string, number>();
    for (const e of ledgerEntries) {
      balance += e.direction === "IN" ? e.amountCents : -e.amountCents;
      dayEnds.set(e.occurredOn, balance);
    }
    expect(balance).toBe(DEMO_STORE_SETTINGS.balanceAtStartOfTodayCents);
    expect(balance).toBe(67_968_47);
    expect(Math.min(...dayEnds.values())).toBeGreaterThan(0);
  });
});
