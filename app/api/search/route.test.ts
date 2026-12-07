import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getVisitorStoreId: vi.fn(async () => "store_cookie"),
  ensureStore: vi.fn(async () => "existing" as const),
  searchMessages: vi.fn(async () => ({
    hits: [
      {
        id: "hit-1",
        text: "ghee ka rate kal se badhega",
        sender: "Ghee Shakkar Traders",
        counterpartyId: "payee-1",
        counterpartyKind: "payee",
        occurredOn: "2026-11-20",
        sourceKind: "message",
        sourceId: "src-1",
        orderId: null,
      },
    ],
    mode: "keyword" as const,
    sieConfigured: false,
  })),
}));

vi.mock("@/lib/demo", () => ({
  getVisitorStoreId: mocks.getVisitorStoreId,
  ensureStore: mocks.ensureStore,
}));
vi.mock("@/lib/search", () => ({ searchMessages: mocks.searchMessages }));

const { GET } = await import("./route");
const get = (qs: string) => GET(new NextRequest(`http://localhost/api/search?${qs}`));

describe("GET /api/search", () => {
  beforeEach(() => {
    mocks.searchMessages.mockClear();
    mocks.ensureStore.mockClear();
  });

  it("searches with the cookie store and returns hits without scores", async () => {
    const res = await get("q=ghee&limit=5&from=2026-12-01&sourceKind=message");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("keyword");
    expect(body.sieConfigured).toBe(false);
    expect(body.hits[0].text).toContain("ghee");
    expect(body.hits[0]).not.toHaveProperty("score");
    expect(mocks.searchMessages).toHaveBeenCalledWith("store_cookie", "ghee", {
      limit: 5,
      from: "2026-12-01",
      sourceKind: "message",
    });
    expect(mocks.ensureStore).toHaveBeenCalledWith("store_cookie");
  });

  it("ignores a storeId sent by the client", async () => {
    const res = await get("q=ghee&storeId=someone-else");
    expect(res.status).toBe(200);
    expect(mocks.searchMessages).toHaveBeenCalledWith("store_cookie", "ghee", { limit: 10 });
  });

  it("rejects a missing or blank query with a plain 400 and searches nothing", async () => {
    expect((await get("")).status).toBe(400);
    expect((await get("q=%20%20")).status).toBe(400);
    expect(mocks.searchMessages).not.toHaveBeenCalled();
  });

  it("rejects a query over 300 characters, a bad or impossible date, a reversed range and a limit over 25", async () => {
    expect((await get(`q=${"a".repeat(301)}`)).status).toBe(400);
    expect((await get("q=ghee&from=01-12-2026")).status).toBe(400);
    expect((await get("q=ghee&from=2026-02-31")).status).toBe(400);
    expect((await get("q=ghee&from=2026-12-10&to=2026-12-01")).status).toBe(400);
    expect((await get("q=ghee&limit=26")).status).toBe(400);
    expect(mocks.searchMessages).not.toHaveBeenCalled();
  });

  it("answers a generic 500 when the search fails", async () => {
    mocks.searchMessages.mockRejectedValueOnce(new Error("db down"));
    const res = await get("q=ghee");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Search could not finish. Nothing was changed." });
  });

  // Last test: it fills this store's limiter bucket, so nothing after it may search as this store.
  it("rate-limits a shop after 30 searches in 10 minutes with a 429 and searches nothing more", async () => {
    // A store id no other test in this file uses, so the in-memory limiter starts empty for it.
    mocks.getVisitorStoreId.mockResolvedValue("store_rate_limit");
    for (let i = 0; i < 30; i++) {
      expect((await get("q=ghee")).status).toBe(200);
    }
    mocks.searchMessages.mockClear();
    const res = await get("q=ghee");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Too many searches just now. Try again in a little while." });
    expect(mocks.searchMessages).not.toHaveBeenCalled();
  });
});
