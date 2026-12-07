import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readChat: vi.fn(), ready: true }));

vi.mock("@/lib/demo", () => ({ getVisitorStoreId: async () => "st_visitor", ensureStore: async () => undefined }));
vi.mock("@/lib/inbox", () => ({
  isInboxReady: () => mocks.ready,
  shopAndContacts: async () => ({ shopName: "Chashni Sweets", names: ["Shubh Vivah Caterers"] }),
  readChatMessages: mocks.readChat,
}));

const { POST } = await import("./route");
const SAMPLE = readFileSync(path.join(process.cwd(), "public", "samples", "chat-shubh-vivah.txt"), "utf8");
const post = (body: unknown) => new NextRequest("http://localhost/api/chat-import", { method: "POST", body: JSON.stringify(body) });

describe("/api/chat-import", () => {
  beforeEach(() => {
    mocks.readChat.mockReset();
    mocks.ready = true;
  });

  it("previews the sample chat by code alone: the shop's side found, small talk skipped, no SIE", async () => {
    const res = await POST(post({ text: SAMPLE, mode: "preview" }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data).toMatchObject({ format: "android", self: "Chashni Sweets", participants: ["Shubh Vivah Caterers", "Chashni Sweets"], total: 12 });
    expect(data.read.map((b: { text: string }) => b.text)).toEqual(["48k kal pakka de denge didi", "Sorry didi, party se paisa atka hai\nTuesday ko pakka 48,000 bhej dunga"]);
    expect(data.skipped).toEqual({ own: 4, small_talk: 4, media: 1, deleted: 0, over_limit: 0 });
    expect(mocks.readChat).not.toHaveBeenCalled();
  });

  it("reads the picked messages with their sent days and returns what's still open", async () => {
    mocks.readChat.mockResolvedValue({ results: [null, null], notRead: 0, today: "2026-12-03", openOrders: [] });
    const data = await (await POST(post({ text: SAMPLE, mode: "read", self: "Chashni Sweets" }))).json();
    expect(mocks.readChat).toHaveBeenCalledWith("st_visitor", [
      { sender: "Shubh Vivah Caterers", text: "48k kal pakka de denge didi", sentOn: "2026-11-30" },
      { sender: "Shubh Vivah Caterers", text: "Sorry didi, party se paisa atka hai\nTuesday ko pakka 48,000 bhej dunga", sentOn: "2026-12-02" },
    ]);
    expect(data.report).toEqual({ open: [], kept: 0, nothingOpen: 0, failed: 2 });
  });

  it("refuses a file with no WhatsApp messages, a name not in the chat, and reading without SIE", async () => {
    expect((await POST(post({ text: "just notes", mode: "preview" }))).status).toBe(400);
    expect((await POST(post({ text: SAMPLE, mode: "preview", self: "Someone Else" }))).status).toBe(400);
    mocks.ready = false;
    expect((await POST(post({ text: SAMPLE, mode: "read" }))).status).toBe(503);
    expect(mocks.readChat).not.toHaveBeenCalled();
  });
});
