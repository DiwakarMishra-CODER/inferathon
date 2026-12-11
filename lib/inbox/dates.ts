import type { IsoDate } from "@/types";
import { parseStatementDate } from "@/lib/finance";
import { addDays, formatDay, isIsoDate, weekdayIndex } from "@/lib/shared/dates";
import { normalizeDigits } from "./numbers";

/**
 * A day as people write it in a shop's messages, worked out by code from the day the message arrived:
 * "kal" / "tomorrow" / "कल", "parso", "aaj", weekday names in English, Hinglish and Hindi ("guruvar", "गुरुवार"),
 * "18th", "18 tareek", "15 Dec". Vague words ("agle hafte", "next week", "jaldi") are never turned into a date.
 *
 * "Kal" means both yesterday and tomorrow in Hindi; in a message about paying or sending something it means tomorrow,
 * and the note says so. A weekday that is also today ("guruvar" on a Thursday) means next week's, and the note says so.
 *
 * Relative offsets are worked out by code too: "3 din baad" / "in 3 days" from the reference day, and "do din aur" /
 * "2 more days" only from an existing due date (`base`) when one is known: without one it stays a question, because
 * there is no deadline in the words to add days to. The reference day is the day the message was sent (the caller
 * passes it as `today`), so an imported November message's "mahine ke end" suggests 30 November, never December's end.
 */

export interface ResolvedDay {
  date: IsoDate | null;
  /** The words were too vague for a date ("next week"): ask instead. */
  vague: boolean;
  /** How it was read, shown in the agent's work panel. */
  note: string | null;
  /**
   * For a vague phrase that still points at a day ("mahine ke end", "next week"): the day code suggests, asked as a
   * question ("Thu 31 Dec?"), never used as the date until the owner says so.
   */
  suggested?: IsoDate;
}

const WEEKDAYS: string[][] = [
  ["sunday", "sun", "ravivar", "raviwar", "itvaar", "itwar", "रविवार", "इतवार"],
  ["monday", "mon", "somvar", "somwar", "somvaar", "सोमवार"],
  ["tuesday", "tue", "tues", "mangalvar", "mangalwar", "mangalvaar", "मंगलवार"],
  ["wednesday", "wed", "budhvar", "budhwar", "budhvaar", "बुधवार"],
  ["thursday", "thu", "thurs", "guruvar", "guruwar", "guruvaar", "gurwar", "gurvar", "brihaspativar", "गुरुवार", "बृहस्पतिवार"],
  ["friday", "fri", "shukravar", "shukrawar", "shukravaar", "शुक्रवार"],
  ["saturday", "sat", "shanivar", "shaniwar", "shanivaar", "शनिवार"],
];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const VAGUE = /\b(?:next week|this week|agle hafte|agle hafta|is hafte|jaldi|soon|sometime|kabhi|later|baad mein|baad me|end of (?:the )?month|end of (?:the )?next month|end of (?:this|is) (?:week|hafte|hafta)|(?:mahine|month) ke (?:end|aakhir|akhir)|month end|month-end)\b|अगले हफ्ते|जल्दी|महीने के (?:अंत|आखिर)|अगले\s+महीने\s+के\s+(?:अंत|आखिर)/i;
const MONTH_END = /\b(?:end of (?:the )?month|(?:mahine|month) ke (?:end|aakhir|akhir)|month end|month-end)\b|महीने के (?:अंत|आखिर)/i;
const NEXT_MONTH_END = /\b(?:agle|next)\s+(?:mahine|mahina|month)\s+(?:ke\s+)?(?:end|aakhir|akhir)\b|\bend\s+of\s+(?:the\s+)?next\s+month\b|अगले\s+महीने\s+के\s+(?:अंत|आखिर)/i;
const THIS_WEEK_END = /\b(?:is|this)\s+(?:hafte|hafta|week)\s+(?:ke\s+)?end\b|\bend\s+of\s+(?:this|is)\s+(?:week|hafte|hafta)\b|इस\s+हफ्ते\s+के\s+(?:अंत|आखिर)/i;
const NEXT_WEEK = /\b(?:next week|agle hafte|agle hafta)\b|अगले हफ्ते/i;
const TODAY = /\b(?:today|aaj|tonight)\b|आज/i;
const TOMORROW = /\b(?:tomorrow|kal)\b|कल/i;
const DAY_AFTER = /\b(?:day after tomorrow|parso|parson|parsoon)\b|परसों/i;

function words(text: string): string[] {
  return normalizeDigits(text)
    .toLowerCase()
    .split(/[\s,.;:!?()"'“”‘’/-]+/)
    .filter(Boolean);
}

/** The next date with this weekday after `today`; today's own weekday means a week from today. */
function nextWeekday(today: IsoDate, weekday: number): IsoDate {
  const ahead = (weekday - weekdayIndex(today) + 7) % 7 || 7;
  return addDays(today, ahead);
}

/** The coming date with this weekday this week; today's own weekday is today ("is Monday" on a Monday). */
function comingWeekday(today: IsoDate, weekday: number): IsoDate {
  return addDays(today, (weekday - weekdayIndex(today) + 7) % 7);
}

/** Number words for day offsets ("do din", "दो दिन बाद"): digits arrive already normalised to ASCII. */
const DAY_COUNT_WORDS: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, baarah: 12, pandrah: 15, bees: 20, tees: 30,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "ग्यारह": 11, "बारह": 12, "पंद्रह": 15, "बीस": 20, "तीस": 30,
};

function dayCount(token: string | undefined): number | null {
  if (!token) return null;
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    return n >= 1 && n <= 365 ? n : null;
  }
  return DAY_COUNT_WORDS[token.toLowerCase()] ?? null;
}

const isDayUnit = (token: string | undefined) => token === "din" || token === "dinon" || token === "day" || token === "days";

type DayOffset = { days: number; kind: "after" | "more" };

/**
 * "3 din baad" / "in 3 days" / "3 days later" counts from the reference day; "do din aur" / "2 more days" counts from
 * an existing deadline (`base` in `resolveDay`), so it is kept apart here.
 */
function dayOffset(tokens: string[]): DayOffset | null {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === "in") {
      const n = dayCount(tokens[i + 1]);
      if (n !== null && isDayUnit(tokens[i + 2])) return { days: n, kind: "after" };
    }
    const n = dayCount(tokens[i]);
    if (n === null) continue;
    if (tokens[i + 1] === "more" && isDayUnit(tokens[i + 2])) return { days: n, kind: "more" };
    if (!isDayUnit(tokens[i + 1])) continue;
    const next = tokens[i + 2];
    if (next === "baad") return { days: n, kind: "after" };
    if (next === "ke" && tokens[i + 3] === "baad") return { days: n, kind: "after" };
    if (next === "aur") return { days: n, kind: "more" };
    if (next === "later") return { days: n, kind: "after" };
    if (next === "more") return { days: n, kind: "more" };
  }
  return null;
}

/** Day `day` of this month if it's still to come (or today), otherwise of next month. */
function nextDayOfMonth(today: IsoDate, day: number, month?: number): IsoDate | null {
  const year = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (month !== undefined) {
    for (const y of [year, year + 1]) {
      const date = `${y}-${pad(month + 1)}-${pad(day)}`;
      if (isIsoDate(date) && date >= today) return date;
    }
    return null;
  }
  const thisMonth = Number(today.slice(5, 7));
  for (let offset = 0; offset < 3; offset++) {
    const m = ((thisMonth - 1 + offset) % 12) + 1;
    const y = year + Math.floor((thisMonth - 1 + offset) / 12);
    const date = `${y}-${pad(m)}-${pad(day)}`;
    if (isIsoDate(date) && date >= today) return date;
  }
  return null;
}

/**
 * Whether the message itself names this day: code reads the same day from it, or the day's number is in it ("18 ki
 * jagah 22 tareek" names both the 18th and the 22nd). A day read from the English is used only if the message
 * names it too: the English step has turned "20 tareek" into "the 18th".
 */
export function dayNamedIn(text: string, date: IsoDate, today: IsoDate): boolean {
  if (resolveDay(text, today).date === date) return true;
  const day = Number(date.slice(8, 10));
  return normalizeDigits(text)
    .split(/\D+/)
    .some((t) => t.length > 0 && t.length <= 2 && Number(t) === day);
}

/** The last day of `today`'s month. */
function monthEnd(today: IsoDate): IsoDate {
  let day = today;
  while (addDays(day, 1).slice(5, 7) === today.slice(5, 7)) day = addDays(day, 1);
  return day;
}

/** The last day of the month after `today`'s month (December rolls into January; leap Februaries included). */
function nextMonthEnd(today: IsoDate): IsoDate {
  return monthEnd(addDays(monthEnd(today), 1));
}

/** The Saturday of this week; on a Saturday or Sunday the coming Saturday is next week's ("is hafte ke end"). */
function saturdayOfThisWeek(today: IsoDate): IsoDate {
  const ahead = (6 - weekdayIndex(today) + 7) % 7 || 7;
  return addDays(today, ahead);
}

/** The day code suggests for a vague phrase, or nothing when the words point at no day ("jaldi", "baad mein"). */
function suggestFor(text: string, today: IsoDate): IsoDate | undefined {
  // Next month's end first: "agle mahine ke end" also matches the generic month-end words, but points a month later.
  if (NEXT_MONTH_END.test(text)) return nextMonthEnd(today);
  if (MONTH_END.test(text)) return monthEnd(today);
  if (THIS_WEEK_END.test(text)) return saturdayOfThisWeek(today);
  if (NEXT_WEEK.test(text)) return nextWeekday(today, 1);
  return undefined;
}

/** A question for a missing day, with code's suggestion when the words pointed at one: "When will X pay? Thu 31 Dec?" */
export function askForDay(question: string, day: Pick<ResolvedDay, "vague" | "suggested">): string {
  return day.vague && day.suggested ? `${question} ${formatDay(day.suggested)}?` : question;
}

export function resolveDay(span: string, today: IsoDate, base?: IsoDate): ResolvedDay {
  const text = normalizeDigits(span).trim();
  if (!text) return { date: null, vague: false, note: null };
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (iso && isIsoDate(iso[1]!)) return { date: iso[1]!, vague: false, note: null };
  const tokens = words(text);
  // Offsets before the vague words: "3 din baad" is a day, though "baad mein" alone is not, and "3 days later"
  // carries "later". "N din aur" counts only from a known deadline (`base`); without one it is a question.
  const offset = dayOffset(tokens);
  if (offset?.kind === "more") {
    if (base && isIsoDate(base)) {
      const date = addDays(base, offset.days);
      return { date, vague: false, note: `"${span}" read as ${offset.days} days after ${formatDay(base)}, ${formatDay(date)}` };
    }
    return { date: null, vague: true, note: `"${span}" needs the original deadline: ${offset.days} more days from when?` };
  }
  if (offset?.kind === "after") {
    const date = addDays(today, offset.days);
    return { date, vague: false, note: `"${span}" read as ${formatDay(date)}` };
  }
  if (VAGUE.test(text)) {
    const suggested = suggestFor(text, today);
    const note = suggested ? `"${span}" isn't a day; suggested ${formatDay(suggested)}` : `"${span}" isn't a day`;
    return suggested ? { date: null, vague: true, note, suggested } : { date: null, vague: true, note };
  }
  if (DAY_AFTER.test(text)) return { date: addDays(today, 2), vague: false, note: `"${span}" read as ${formatDay(addDays(today, 2))}` };
  if (TOMORROW.test(text)) {
    const kal = /\bkal\b|कल/i.test(text);
    return { date: addDays(today, 1), vague: false, note: kal ? `"kal" read as tomorrow, ${formatDay(addDays(today, 1))}` : null };
  }
  if (TODAY.test(text)) return { date: today, vague: false, note: null };

  // Day first, as Indian bills write it: "18/12/2026", "18-12-26" (that exact day, past or not); "10/12" (the next one).
  const withYear = /(?<![\d/.-])(\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2}))(?![\d/.-])/.exec(text);
  if (withYear) {
    const date = parseStatementDate(withYear[1]!);
    if (date) return { date, vague: false, note: `"${withYear[1]}" read day first, ${formatDay(date)}` };
  }
  const noYear = /(?<![\d/.-])(\d{1,2})\/(\d{1,2})(?![\d/.-])/.exec(text);
  if (noYear) {
    const day = Number(noYear[1]);
    const month = Number(noYear[2]);
    const date = month >= 1 && month <= 12 ? nextDayOfMonth(today, day, month - 1) : null;
    if (date) return { date, vague: false, note: `"${noYear[0]}" read day first, ${formatDay(date)}` };
  }

  // "2 Dec 2026": that exact day, past or not.
  for (const [i, token] of tokens.entries()) {
    const year = /^(\d{4})$/.exec(tokens[i + 2] ?? "")?.[1];
    const mon = MONTHS.findIndex((m) => (tokens[i + 1] ?? "").startsWith(m));
    if (/^\d{1,2}$/.test(token) && mon >= 0 && year) {
      const date = `${year}-${String(mon + 1).padStart(2, "0")}-${token.padStart(2, "0")}`;
      if (isIsoDate(date)) return { date, vague: false, note: null };
    }
  }
  // "18th", "18 tareek", "18 Dec", "Dec 18"
  for (const [i, token] of tokens.entries()) {
    const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(token);
    if (!m) continue;
    const day = Number(m[1]);
    if (day < 1 || day > 31) continue;
    const near = [tokens[i + 1], tokens[i - 1]].map((t) => (t ? MONTHS.findIndex((mon) => t.startsWith(mon)) : -1)).find((x) => x >= 0);
    const marker = /(?:st|nd|rd|th)$/.test(token) || /^(?:tareek|tarikh|tarik|tareekh|तारीख|date)$/.test(tokens[i + 1] ?? "");
    if (near !== undefined || marker) {
      const date = nextDayOfMonth(today, day, near);
      if (date) return { date, vague: false, note: `"${span}" read as ${formatDay(date)}` };
    }
  }
  const weekdayToken = tokens.findIndex((t) => WEEKDAYS.some((names) => names.includes(t)));
  if (weekdayToken >= 0) {
    const weekday = WEEKDAYS.findIndex((names) => names.includes(tokens[weekdayToken]!));
    const before = tokens[weekdayToken - 1] ?? "";
    // "is Monday" / "this Monday" is the coming one this week (today, when today is that weekday); "agle Monday"
    // and a bare weekday name keep the next-week reading below.
    if (before === "is" || before === "this" || before === "इस") {
      const date = comingWeekday(today, weekday);
      return { date, vague: false, note: date === today ? `"${span}" read as today, ${formatDay(date)}` : `"${span}" read as ${formatDay(date)}` };
    }
    const date = nextWeekday(today, weekday);
    const sameDay = weekdayIndex(today) === weekday;
    return { date, vague: false, note: sameDay ? `"${span}" read as next week's, ${formatDay(date)}, because today is ${formatDay(today)}` : `"${span}" read as ${formatDay(date)}` };
  }
  return { date: null, vague: false, note: null };
}
