import { describe, expect, it } from "vitest";
import { dayNamedIn, resolveDay } from "./dates";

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
