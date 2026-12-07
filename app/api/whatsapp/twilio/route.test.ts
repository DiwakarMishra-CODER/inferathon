import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Plainly fake, so secret scanners don't mistake it for a real auth token.
const TOKEN = "f".repeat(32);
const URL_ = "https://tmrw.example/api/whatsapp/twilio";
const mocks = vi.hoisted(() => ({
  config: { provider: "twilio", authToken: "f".repeat(32) } as Record<string, string> | null,
  receiveAll: vi.fn(async () => undefined),
  receiveForTwilio: vi.fn(() => ({ reply: Promise.resolve("You're connected to the Chashni Sweets demo as Doodhwala Dairy. Send a text, a voice note or a bill photo." as string | null), later: Promise.resolve() })),
  after: vi.fn((task: () => unknown) => void task()),
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: mocks.after }));
vi.mock("@/lib/shared/env", () => ({ getEnv: () => ({ APP_URL: "https://tmrw.example" }) }));
vi.mock("@/lib/whatsapp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp")>()),
  twilioConfig: () => mocks.config,
  receiveAll: mocks.receiveAll,
  receiveForTwilio: mocks.receiveForTwilio,
}));

const { POST } = await import("./route");
const fields = { MessageSid: "SM1", From: "whatsapp:+919800000001", To: "whatsapp:+17372508034", Body: "doodh ka bill 62k", NumMedia: "0" };
const sign = (p: Record<string, string>) => createHmac("sha1", TOKEN).update(URL_ + Object.keys(p).sort().map((k) => k + p[k]).join("")).digest("base64");
const post = (p: Record<string, string>, signature: string | null) =>
  new NextRequest("http://localhost/api/whatsapp/twilio", {
    method: "POST",
    body: new URLSearchParams(p).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", ...(signature ? { "x-twilio-signature": signature } : {}) },
  });

describe("/api/whatsapp/twilio", () => {
  beforeEach(() => {
    mocks.config = { provider: "twilio", authToken: TOKEN };
    mocks.receiveAll.mockClear();
    mocks.receiveForTwilio.mockClear();
  });

  it("reads a signed message and replies in its own answer (TwiML), escaped", async () => {
    const res = await POST(post(fields, sign(fields)));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/xml");
    expect(await res.text()).toContain("<Response><Message>You're connected to the Chashni Sweets demo as Doodhwala Dairy.");
    expect(mocks.receiveForTwilio).toHaveBeenCalledWith(expect.objectContaining({ id: "SM1", from: "919800000001", text: "doodh ka bill 62k" }));
  });

  it("answers with an empty TwiML when there's no reply (still reading, or held back)", async () => {
    mocks.receiveForTwilio.mockReturnValueOnce({ reply: Promise.resolve(null), later: Promise.resolve() });
    expect(await (await POST(post(fields, sign(fields)))).text()).toContain("<Response></Response>");
  });

  it("refuses an unsigned or wrongly signed call and reads nothing", async () => {
    expect((await POST(post(fields, null))).status).toBe(401);
    expect((await POST(post({ ...fields, Body: "paid" }, sign(fields)))).status).toBe(401);
    expect(mocks.receiveForTwilio).not.toHaveBeenCalled();
  });

  it("is off (404) when Twilio isn't the WhatsApp provider", async () => {
    mocks.config = null;
    expect((await POST(post(fields, sign(fields)))).status).toBe(404);
  });
});
