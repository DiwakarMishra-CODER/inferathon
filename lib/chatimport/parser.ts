/**
 * lib/chatimport/parser: deterministic parser for WhatsApp exported chats
 * (`_chat.txt` from Android and iPhone), B10.
 *
 * Pure code, no AI, no clock, no locale: every amount/day decision downstream
 * starts from the exact lines here. Android and iPhone headers are recognised
 * only at the start of a line and only as a full header (date, time, then the
 * platform separator); a ": " or a date-like string inside a message body
 * therefore never splits a message. Anything else appends to the current
 * message body with "\n" (multi-line messages preserved), or counts as
 * skipped when it appears before the first header.
 *
 * Dates: DMY/MDY is detected from the headers themselves (a first field > 12
 * can only be DMY, a second field > 12 can only be MDY). When every date fits
 * both orders the result is marked ambiguous and DMY is assumed unless the
 * caller passes `dateOrder`. Output timestamps are always Asia/Kolkata
 * (`+05:30`) formatted by hand - no Intl, no host time zone.
 */

export interface ChatMessage {
  sender: string; // "" for system messages
  at: string; // ISO datetime with +05:30 offset, e.g. "2026-12-06T10:24:00+05:30"
  body: string; // original text preserved (multiline joined with \n)
  system: boolean;
  mediaOmitted: boolean; // <Media omitted>, attachments, deleted placeholders (body still preserved)
  line: number; // 1-based source line where the message starts
}

export interface ParseResult {
  messages: ChatMessage[];
  participants: string[]; // unique non-system senders, first-seen order
  dateOrder: "DMY" | "MDY"; // detected or assumed
  ambiguous: boolean; // true when every date fits both DMY and MDY and no opts.dateOrder given
  warnings: string[];
  systemCount: number;
  mediaCount: number;
  skipped: number; // non-empty lines that belonged to no message (content before first header etc.)
}

/** Hard caps: beyond these the API layer should answer 413, never a silent truncation. */
export const MAX_CHAT_MESSAGES = 5000;
export const MAX_CHAT_BYTES = 3 * 1024 * 1024;

export class ChatTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatTooLargeError";
  }
}

/**
 * Invisible marks WhatsApp sprinkles around tokens (LRM/RLM, bidi controls,
 * BOM). They carry no meaning for parsing or for the inbox agent, so they are
 * stripped from every line before matching; the visible text is preserved.
 */
const INVISIBLE_MARKS = /[\u200E\u200F\u202A-\u202E\uFEFF]/g;
const NON_BREAKING_SPACE = /\u00A0/g;

function normaliseLine(raw: string): string {
  return raw.replace(INVISIBLE_MARKS, "").replace(NON_BREAKING_SPACE, " ");
}

/**
 * Media / deleted placeholders. The message row is kept (sender and time are
 * real evidence); only `mediaOmitted` flags that there is no readable body.
 * Covers English exports plus the common Hindi phrasings.
 */
const MEDIA_BODIES = new Set([
  "<media omitted>",
  "this message was deleted",
  "यह संदेश हटा दिया गया",
  "यह संदेश हटा दिया गया था",
  "यह मैसेज हटा दिया गया",
  "यह मैसेज हटा दिया गया था",
]);

function isMediaBody(body: string): boolean {
  const trimmed = body.trim();
  if (MEDIA_BODIES.has(trimmed.toLowerCase())) return true;
  // "<Media omitted>", "<attached: photo.jpg>", "<Document omitted>" etc.
  return /^<[^>\n]*(?:omitted|attached)[^>\n]*>$/i.test(trimmed);
}

const DATE_PART = String.raw`(\d{1,2})([/.\-])(\d{1,2})\2(\d{2,4})`;
const TIME_PART = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?`;

/** Android: `06/12/2026, 10:24 am - Ravi Sharma: ...` (comma and seconds optional, 24h allowed). */
const ANDROID_HEADER = new RegExp(String.raw`^${DATE_PART}\s*,?\s*${TIME_PART}\s*-\s*(.*)$`);
/** iPhone: `[06/12/26, 10:24:30 AM] Ravi: ...` (seconds optional, 24h and 4-digit years allowed). */
const IPHONE_HEADER = new RegExp(String.raw`^\[${DATE_PART}\s*,?\s*${TIME_PART}\]\s*(.*)$`);

interface HeaderMatch {
  first: number;
  second: number;
  yearRaw: string;
  hour: number;
  minute: number;
  secondOfMinute: number;
  ampm: string | null;
  rest: string;
}

function matchHeader(line: string): HeaderMatch | null {
  const m = ANDROID_HEADER.exec(line) ?? IPHONE_HEADER.exec(line);
  if (!m) return null;
  const hour = Number(m[5]);
  const minute = Number(m[6]);
  const ampm = m[8] ? m[8].toUpperCase() : null;
  if (minute > 59) return null;
  if (m[7] !== undefined && Number(m[7]) > 59) return null;
  if (ampm ? hour < 1 || hour > 12 : hour > 23) return null;
  return {
    first: Number(m[1]),
    second: Number(m[3]),
    yearRaw: m[4] ?? "",
    hour,
    minute,
    secondOfMinute: m[7] !== undefined ? Number(m[7]) : 0,
    ampm,
    rest: m[9] ?? "",
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toIsoTimestamp(h: HeaderMatch, order: "DMY" | "MDY"): { at: string; valid: boolean } {
  const day = order === "DMY" ? h.first : h.second;
  const month = order === "DMY" ? h.second : h.first;
  const yearNum = Number(h.yearRaw);
  const year = h.yearRaw.length === 4 ? yearNum : yearNum <= 69 ? 2000 + yearNum : 1900 + yearNum;
  let hour = h.hour;
  if (h.ampm === "AM") hour = hour === 12 ? 0 : hour;
  else if (h.ampm === "PM") hour = hour === 12 ? 12 : hour + 12;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  const valid = month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth;
  const at = `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(h.minute)}:${pad2(h.secondOfMinute)}+05:30`;
  return { at, valid };
}

/**
 * Split the part after the platform separator into sender and body.
 * A header with no "Name: " is a system line (encryption notice, group
 * created, "You joined ...", ...): sender "" and system true.
 */
function splitSender(rest: string): { sender: string; body: string; system: boolean } {
  const colon = rest.indexOf(": ");
  if (colon <= 0) return { sender: "", body: rest, system: true };
  return { sender: rest.slice(0, colon).trim(), body: rest.slice(colon + 2), system: false };
}

export function parseChat(text: string, opts?: { dateOrder?: "DMY" | "MDY" }): ParseResult {
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAX_CHAT_BYTES) {
    throw new ChatTooLargeError(
      `Chat export is ${byteLength} bytes; the limit is ${MAX_CHAT_BYTES} bytes. Export a shorter chat or split it and try again.`,
    );
  }

  const rawLines = text.split(/\r\n|\n|\r/);
  // A trailing newline makes split() invent one final "" line; drop exactly that.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "" && /(?:\r\n|\n|\r)$/.test(text)) {
    rawLines.pop();
  }
  const lines = rawLines.map(normaliseLine);

  // First pass: date-order detection over every real header in the file.
  let anyFirstOver12 = false;
  let anySecondOver12 = false;
  let headerCount = 0;
  for (const line of lines) {
    const h = matchHeader(line);
    if (!h) continue;
    headerCount += 1;
    if (h.first > 12) anyFirstOver12 = true;
    if (h.second > 12) anySecondOver12 = true;
  }

  let dateOrder: "DMY" | "MDY";
  let ambiguous = false;
  if (opts?.dateOrder) {
    dateOrder = opts.dateOrder;
  } else if (anyFirstOver12) {
    dateOrder = "DMY";
  } else if (anySecondOver12) {
    dateOrder = "MDY";
  } else {
    dateOrder = "DMY";
    ambiguous = headerCount > 0;
  }

  const warnings: string[] = [];
  if (ambiguous) {
    warnings.push("Every date in this export fits both DMY and MDY; assuming DMY (day first). Pass dateOrder to override.");
  }

  const messages: ChatMessage[] = [];
  const participants: string[] = [];
  const seenParticipants = new Set<string>();
  let skipped = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const h = matchHeader(line);
    if (h) {
      const { at, valid } = toIsoTimestamp(h, dateOrder);
      if (!valid) warnings.push(`Line ${i + 1}: date does not fit ${dateOrder}; kept as written (${at.slice(0, 10)}).`);
      const { sender, body, system } = splitSender(h.rest);
      messages.push({ sender, at, body, system, mediaOmitted: isMediaBody(body), line: i + 1 });
      if (!system && sender !== "" && !seenParticipants.has(sender)) {
        seenParticipants.add(sender);
        participants.push(sender);
      }
      continue;
    }
    const current = messages[messages.length - 1];
    if (current) {
      current.body = `${current.body}\n${line}`;
      current.mediaOmitted = isMediaBody(current.body);
    } else if (line.trim() !== "") {
      skipped += 1;
    }
  }

  if (messages.length > MAX_CHAT_MESSAGES) {
    throw new ChatTooLargeError(
      `Chat export has ${messages.length} messages; the limit is ${MAX_CHAT_MESSAGES}. Export a shorter chat or split it and try again.`,
    );
  }

  return {
    messages,
    participants,
    dateOrder,
    ambiguous,
    warnings,
    systemCount: messages.filter((m) => m.system).length,
    mediaCount: messages.filter((m) => m.mediaOmitted).length,
    skipped,
  };
}
