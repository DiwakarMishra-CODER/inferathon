import { describe, expect, it, vi } from "vitest";
import type { Fetch } from "./media";
import { markSeen, sendText } from "./send";

function meta(status = 200, body: unknown = { messages: [{ id: "wamid.R1" }] }) {
  const calls: { url: string; auth: string | null; body: unknown }[] = [];
  const fetchImpl: Fetch = async (url, init) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    return Response.json(body, { status });
  };
  return { fetchImpl, calls };
}

describe("sendText", () => {
  it("replies to the message it's about, from the shop's number, as plain text", async () => {
    const { fetchImpl, calls } = meta();
    expect(await sendText("106540352242922", "919800000001", "tmrw read it.", "wamid.T1", "token", fetchImpl)).toBe(true);
    expect(calls).toEqual([
      {
        url: "https://graph.facebook.com/v26.0/106540352242922/messages",
        auth: "Bearer token",
        body: { messaging_product: "whatsapp", recipient_type: "individual", to: "919800000001", type: "text", text: { preview_url: false, body: "tmrw read it." }, context: { message_id: "wamid.T1" } },
      },
    ]);
  });

  it("never throws: a refusal or a network error is logged and gives false", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = meta(401, { error: { code: 190, message: "token expired for +91 98000 00001" } });
    expect(await sendText("1", "919800000001", "hi", null, "token", refused.fetchImpl)).toBe(false);
    expect(quiet).toHaveBeenCalledWith("[whatsapp] reply not sent: HTTP 401 (Meta error 190)");
    expect(String(quiet.mock.calls)).not.toContain("98000");
    const offline: Fetch = async () => Promise.reject(new Error("network down"));
    expect(await sendText("1", "919800000001", "hi", null, "token", offline)).toBe(false);
    quiet.mockRestore();
  });
});

describe("markSeen", () => {
  it("marks the message read and shows typing", async () => {
    const { fetchImpl, calls } = meta(200, { success: true });
    expect(await markSeen("106540352242922", "wamid.T1", "token", fetchImpl)).toBe(true);
    expect(calls[0]!.body).toEqual({ messaging_product: "whatsapp", status: "read", message_id: "wamid.T1", typing_indicator: { type: "text" } });
  });
});
