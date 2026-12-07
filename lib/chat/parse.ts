import type { IsoDate } from "@/types";
import { isIsoDate } from "@/lib/shared/dates";

/**
 * B10: an exported WhatsApp chat (.txt), split into messages by code. No model reads the file: only the messages that
 * could change the shop's money go on to the inbox agent (see worthReading), which keeps SIE calls few.
 *
 * The two export formats:
 *   Android  "03/12/26, 10:15 am - Shubh Vivah Caterers: kal pakka de denge"
 *            "03/12/2026, 22:15 - Shubh Vivah Caterers: kal pakka de denge"
 *   iPhone   "[03/12/26, 10:15:32 AM] Shubh Vivah Caterers: kal pakka de denge"
 * A line without a timestamp continues the message above it. Lines with a timestamp but no "Name:" are WhatsApp's own
 * notices ("Messages and calls are end-to-end encrypted"). Indian phones write the day first; a file is read month
 * first only when one of its dates can't be day first (a "month" over 12).
 */

export interface ChatMessage {
  /** Position in the file, from 0. */
  index: number;
  sentOn: IsoDate;
  /** "10:15", 24-hour. */
  time: string;
  sender: string;
  text: string;
  /** A photo, voice note or file that the export left out ("<Media omitted>", "audio omitted"). */
  media: boolean;
}

export interface ParsedChat {
  format: "android" | "iphone" | "unknown";
  messages: ChatMessage[];
  /** Everyone who wrote at least one message, in order of first message. */
  participants: string[];
  /** WhatsApp's own notices, skipped. */
  notices: number;
}

/** The largest export read: about 20,000 lines of chat. */
export const MAX_CHAT_BYTES = 1024 * 1024;

// Invisible marks WhatsApp puts in exports: left-to-right mark, narrow no-break space before "am", BOM.
const INVISIBLE = /[‎‏‪-‮﻿]/g;
const SPACES = /[   ]/g;

const ANDROID = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),? (\d{1,2}):(\d{2})(?::\d{2})? ?([ap]\.? ?m\.?)? - (.*)$/i;
const IPHONE = /^\[(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),? (\d{1,2}):(\d{2})(?::\d{2})? ?([ap]\.? ?m\.?)?\] (.*)$/i;
const MEDIA = /^(?:<media omitted>|<attached: [^>]+>|(?:image|audio|video|sticker|document|gif|contact card) omitted|.+ \(file attached\)|null)$/i;

interface Head {
  a: number;
  b: number;
  year: number;
  hour: number;
  minute: number;
  rest: string;
}

function headOf(line: string): { head: Head; format: "android" | "iphone" } | null {
  for (const [format, re] of [["iphone", IPHONE], ["android", ANDROID]] as const) {
    const m = re.exec(line);
    if (!m) continue;
    let hour = Number(m[4]);
    const ampm = m[6]?.toLowerCase().replace(/[.\s]/g, "");
    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    const y = Number(m[3]);
    return { format, head: { a: Number(m[1]), b: Number(m[2]), year: y < 100 ? 2000 + y : y, hour, minute: Number(m[5]), rest: m[7]! } };
  }
  return null;
}

function isoOf(year: number, month: number, day: number): IsoDate | null {
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isIsoDate(date) ? date : null;
}

/** Splits "Name: text" at the first ": ". WhatsApp's notices have no sender. */
function senderOf(rest: string): { sender: string; text: string } | null {
  const at = rest.indexOf(": ");
  if (at <= 0 || at > 80) return rest.endsWith(":") && rest.length < 82 ? { sender: rest.slice(0, -1), text: "" } : null;
  return { sender: rest.slice(0, at).trim(), text: rest.slice(at + 2) };
}

export function parseChat(raw: string): ParsedChat {
  const lines = raw.replace(INVISIBLE, "").replace(SPACES, " ").split(/\r?\n/);
  const heads = lines.map(headOf);
  // Day first unless some date only works month first ("12/25/26") and none only works day first ("25/12/26").
  const readMonthFirst = heads.some((h) => h && h.head.b > 12) && !heads.some((h) => h && h.head.a > 12);
  const counts = { android: 0, iphone: 0 };
  const messages: ChatMessage[] = [];
  const participants: string[] = [];
  let notices = 0;
  let current: ChatMessage | null = null;
  let inNotice = false;

  for (const [i, line] of lines.entries()) {
    const found = heads[i];
    if (!found) {
      if (current && !inNotice) current.text = current.text ? `${current.text}\n${line}` : line;
      continue;
    }
    counts[found.format] += 1;
    const { head } = found;
    const sentOn = readMonthFirst ? isoOf(head.year, head.a, head.b) : isoOf(head.year, head.b, head.a);
    const who = senderOf(head.rest);
    if (!sentOn || !who) {
      notices += 1;
      current = null;
      inNotice = true;
      continue;
    }
    inNotice = false;
    current = { index: messages.length, sentOn, time: `${String(head.hour).padStart(2, "0")}:${String(head.minute).padStart(2, "0")}`, sender: who.sender, text: who.text, media: false };
    messages.push(current);
    if (!participants.includes(who.sender)) participants.push(who.sender);
  }
  for (const m of messages) {
    m.text = m.text.trim();
    m.media = MEDIA.test(m.text);
  }
  const format = counts.android + counts.iphone === 0 ? "unknown" : counts.iphone > counts.android ? "iphone" : "android";
  return { format, messages, participants, notices };
}
