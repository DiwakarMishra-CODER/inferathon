import { describe, expect, it } from "vitest";
import { askForDay, dayNamedIn, resolveDay } from "./dates";

/** Today in the demo is Thu 3 Dec 2026. */
const TODAY = "2026-12-03";
const day = (span: string) => resolveDay(span, TODAY).date;

describe("days the way people write them", () => {
  it("reads today, tomorrow and the day after, in English, Hinglish and Hindi", () => {
    expect([day("today"), day("aaj"), day("आज")]).toEqual([TODAY, TODAY, TODAY]);
    expect([day("tomorrow"), day("kal pakka"), day("कल")]).toEqual(["2026-12-04", "2026-12-04", "2026-12-04"]);
    expect([day("parso"), day("परसों"), day("the day after tomorrow")]).toEqual(["2026-12-05", "2026-12-05", "2026-12-05"]);
    expect(resolveDay("kal tak bhej dena", TODAY).note).toBe('"kal" read as tomorrow, Fri 4 Dec');
  });

  it("reads weekdays; today's own weekday means next week's", () => {
    expect([day("Saturday"), day("shanivar"), day("शनिवार")]).toEqual(["2026-12-05", "2026-12-05", "2026-12-05"]);
    expect([day("by Thursday"), day("guruvar tak"), day("गुरुवार")]).toEqual(["2026-12-10", "2026-12-10", "2026-12-10"]);
    expect(day("Gurwar 10/12 take dena")).toBe("2026-12-10");
    expect(resolveDay("guruvar tak", TODAY).note).toBe('"guruvar tak" read as next week\'s, Thu 10 Dec, because today is Thu 3 Dec');
  });

  it("reads a day of the month: this month if it's still to come, else next month", () => {
    expect([day("the 18th"), day("18 tareek"), day("18 तारीख")]).toEqual(["2026-12-18", "2026-12-18", "2026-12-18"]);
    expect(day("2nd")).toBe("2027-01-02");
    expect([day("15 Dec"), day("Jan 9")]).toEqual(["2026-12-15", "2027-01-09"]);
  });

  it("reads Indian bill dates day first; a date with its year stays that date, even if it's past", () => {
    expect([day("Payment due by: 18/12/2026"), day("18-12-26"), day("Guruvar 10/12 tak dena"), day("2 Dec 2026, 6:12 pm")]).toEqual(["2026-12-18", "2026-12-18", "2026-12-10", "2026-12-02"]);
  });

  it("never turns vague words into a date", () => {
    for (const span of ["next week", "agle hafte", "jaldi", "end of the month"]) expect(resolveDay(span, TODAY)).toMatchObject({ date: null, vague: true });
    expect(resolveDay("20 kg kaju katli", TODAY)).toEqual({ date: null, vague: false, note: null });
  });

  it("knows whether the message itself names a day", () => {
    const msg = "Namaste ji, 11 se 20 tareek ka hisaab 58,500 bana hai. 20 ko payment kar dena.";
    expect(dayNamedIn(msg, "2026-12-20", TODAY)).toBe(true);
    expect(dayNamedIn(msg, "2026-12-18", TODAY)).toBe(false);
    expect(dayNamedIn("guruvar tak bhej dena", "2026-12-10", TODAY)).toBe(true);
  });
});

describe("a suggested day for vague words (B14a)", () => {
  it("suggests the month's last day for month end, in Hinglish, English and Hindi", () => {
    for (const span of ["mahine ke end tak", "month ke aakhir mein", "end of the month", "month-end", "महीने के अंत तक"]) {
      expect(resolveDay(span, TODAY)).toMatchObject({ date: null, vague: true, suggested: "2026-12-31" });
    }
    expect(resolveDay("mahine ke end tak", TODAY).note).toBe(`"mahine ke end tak" isn't a day; suggested Thu 31 Dec`);
  });

  it("works out the month's end from the store's day, short months and leap years included", () => {
    expect(resolveDay("month end", "2027-02-10").suggested).toBe("2027-02-28");
    expect(resolveDay("month end", "2028-02-10").suggested).toBe("2028-02-29");
    expect(resolveDay("month end", "2026-12-31").suggested).toBe("2026-12-31");
  });

  it("suggests next Monday for next week", () => {
    expect([resolveDay("agle hafte", TODAY).suggested, resolveDay("next week", TODAY).suggested]).toEqual(["2026-12-07", "2026-12-07"]);
    expect(resolveDay("agle hafte", "2026-12-07").suggested).toBe("2026-12-14");
  });

  it("suggests nothing when the words point at no day", () => {
    for (const span of ["jaldi", "baad mein", "soon"]) expect(resolveDay(span, TODAY).suggested).toBeUndefined();
  });

  it("puts the suggestion in the question only when there is one", () => {
    expect(askForDay("When will Shubh Vivah Caterers pay?", resolveDay("mahine ke end", TODAY))).toBe("When will Shubh Vivah Caterers pay? Thu 31 Dec?");
    expect(askForDay("When will Shubh Vivah Caterers pay?", resolveDay("jaldi", TODAY))).toBe("When will Shubh Vivah Caterers pay?");
    expect(askForDay("When will Shubh Vivah Caterers pay?", resolveDay("", TODAY))).toBe("When will Shubh Vivah Caterers pay?");
  });
});

describe("relative days and month ends from the message's own day (B14)", () => {
  it("month end follows the reference day: December, short February and leap February", () => {
    expect(resolveDay("mahine ke end tak", "2026-12-03")).toMatchObject({ date: null, vague: true, suggested: "2026-12-31" });
    expect(resolveDay("is mahine ke end tak", "2026-12-03")).toMatchObject({ date: null, vague: true, suggested: "2026-12-31" });
    expect(resolveDay("mahine ke aakhir mein", "2026-02-10").suggested).toBe("2026-02-28");
    expect(resolveDay("month end", "2026-02-10").suggested).toBe("2026-02-28");
    expect(resolveDay("month end", "2028-02-10").suggested).toBe("2028-02-29");
  });

  it("next month end is the month after the reference month, over the year turn", () => {
    expect(resolveDay("agle mahine ke end tak", "2026-12-03")).toMatchObject({ date: null, vague: true, suggested: "2027-01-31" });
    expect(resolveDay("next month end", "2026-12-03").suggested).toBe("2027-01-31");
    expect(resolveDay("agle month ke end", "2026-12-03").suggested).toBe("2027-01-31");
    expect(resolveDay("agle mahine ke end tak", "2026-11-05").suggested).toBe("2026-12-31");
  });

  it("counts N days from the reference day: digits and number words, Hinglish and English", () => {
    expect(day("3 din baad")).toBe("2026-12-06");
    expect(day("in 3 days")).toBe("2026-12-06");
    expect(day("3 days later")).toBe("2026-12-06");
    expect(day("do din baad")).toBe("2026-12-05");
    expect(resolveDay("3 din baad de dena", TODAY).note).toBe('"3 din baad de dena" read as Sun 6 Dec');
  });

  it("N din aur counts only from a known deadline, and never guesses today", () => {
    expect(resolveDay("do din aur de do", TODAY, "2026-12-10")).toMatchObject({ date: "2026-12-12", vague: false });
    expect(resolveDay("2 more days", TODAY, "2026-12-10").date).toBe("2026-12-12");
    const noBase = resolveDay("do din aur", TODAY);
    expect(noBase).toMatchObject({ date: null, vague: true });
    expect(noBase.suggested).toBeUndefined();
    expect(noBase.note).toContain("needs the original deadline");
  });

  it("agle <weekday> is the next one; is <weekday> is this week's, today included", () => {
    expect(day("agle Monday")).toBe("2026-12-07");
    expect(day("is Monday")).toBe("2026-12-07");
    expect(resolveDay("is Monday", "2026-12-07")).toMatchObject({ date: "2026-12-07", vague: false });
    expect(resolveDay("is Monday", "2026-12-07").note).toBe('"is Monday" read as today, Mon 7 Dec');
    expect(day("this Saturday")).toBe("2026-12-05");
  });

  it("is hafte ke end suggests the coming Saturday, and asks instead of deciding", () => {
    expect(resolveDay("is hafte ke end tak", TODAY)).toMatchObject({ date: null, vague: true, suggested: "2026-12-05" });
    expect(resolveDay("is hafte ke end tak", "2026-12-06").suggested).toBe("2026-12-12");
    expect(resolveDay("is hafte ke end tak", TODAY).note).toBe(`"is hafte ke end tak" isn't a day; suggested Sat 5 Dec`);
  });
});
