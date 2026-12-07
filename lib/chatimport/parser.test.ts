import { describe, expect, it } from "vitest";
import { ChatTooLargeError, MAX_CHAT_BYTES, MAX_CHAT_MESSAGES, parseChat } from "./parser";

describe("parseChat - Android format", () => {
  it("parses a basic Android line with a 12-hour time", () => {
    const result = parseChat("06/12/2026, 10:24 am - Ravi Sharma: Bhaiya 20 kg peda chahiye, kal de dena");
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      sender: "Ravi Sharma",
      at: "2026-12-06T10:24:00+05:30",
      body: "Bhaiya 20 kg peda chahiye, kal de dena",
      system: false,
      mediaOmitted: false,
      line: 1,
    });
    expect(result.participants).toEqual(["Ravi Sharma"]);
    expect(result.skipped).toBe(0);
    expect(result.systemCount).toBe(0);
    expect(result.mediaCount).toBe(0);
  });

  it("parses a 24-hour Android line with a two-digit year and no seconds", () => {
    const result = parseChat("6/12/26, 22:24 - Ravi Sharma: Raat ko bhej dunga");
    expect(result.messages[0]?.at).toBe("2026-12-06T22:24:00+05:30");
    expect(result.messages[0]?.body).toBe("Raat ko bhej dunga");
  });

  it("maps two-digit years 00-69 to the 2000s and 70-99 to the 1900s", () => {
    expect(parseChat("6/12/69, 10:24 - Ravi: a", { dateOrder: "DMY" }).messages[0]?.at).toBe("2069-12-06T10:24:00+05:30");
    expect(parseChat("6/12/70, 10:24 - Ravi: a", { dateOrder: "DMY" }).messages[0]?.at).toBe("1970-12-06T10:24:00+05:30");
    expect(parseChat("6/12/99, 10:24 - Ravi: a", { dateOrder: "DMY" }).messages[0]?.at).toBe("1999-12-06T10:24:00+05:30");
  });

  it("accepts dot and dash date separators", () => {
    const dotted = parseChat("06.12.2026, 10:24 am - Ravi: a", { dateOrder: "DMY" });
    expect(dotted.messages[0]?.at).toBe("2026-12-06T10:24:00+05:30");
    const dashed = parseChat("06-12-2026, 10:24 am - Ravi: a", { dateOrder: "DMY" });
    expect(dashed.messages[0]?.at).toBe("2026-12-06T10:24:00+05:30");
  });
});

describe("parseChat - iPhone format", () => {
  it("parses a basic iPhone line with seconds and AM", () => {
    const result = parseChat("[06/12/26, 10:24:30 AM] Ravi: Bhaiya payment kal bhej dunga");
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      sender: "Ravi",
      at: "2026-12-06T10:24:30+05:30",
      body: "Bhaiya payment kal bhej dunga",
      system: false,
      line: 1,
    });
  });

  it("parses iPhone lines without seconds, in 24-hour time, with a four-digit year", () => {
    const result = parseChat("[06/12/2026, 22:24] Ravi: Raat ko confirm karta hun", { dateOrder: "DMY" });
    expect(result.messages[0]?.at).toBe("2026-12-06T22:24:00+05:30");
  });

  it("maps iPhone two-digit years the same way as Android", () => {
    expect(parseChat("[06/12/99, 10:24:30 AM] Ravi: a", { dateOrder: "DMY" }).messages[0]?.at).toBe("1999-12-06T10:24:30+05:30");
    expect(parseChat("[06/12/26, 10:24:30 AM] Ravi: a", { dateOrder: "DMY" }).messages[0]?.at).toBe("2026-12-06T10:24:30+05:30");
  });
});

describe("parseChat - bodies, multiline and false splits", () => {
  it("preserves multiline bodies joined with newline", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi: Pehli line",
      "dusri line",
      "teesri line 06/12 ko call karna",
      "06/12/2026, 11:00 am - Meena: second message",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]?.body).toBe("Pehli line\ndusri line\nteesri line 06/12 ko call karna");
    expect(result.messages[0]?.line).toBe(1);
    expect(result.messages[1]?.line).toBe(4);
    expect(result.participants).toEqual(["Ravi", "Meena"]);
  });

  it("does not split on a colon inside the body", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi: Note: payment kal aayega",
      "order: 20 kg peda, time: 5 baje",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.sender).toBe("Ravi");
    expect(result.messages[0]?.body).toBe("Note: payment kal aayega\norder: 20 kg peda, time: 5 baje");
  });

  it("does not split on a date-like string inside the body", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi: Delivery 25/12/2026 se pehle chahiye",
      "yaad rakhna 06/12 ko phone karna",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.body).toBe("Delivery 25/12/2026 se pehle chahiye\nyaad rakhna 06/12 ko phone karna");
  });

  it("keeps senders with punctuation and phone-number senders intact", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi S.: Namaste bhaiya",
      "06/12/2026, 10:25 am - +91 98290 12345: Payment bhej diya hai",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.participants).toEqual(["Ravi S.", "+91 98290 12345"]);
    expect(result.messages[1]?.sender).toBe("+91 98290 12345");
  });

  it("preserves a Hindi/Devanagari body exactly", () => {
    const result = parseChat("06/12/2026, 10:24 am - रवि शर्मा: कल ₹5,000 भेज देना", { dateOrder: "DMY" });
    expect(result.messages[0]?.sender).toBe("रवि शर्मा");
    expect(result.messages[0]?.body).toBe("कल ₹5,000 भेज देना");
  });

  it("strips BOM and left-to-right marks around tokens", () => {
    const text = "﻿06/12/2026, 10:24 am - ‎Ravi Sharma: ‎Kal payment bhej dena";
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.sender).toBe("Ravi Sharma");
    expect(result.messages[0]?.body).toBe("Kal payment bhej dena");
  });
});

describe("parseChat - system lines and media placeholders", () => {
  it("marks Android lines without a sender as system messages", () => {
    const text = [
      "06/12/2026, 10:24 am - Messages and calls are end-to-end encrypted. No one outside of this chat can read or listen to them.",
      "06/12/2026, 10:25 am - Ravi created group \"Shaadi orders\"",
      "06/12/2026, 10:26 am - Ravi: hello bhaiya",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages).toHaveLength(3);
    expect(result.messages[0]).toMatchObject({ sender: "", system: true });
    expect(result.messages[1]).toMatchObject({ sender: "", system: true });
    expect(result.messages[2]).toMatchObject({ sender: "Ravi", system: false });
    expect(result.systemCount).toBe(2);
    expect(result.participants).toEqual(["Ravi"]);
  });

  it("marks iPhone bracketed lines without a sender as system messages", () => {
    const result = parseChat("[06/12/26, 10:24:30 AM] Messages and calls are end-to-end encrypted.", { dateOrder: "DMY" });
    expect(result.messages[0]).toMatchObject({ sender: "", system: true });
    expect(result.systemCount).toBe(1);
    expect(result.participants).toEqual([]);
  });

  it("flags media omitted, attachments and deleted placeholders but keeps the row", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi: <Media omitted>",
      "06/12/2026, 10:25 am - Ravi: <attached: IMG-20261206.jpg>",
      "06/12/2026, 10:26 am - Ravi: This message was deleted",
      "06/12/2026, 10:27 am - Ravi: यह मैसेज हटा दिया गया",
      "06/12/2026, 10:28 am - Ravi: asal wala sandesh",
    ].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.messages.map((m) => m.mediaOmitted)).toEqual([true, true, true, true, false]);
    expect(result.mediaCount).toBe(4);
    expect(result.messages.map((m) => m.sender)).toEqual(["Ravi", "Ravi", "Ravi", "Ravi", "Ravi"]);
    expect(result.messages[0]?.body).toBe("<Media omitted>");
  });
});

describe("parseChat - date order detection", () => {
  it("is ambiguous when every date fits both DMY and MDY, and assumes DMY", () => {
    const text = [
      "06/12/2026, 10:24 am - Ravi: pehla",
      "07/12/2026, 10:24 am - Ravi: dusra",
    ].join("\n");
    const result = parseChat(text);
    expect(result.ambiguous).toBe(true);
    expect(result.dateOrder).toBe("DMY");
    expect(result.messages.map((m) => m.at.slice(0, 10))).toEqual(["2026-12-06", "2026-12-07"]);
  });

  it("honours an explicit MDY dateOrder and is then not ambiguous", () => {
    const result = parseChat("06/12/2026, 10:24 am - Ravi: pehla", { dateOrder: "MDY" });
    expect(result.ambiguous).toBe(false);
    expect(result.dateOrder).toBe("MDY");
    expect(result.messages[0]?.at).toBe("2026-06-12T10:24:00+05:30");
  });

  it("detects certain DMY from a first field over 12", () => {
    const result = parseChat("25/12/2026, 10:24 am - Ravi: pehla");
    expect(result.dateOrder).toBe("DMY");
    expect(result.ambiguous).toBe(false);
    expect(result.messages[0]?.at).toBe("2026-12-25T10:24:00+05:30");
  });

  it("detects certain MDY from a second field over 12", () => {
    const result = parseChat("12/25/2026, 10:24 am - Ravi: pehla");
    expect(result.dateOrder).toBe("MDY");
    expect(result.ambiguous).toBe(false);
    expect(result.messages[0]?.at).toBe("2026-12-25T10:24:00+05:30");
  });
});

describe("parseChat - empty, garbage and caps", () => {
  it("returns an empty result for empty text", () => {
    const result = parseChat("");
    expect(result.messages).toEqual([]);
    expect(result.participants).toEqual([]);
    expect(result.ambiguous).toBe(false);
    expect(result.skipped).toBe(0);
    expect(result.systemCount).toBe(0);
    expect(result.mediaCount).toBe(0);
  });

  it("counts non-empty lines before the first header as skipped", () => {
    const text = ["garbage line one", "another junk line", "", "06/12/2026, 10:24 am - Ravi: asal sandesh"].join("\n");
    const result = parseChat(text, { dateOrder: "DMY" });
    expect(result.skipped).toBe(2);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.line).toBe(4);
  });

  it("throws ChatTooLargeError beyond the byte cap", () => {
    const huge = "x".repeat(MAX_CHAT_BYTES + 1);
    expect(() => parseChat(huge)).toThrow(ChatTooLargeError);
  });

  it("throws ChatTooLargeError beyond the message cap", () => {
    const lines = Array.from({ length: MAX_CHAT_MESSAGES + 1 }, (_, i) => `06/12/2026, 10:24 am - Ravi: sandesh ${i}`);
    expect(() => parseChat(lines.join("\n"), { dateOrder: "DMY" })).toThrow(ChatTooLargeError);
  });
});
