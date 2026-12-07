import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { arrivalsIn, codeAttemptIn, linkCodeIn, otherNote, signatureOk, subscriptionReply } from "./webhook";

const SECRET = "app-secret-for-tests-only";
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

/** A webhook call shaped like Meta's: one entry, one change, these messages. */
function webhook(messages: unknown[], field = "messages") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "102290129340398",
        changes: [
          {
            field,
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550100000", phone_number_id: "106540352242922" },
              contacts: [{ profile: { name: "Diwakar" }, wa_id: "919800000001" }],
              messages,
            },
          },
        ],
      },
    ],
  };
}

describe("signatureOk", () => {
  const body = JSON.stringify(webhook([]));

  it("accepts Meta's signature of exactly these bytes", () => {
    expect(signatureOk(body, sign(body), SECRET)).toBe(true);
  });

  it("refuses a missing, malformed or wrong signature, and a changed body", () => {
    expect(signatureOk(body, null, SECRET)).toBe(false);
    expect(signatureOk(body, "sha1=abc", SECRET)).toBe(false);
    expect(signatureOk(body, "sha256=zz", SECRET)).toBe(false);
    expect(signatureOk(body, sign(body, "another-secret-entirely"), SECRET)).toBe(false);
    expect(signatureOk(`${body} `, sign(body), SECRET)).toBe(false);
  });
});

describe("subscriptionReply", () => {
  const params = (q: string) => new URLSearchParams(q);

  it("echoes the challenge when the verify token matches", () => {
    expect(subscriptionReply(params("hub.mode=subscribe&hub.verify_token=tmrw-verify&hub.challenge=1158201444"), "tmrw-verify")).toBe("1158201444");
  });

  it("refuses a wrong token, another mode or an odd challenge", () => {
    expect(subscriptionReply(params("hub.mode=subscribe&hub.verify_token=guess&hub.challenge=1"), "tmrw-verify")).toBeNull();
    expect(subscriptionReply(params("hub.mode=unsubscribe&hub.verify_token=tmrw-verify&hub.challenge=1"), "tmrw-verify")).toBeNull();
    expect(subscriptionReply(params("hub.mode=subscribe&hub.verify_token=tmrw-verify&hub.challenge=<script>"), "tmrw-verify")).toBeNull();
    expect(subscriptionReply(params("hub.mode=subscribe&hub.verify_token=tmrw-verify"), "tmrw-verify")).toBeNull();
  });
});

describe("arrivalsIn", () => {
  it("reads a text, a photo with its caption and a voice note", () => {
    const arrivals = arrivalsIn(
      webhook([
        { from: "919800000001", id: "wamid.T1", timestamp: "1764750000", type: "text", text: { body: "Lakshmi ji doodh ka bill 62k ho gaya hai" } },
        { from: "919800000001", id: "wamid.P1", type: "image", image: { id: "media-photo", mime_type: "image/jpeg", caption: " Dec ka bill " } },
        { from: "919800000001", id: "wamid.V1", type: "audio", audio: { id: "media-voice", mime_type: "audio/ogg; codecs=opus", voice: true } },
      ]),
    );
    const shop = { from: "919800000001", phoneNumberId: "106540352242922" };
    expect(arrivals).toEqual([
      { ...shop, id: "wamid.T1", type: "text", kind: "TEXT", text: "Lakshmi ji doodh ka bill 62k ho gaya hai", media: null },
      { ...shop, id: "wamid.P1", type: "image", kind: "PHOTO", text: "Dec ka bill", media: { id: "media-photo", mimeType: "image/jpeg" } },
      { ...shop, id: "wamid.V1", type: "audio", kind: "VOICE", text: null, media: { id: "media-voice", mimeType: "audio/ogg; codecs=opus" } },
    ]);
  });

  it("keeps a sticker or a PDF as OTHER, and drops reactions", () => {
    const arrivals = arrivalsIn(
      webhook([
        { from: "919800000001", id: "wamid.S1", type: "sticker", sticker: { id: "s" } },
        { from: "919800000001", id: "wamid.D1", type: "document", document: { id: "d", filename: "bill.pdf" } },
        { from: "919800000001", id: "wamid.R1", type: "reaction", reaction: { message_id: "wamid.T1", emoji: "👍" } },
      ]),
    );
    expect(arrivals.map((a) => [a.id, a.kind, a.type])).toEqual([
      ["wamid.S1", "OTHER", "sticker"],
      ["wamid.D1", "OTHER", "document"],
    ]);
  });

  it("gives nothing for delivery receipts, other fields, other products or garbage", () => {
    expect(arrivalsIn({ ...webhook([]), entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.T1", status: "read" }] } }] }] })).toEqual([]);
    expect(arrivalsIn(webhook([{ from: "919800000001", id: "wamid.X", type: "text", text: { body: "hi" } }], "account_update"))).toEqual([]);
    expect(arrivalsIn({ ...webhook([]), object: "page" })).toEqual([]);
    expect(arrivalsIn(null)).toEqual([]);
    expect(arrivalsIn("not json")).toEqual([]);
  });

  it("skips one malformed message without dropping the rest", () => {
    const arrivals = arrivalsIn(
      webhook([
        { from: "not-a-number", id: "wamid.BAD", type: "text", text: { body: "?" } },
        { from: "919800000001", id: "wamid.OK", type: "text", text: { body: "theek hai" } },
      ]),
    );
    expect(arrivals.map((a) => a.id)).toEqual(["wamid.OK"]);
  });
});

describe("linkCodeIn", () => {
  it("finds the code in any case, with spaces or a full stop", () => {
    expect(linkCodeIn("tmrw K7Q2MP")).toBe("K7Q2MP");
    expect(linkCodeIn("  TMRW k7q2mp. ")).toBe("K7Q2MP");
  });

  it("ignores ordinary messages and codes with letters that are never used", () => {
    expect(linkCodeIn("tmrw ka bill kal bhejna")).toBeNull();
    expect(linkCodeIn("tmrw K7Q2M0")).toBeNull();
    expect(linkCodeIn("please tmrw K7Q2MP")).toBeNull();
    expect(linkCodeIn(null)).toBeNull();
  });
});

describe("codeAttemptIn", () => {
  it("finds the code however the keyboard changed the message", () => {
    expect(codeAttemptIn("Tomorrow k7q2mp 🙏")).toEqual({ codes: ["K7Q2MP"], explicit: true });
    expect(codeAttemptIn("Tmrw. K7Q2MP")).toEqual({ codes: ["K7Q2MP"], explicit: true });
    expect(codeAttemptIn("K7Q2MP")).toEqual({ codes: ["K7Q2MP"], explicit: false });
  });

  it("leaves ordinary messages alone", () => {
    expect(codeAttemptIn("Lakshmi ji doodh ka bill 62k ho gaya hai")).toBeNull();
    expect(codeAttemptIn("hello")).toBeNull();
    expect(codeAttemptIn("")).toBeNull();
    expect(codeAttemptIn(null)).toBeNull();
    // A six-letter word could be a code: it's tried, but only a live code links anything (receive.test.ts).
    expect(codeAttemptIn("THANKS")).toEqual({ codes: ["THANKS"], explicit: false });
  });
});

describe("otherNote", () => {
  it("says what to send instead, in plain words", () => {
    expect(otherNote("document")).toBe("A document: send a bill as a photo, and tmrw reads it.");
    expect(otherNote("location")).toBe("tmrw reads texts, voice notes and photos, not this (location).");
  });
});
