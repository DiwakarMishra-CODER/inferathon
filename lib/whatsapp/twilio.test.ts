import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { digitsOf, downloadTwilioMedia, sendTwilioText, twilioArrival, twilioSignatureOk } from "./twilio";

// Plainly fake, so secret scanners don't mistake it for a real auth token.
const TOKEN = "f".repeat(32);
const URL_ = "https://tmrw-inferathon.vercel.app/api/whatsapp/twilio";
const sign = (url: string, p: Record<string, string>) =>
  createHmac("sha1", TOKEN).update(url + Object.keys(p).sort().map((k) => k + p[k]).join("")).digest("base64");

const text = { MessageSid: "SM1", From: "whatsapp:+919876543210", To: "whatsapp:+14155238886", Body: "Lakshmi ji doodh ka bill 62k ho gaya hai", NumMedia: "0" };

describe("Twilio's signature", () => {
  it("accepts Twilio's signature of this URL and these fields, in any order", () => {
    expect(twilioSignatureOk(URL_, text, sign(URL_, text), TOKEN)).toBe(true);
  });
  it("refuses a changed field, another URL, a missing header or the wrong key", () => {
    expect(twilioSignatureOk(URL_, { ...text, Body: "paid" }, sign(URL_, text), TOKEN)).toBe(false);
    expect(twilioSignatureOk(URL_ + "x", text, sign(URL_, text), TOKEN)).toBe(false);
    expect(twilioSignatureOk(URL_, text, null, TOKEN)).toBe(false);
    expect(twilioSignatureOk(URL_, text, sign(URL_, text), "e".repeat(32))).toBe(false);
  });
});

describe("a Twilio message becomes the same arrival as Meta's", () => {
  it("a text: digits-only sender, the sandbox number to reply from", () => {
    expect(twilioArrival(text)).toEqual({ id: "SM1", from: "919876543210", kind: "TEXT", text: "Lakshmi ji doodh ka bill 62k ho gaya hai", media: null, type: "text", phoneNumberId: "whatsapp:+14155238886" });
  });
  it("a voice note and a photo, with its caption", () => {
    const voice = twilioArrival({ ...text, Body: "", NumMedia: "1", MediaUrl0: "https://api.twilio.com/2010-04-01/Accounts/AC1/Messages/MM1/Media/ME1", MediaContentType0: "audio/ogg" });
    expect(voice).toMatchObject({ kind: "VOICE", text: null, media: { mimeType: "audio/ogg" } });
    const photo = twilioArrival({ ...text, Body: "bill", NumMedia: "1", MediaUrl0: "https://api.twilio.com/x", MediaContentType0: "image/jpeg" });
    expect(photo).toMatchObject({ kind: "PHOTO", text: "bill" });
  });
  it("ignores anything that isn't an incoming WhatsApp message", () => {
    expect(twilioArrival({ ...text, From: "+919876543210" })).toBeNull();
    expect(twilioArrival({ ...text, Body: "" })).toBeNull();
    expect(twilioArrival({ From: "whatsapp:+91" })).toBeNull();
  });
  it("keeps only the digits of an address", () => {
    expect(digitsOf("whatsapp:+91 98765-43210")).toBe("919876543210");
  });
});

describe("Twilio's API", () => {
  it("downloads only from Twilio, with the account's keys, and caps the size", async () => {
    await expect(downloadTwilioMedia("https://evil.example/x", "AC1", TOKEN)).rejects.toThrow("didn't come from Twilio");
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/ogg; codecs=opus" } }));
    const file = await downloadTwilioMedia("https://api.twilio.com/2010-04-01/x", "AC1", TOKEN, fetchImpl);
    expect(file).toEqual({ bytes: new Uint8Array([1, 2, 3]), mimeType: "audio/ogg" });
    expect(String((fetchImpl.mock.calls[0] as unknown[])[1] && JSON.stringify((fetchImpl.mock.calls[0] as unknown[])[1]))).toContain("Basic ");
  });
  it("sends a reply to the linked phone from the sandbox number, and never throws", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 201 }));
    expect(await sendTwilioText("AC1", TOKEN, "whatsapp:+14155238886", "919876543210", "Read it: ₹62,000 on Thu 10 Dec.", fetchImpl)).toBe(true);
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(String(init.body)).toContain("To=whatsapp%3A%2B919876543210");
    expect(await sendTwilioText("AC1", TOKEN, "whatsapp:+1", "91", "x", vi.fn(async () => { throw new Error("offline"); }))).toBe(false);
  });
});
