import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "app-secret-for-route-tests";
const mocks = vi.hoisted(() => ({
  config: { number: "+1 555 010 0000", verifyToken: "tmrw-verify-token", appSecret: "app-secret-for-route-tests", accessToken: "token" } as Record<string, string> | null,
  receiveAll: vi.fn(async () => undefined),
  after: vi.fn((task: () => unknown) => void task()),
}));

vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: mocks.after }));
vi.mock("@/lib/whatsapp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp")>()),
  whatsAppConfig: () => mocks.config,
  receiveAll: mocks.receiveAll,
}));

const { GET, POST } = await import("./route");

const textMessage = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { messages: [{ from: "919800000001", id: "wamid.T1", type: "text", text: { body: "doodh ka bill 62k" } }] } }] }],
});
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const post = (body: string, signature: string | null) =>
  new NextRequest("http://localhost/api/whatsapp/webhook", { method: "POST", body, headers: signature ? { "x-hub-signature-256": signature } : {} });

describe("/api/whatsapp/webhook", () => {
  beforeEach(() => {
    mocks.receiveAll.mockClear();
    mocks.after.mockClear();
  });

  it("answers Meta's setup check only with the right verify token", async () => {
    const ok = GET(new NextRequest("http://localhost/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=tmrw-verify-token&hub.challenge=8371"));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("8371");
    expect(GET(new NextRequest("http://localhost/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=8371")).status).toBe(403);
  });

  it("refuses an unsigned or wrongly signed call and reads nothing", async () => {
    expect((await POST(post(textMessage, null))).status).toBe(401);
    expect((await POST(post(textMessage, sign(`${textMessage}x`)))).status).toBe(401);
    expect(mocks.receiveAll).not.toHaveBeenCalled();
  });

  it("answers a signed call at once and reads its messages after", async () => {
    const res = await POST(post(textMessage, sign(textMessage)));
    expect(res.status).toBe(200);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(mocks.receiveAll).toHaveBeenCalledWith([{ id: "wamid.T1", from: "919800000001", type: "text", kind: "TEXT", text: "doodh ka bill 62k", media: null, phoneNumberId: null }]);
  });

  it("acknowledges a signed call with no messages (a delivery receipt) without work", async () => {
    const receipt = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.T1" }] } }] }] });
    expect((await POST(post(receipt, sign(receipt)))).status).toBe(200);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("is off, and says nothing, when WhatsApp isn't set up", async () => {
    mocks.config = null;
    expect((await POST(post(textMessage, sign(textMessage)))).status).toBe(404);
    expect(GET(new NextRequest("http://localhost/api/whatsapp/webhook?hub.mode=subscribe")).status).toBe(404);
  });
});
