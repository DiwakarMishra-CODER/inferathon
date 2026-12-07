import { describe, expect, it } from "vitest";
import { parseChat } from "./parse";
import { guessSelf, joinRuns, namesMoney, pickMessages } from "./pick";

const line = (day: number, time: string, sender: string, text: string) => `${String(day).padStart(2, "0")}/12/26, ${time} - ${sender}: ${text}`;

const CHAT = [
  line(1, "9:00 am", "Shubh Vivah Caterers", "Good morning didi"),
  line(1, "9:01 am", "Shubh Vivah Caterers", "48k ka payment"),
  line(1, "9:01 am", "Shubh Vivah Caterers", "kal pakka"),
  line(1, "9:05 am", "Chashni Sweets", "Theek hai, kal ka wait karenge"),
  line(1, "9:06 am", "Shubh Vivah Caterers", "👍"),
  line(2, "6:00 pm", "Shubh Vivah Caterers", "<Media omitted>"),
  line(2, "6:01 pm", "Shubh Vivah Caterers", "This message was deleted"),
  line(3, "11:00 am", "Shubh Vivah Caterers", "Sorry didi, Tuesday ko pakka de denge"),
  line(3, "11:30 am", "Shubh Vivah Caterers", "Haan ji"),
].join("\n");

describe("which chat messages the agent reads (B10)", () => {
  it("reads only messages about money, joins a run, and skips the shop's own side, media and deleted messages", () => {
    const pick = pickMessages(parseChat(CHAT), "Chashni Sweets");
    expect(pick.read.map((b) => b.text)).toEqual(["Good morning didi\n48k ka payment\nkal pakka", "Sorry didi, Tuesday ko pakka de denge\nHaan ji"]);
    expect(pick.read[0]).toMatchObject({ sentOn: "2026-12-01", time: "09:00", sender: "Shubh Vivah Caterers", count: 3 });
    expect(pick.skipped).toEqual({ own: 1, small_talk: 1, media: 1, deleted: 1, over_limit: 0 });
    expect(pick.total).toBe(9);
  });

  it("without knowing the shop's name, reads every side", () => {
    const pick = pickMessages(parseChat(CHAT), null);
    expect(pick.read.some((b) => b.sender === "Chashni Sweets")).toBe(false); // "kal ka wait" names no money
    expect(pick.skipped.own).toBe(0);
  });

  it("over the limit, reads the newest money messages and counts the rest", () => {
    const many = Array.from({ length: 12 }, (_, i) => line(i + 1, "10:00 am", i % 2 ? "Doodhwala Dairy" : "Ghee Shakkar Traders", `Bill ₹${(i + 1) * 1000}`)).join("\n");
    const pick = pickMessages(parseChat(many), null, 8);
    expect(pick.read).toHaveLength(8);
    expect(pick.read[0]!.text).toBe("Bill ₹5000");
    expect(pick.read.at(-1)!.text).toBe("Bill ₹12000");
    expect(pick.skipped.over_limit).toBe(4);
  });

  it("knows money in Hinglish, Hindi and English, and small talk when it sees it", () => {
    for (const t of ["48k", "₹1,200", "Rs 500", "60,000 ka bill", "udhaar baad mein", "UTR bhej diya", "10 litre doodh kharab tha", "next bill mein adjust kar denge", "December scheme 5% cashback", "पैसे कल भेज दूंगा", "do hazar"]) {
      expect(namesMoney(t), t).toBe(true);
    }
    for (const t of ["Good morning didi", "ok ji", "👍", "Happy Diwali", "kal milte hain", "5 baje aana"]) expect(namesMoney(t), t).toBe(false);
  });

  it("a media message breaks a run, so two thoughts aren't glued together", () => {
    const chat = parseChat([line(1, "9:00 am", "A", "48k"), line(1, "9:01 am", "A", "<Media omitted>"), line(1, "9:02 am", "A", "aur 2k")].join("\n"));
    expect(joinRuns(chat.messages).map((b) => b.text)).toEqual(["48k", "aur 2k"]);
  });
});

describe("which side of the chat is the shop (B10)", () => {
  it("the participant named like the shop, else the only one who isn't a known contact, else unknown", () => {
    expect(guessSelf(["Shubh Vivah Caterers", "Chashni Sweets"], "Chashni Sweets", ["Shubh Vivah Caterers"])).toBe("Chashni Sweets");
    expect(guessSelf(["Shubh Vivah Caterers", "Lakshmi"], "Chashni Sweets", ["Shubh Vivah Caterers"])).toBe("Lakshmi");
    expect(guessSelf(["Shubh Vivah Caterers", "Lakshmi", "Bunty"], "Chashni Sweets", ["Shubh Vivah Caterers"])).toBeNull();
    expect(guessSelf(["Lakshmi"], "Chashni Sweets", [])).toBeNull();
  });
});
