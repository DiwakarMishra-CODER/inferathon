import { describe, expect, it } from "vitest";
import { formatCents, formatRupees, formatShortfall, rupeesToCents, stripCurrency, sumCents } from "./money";
import { addDays, daysBetween, eachDay, formatDay, isIsoDate, weekdayLong } from "./dates";
import { now, timeZoneOffsetMinutes, today, toZonedIso, zonedInstant } from "./clock";
import { getEnv } from "./env";
import { isStoreId, newStoreId } from "./visitor";

describe("money", () => {
  it("formats paise exactly for receipts and tables, with Indian grouping", () => {
    expect(formatCents(7_200)).toBe("₹72.00");
    expect(formatCents(123_456)).toBe("₹1,234.56");
    expect(formatCents(15_000_000)).toBe("₹1,50,000.00");
    expect(formatCents(-29_000)).toBe("−₹290.00");
  });

  it("formats whole rupees for sentences and tiles", () => {
    expect(formatRupees(159_000)).toBe("₹1,590");
    expect(formatRupees(-19_049)).toBe("−₹190");
    expect(formatRupees(1_500_000_000)).toBe("₹1,50,00,000");
  });

  it("rounds a shortfall up so a gap is never understated", () => {
    expect(formatShortfall(8_920)).toBe("₹90");
    expect(formatShortfall(9_000)).toBe("₹90");
    expect(formatShortfall(9_001)).toBe("₹91");
  });

  it("reads amounts the way people and statements write rupees", () => {
    expect(rupeesToCents("₹1,200.50")).toBe(120_050);
    expect(rupeesToCents("Rs. 1,50,000/-")).toBe(15_000_000);
    expect(rupeesToCents("INR 72.5")).toBe(7_250);
    expect(rupeesToCents("rs 35,000")).toBe(3_500_000);
    expect(stripCurrency("₹ 1,50,000")).toBe("150000");
  });

  it("refuses anything that is not whole paise", () => {
    expect(() => formatCents(72.5)).toThrow();
    expect(() => sumCents([100, 0.5])).toThrow();
    expect(sumCents([30_000, 120_000])).toBe(150_000);
  });
});

describe("dates", () => {
  it("does date-only arithmetic without time zone drift", () => {
    expect(addDays("2026-11-05", 7)).toBe("2026-11-12");
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(daysBetween("2026-11-05", "2026-11-12")).toBe(7);
    expect(eachDay("2026-11-05", 14)).toHaveLength(14);
  });

  it("writes dates the way the voice rules say", () => {
    expect(formatDay("2026-11-12")).toBe("Thu 12 Nov");
    expect(weekdayLong("2026-11-11")).toBe("Wednesday");
    expect(isIsoDate("2026-02-30")).toBe(false);
  });
});

describe("clock", () => {
  it("uses DEMO_TODAY for today", () => {
    expect(today()).toBe("2026-11-05");
    expect(toZonedIso(now()).slice(0, 10)).toBe("2026-11-05");
  });

  it("works out time zone offsets, with or without daylight saving", () => {
    expect(timeZoneOffsetMinutes(new Date("2026-12-03T12:00:00Z"), "Asia/Kolkata")).toBe(330);
    expect(timeZoneOffsetMinutes(new Date("2026-10-15T12:00:00Z"), "America/New_York")).toBe(-240);
    expect(timeZoneOffsetMinutes(new Date("2026-11-05T12:00:00Z"), "America/New_York")).toBe(-300);
  });

  it("puts the shop's wall-clock time on India time", () => {
    expect(zonedInstant("2026-12-03", "19:42").toISOString()).toBe("2026-12-03T14:12:00.000Z");
    expect(toZonedIso(new Date("2026-12-03T14:12:00Z"))).toBe("2026-12-03T19:42:00+05:30");
  });
});

describe("env", () => {
  it("defaults DEMO_TODAY and treats empty values as unset", () => {
    const env = getEnv({ DATABASE_URL: "  ", NODE_ENV: "test" });
    expect(env.DEMO_TODAY).toBe("2026-11-05");
    expect(env.DATABASE_URL).toBeUndefined();
    expect(() => getEnv({ DEMO_TODAY: "5 Nov", NODE_ENV: "test" })).toThrow(/DEMO_TODAY/);
  });
});

describe("visitor ids", () => {
  it("makes valid, distinct store ids", () => {
    const a = newStoreId();
    expect(isStoreId(a)).toBe(true);
    expect(newStoreId()).not.toBe(a);
    expect(isStoreId("drop table")).toBe(false);
  });
});
