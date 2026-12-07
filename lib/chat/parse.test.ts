import { describe, expect, it } from "vitest";
import { parseChat } from "./parse";

/** As an Android phone in India exports it: day first, "am"/"pm" after a narrow no-break space. */
const ANDROID = [
  "03/12/26, 9:02 am - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more.",
  "03/12/26, 9:05 am - Shubh Vivah Caterers: Namaste didi",
  "03/12/26, 9:06 am - Shubh Vivah Caterers: 48k wala payment",
  "kal pakka kar denge",
  "03/12/26, 9:10 am - Chashni Sweets: Theek hai ji",
  "03/12/26, 9:11 am - Shubh Vivah Caterers: <Media omitted>",
  "04/12/26, 12:30 pm - Shubh Vivah Caterers: This message was deleted",
  "25/12/26, 12:05 am - Shubh Vivah Caterers: Merry Christmas",
].join("\n");

/** As an iPhone exports it: square brackets, seconds, a left-to-right mark before media lines. */
const IPHONE = [
  "﻿[03/12/26, 10:15:32 AM] Ghee Shakkar Traders: ‎Messages and calls are end-to-end encrypted.",
  "[03/12/26, 10:16:01 AM] Ghee Shakkar Traders: Ghee ka rate 1 Jan se ₹20 kilo badhega",
  "[03/12/26, 10:17:44 PM] Chashni Sweets: Ok",
  "‎[04/12/26, 8:00:00 AM] Ghee Shakkar Traders: ‎image omitted",
  "‎[04/12/26, 8:01:00 AM] Ghee Shakkar Traders: ‎<attached: 00000012-PHOTO-2026-12-04-08-01-00.jpg>",
].join("\r\n");

describe("an exported WhatsApp chat, split by code (B10)", () => {
  it("reads an Android export: notices skipped, a message's second line kept with it, 12 am and pm right", () => {
    const chat = parseChat(ANDROID);
    expect(chat.format).toBe("android");
    expect(chat.notices).toBe(1);
    expect(chat.participants).toEqual(["Shubh Vivah Caterers", "Chashni Sweets"]);
    expect(chat.messages[1]).toMatchObject({ sentOn: "2026-12-03", time: "09:06", sender: "Shubh Vivah Caterers", text: "48k wala payment\nkal pakka kar denge", media: false });
    expect(chat.messages[3]).toMatchObject({ media: true });
    expect(chat.messages[4]).toMatchObject({ sentOn: "2026-12-04", time: "12:30" });
    expect(chat.messages[5]).toMatchObject({ sentOn: "2026-12-25", time: "00:05" });
  });

  it("reads an iPhone export: brackets, seconds, Windows line ends and invisible marks", () => {
    const chat = parseChat(IPHONE);
    expect(chat.format).toBe("iphone");
    expect(chat.messages.map((m) => m.text)).toEqual([
      "Messages and calls are end-to-end encrypted.",
      "Ghee ka rate 1 Jan se ₹20 kilo badhega",
      "Ok",
      "image omitted",
      "<attached: 00000012-PHOTO-2026-12-04-08-01-00.jpg>",
    ]);
    expect(chat.messages[2]).toMatchObject({ time: "22:17", sender: "Chashni Sweets" });
    expect(chat.messages.slice(3).every((m) => m.media)).toBe(true);
  });

  it("reads 24-hour times and four-digit years", () => {
    const chat = parseChat("03/12/2026, 21:40 - Doodhwala Dairy: 60,000 ka bill 10 tareek tak");
    expect(chat.messages[0]).toMatchObject({ sentOn: "2026-12-03", time: "21:40", text: "60,000 ka bill 10 tareek tak" });
  });

  it("reads day first, unless a date in the file only works month first", () => {
    expect(parseChat("03/12/26, 9:00 am - A: x").messages[0]!.sentOn).toBe("2026-12-03");
    const us = parseChat("12/03/26, 9:00 am - A: x\n12/25/26, 9:00 am - A: y");
    expect(us.messages.map((m) => m.sentOn)).toEqual(["2026-12-03", "2026-12-25"]);
  });

  it("an empty or unknown file has no messages", () => {
    expect(parseChat("")).toMatchObject({ format: "unknown", messages: [], participants: [] });
    expect(parseChat("just some notes\nnot a chat").messages).toEqual([]);
  });

  it("a name with a colon in the message still splits at the first ': '", () => {
    expect(parseChat("03/12/26, 9:00 am - Raju: time: 5 baje").messages[0]).toMatchObject({ sender: "Raju", text: "time: 5 baje" });
  });
});
