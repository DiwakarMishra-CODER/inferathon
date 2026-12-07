import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class ChatTooLargeError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "ChatTooLargeError";
    }
  }
  const chatMessage = {
    sender: "Ravi",
    at: "2026-12-01T10:24:00+05:30",
    body: "secret chat body about payment",
    system: false,
    mediaOmitted: false,
    line: 1,
  };
  return {
    ChatTooLargeError,
    getVisitorStoreId: vi.fn(async () => "store_cookie"),
    ensureStore: vi.fn(async () => "existing" as const),
    // The process path validates mapping ids against this shop's senders (route.ts listSenders);
    // without this mock the real lib/inbox loads and hits the partial "@/lib/demo" mock (no buildDemoSeed).
    listSenders: vi.fn(async () => [{ kind: "CUSTOMER", id: "customer-1", name: "Ravi" }]),
    parseChat: vi.fn(() => ({
      messages: [chatMessage],
      participants: ["Ravi"],
      dateOrder: "DMY" as const,
      ambiguous: false,
      warnings: [],
      systemCount: 1,
      mediaCount: 0,
      skipped: 2,
    })),
    processChatImport: vi.fn(async () => ({
      stored: 3,
      duplicates: 1,
      processed: 1,
      skippedIrrelevant: 0,
      skippedSelf: 0,
      skippedSystem: 1,
      remaining: 2,
      indexed: 1,
      proposals: [
        { changeId: "change-1", sender: "Ravi", at: chatMessage.at, body: "x".repeat(200) },
      ],
      errors: [],
    })),
  };
});

vi.mock("@/lib/demo", () => ({
  getVisitorStoreId: mocks.getVisitorStoreId,
  ensureStore: mocks.ensureStore,
}));
vi.mock("@/lib/chatimport", () => ({
  ChatTooLargeError: mocks.ChatTooLargeError,
  parseChat: mocks.parseChat,
  processChatImport: mocks.processChatImport,
}));
vi.mock("@/lib/inbox", () => ({
  listSenders: mocks.listSenders,
}));

const { POST } = await import("./route");
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/chatimport", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/chatimport", () => {
  beforeEach(() => {
    mocks.parseChat.mockClear();
    mocks.processChatImport.mockClear();
    mocks.ensureStore.mockClear();
    mocks.listSenders.mockClear();
  });

  it("preview returns only a summary, never the chat bodies", async () => {
    const res = await post({ action: "preview", text: "01/12/2026, 10:24 am - Ravi: secret chat body about payment" });
    expect(res.status).toBe(200);
    const raw = await res.text();
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(body.messageCount).toBe(1);
    expect(body.participants).toEqual(["Ravi"]);
    expect(body.from).toBe("2026-12-01");
    expect(body.dateOrder).toBe("DMY");
    expect(body.systemCount).toBe(1);
    expect(raw).not.toContain("secret chat body");
    expect(mocks.processChatImport).not.toHaveBeenCalled();
  });

  it("process re-parses server-side, uses the cookie store and truncates proposal bodies to 140 chars", async () => {
    const mapping = { Ravi: { counterpartyId: "customer-1", isSelf: false } };
    const res = await post({ action: "process", text: "chat text", dateOrder: "MDY", mapping });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      stored: number;
      proposals: { body: string }[];
    };
    expect(body.stored).toBe(3);
    expect(body.proposals[0]?.body).toHaveLength(141);
    expect(mocks.parseChat).toHaveBeenCalledWith("chat text", { dateOrder: "MDY" });
    expect(mocks.processChatImport).toHaveBeenCalledWith("store_cookie", expect.any(Array), mapping);
    expect(mocks.ensureStore).toHaveBeenCalledWith("store_cookie");
  });

  it("ignores a storeId sent in the body", async () => {
    const res = await post({
      action: "process",
      text: "chat text",
      storeId: "someone-else",
      mapping: {},
    });
    expect(res.status).toBe(200);
    expect(mocks.processChatImport).toHaveBeenCalledWith("store_cookie", expect.any(Array), {});
  });

  it("answers 413 with a plain message when the chat is too large", async () => {
    mocks.parseChat.mockImplementationOnce(() => {
      throw new mocks.ChatTooLargeError("too large");
    });
    const res = await post({ action: "preview", text: "chat text" });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: "That chat file is over 3 MB, or has more than 5,000 messages.",
    });
  });

  it("rejects a process call without a mapping, and searches nothing", async () => {
    const res = await post({ action: "process", text: "chat text" });
    expect(res.status).toBe(400);
    expect(mocks.parseChat).not.toHaveBeenCalled();
    expect(mocks.processChatImport).not.toHaveBeenCalled();
  });
});
