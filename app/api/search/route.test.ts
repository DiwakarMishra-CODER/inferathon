import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  storeId: "st_visitor",
}));

vi.mock("@/lib/demo", () => ({ getVisitorStoreId: async () => mocks.storeId, ensureStore: async () => undefined }));
vi.mock("@/lib/inbox", () => ({ listSenders: async () => [{ kind: "SUPPLIER", id: "payee_ghee", name: "Ghee Shakkar Traders" }] }));
vi.mock("@/lib/search", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/search")>()), searchMessages: mocks.search }));

const { POST } = await import("./route");
const { SearchBusyError, SearchNotReadyError } = await import("@/lib/search");

const post = (body: unknown) => new NextRequest("http://localhost/api/search", { method: "POST", body: JSON.stringify(body) });

describe("/api/search", () => {
  beforeEach(() => mocks.search.mockReset());

  it("searches the visitor's own shop and names who sent each message", async () => {
    mocks.search.mockResolvedValue({ query: "ghee rate", ambiguous: false, models: {}, hits: [{ id: "e1", text: "Ghee ka rate badhega", score: 0.9, strength: "Strong", counterpartyId: "payee_ghee" }] });
    const res = await POST(post({ query: "ghee rate", storeId: "st_someone_else" }));
    expect(res.status).toBe(200);
    expect(mocks.search).toHaveBeenCalledWith("st_visitor", "ghee rate");
    expect((await res.json()).hits[0]).toMatchObject({ from: "Ghee Shakkar Traders", strength: "Strong" });
  });

  it("refuses an empty or too-long question without searching", async () => {
    expect((await POST(post({ query: "  " }))).status).toBe(400);
    expect((await POST(post({ query: "x".repeat(201) }))).status).toBe(400);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("says plainly when SIE isn't set up or the visitor is over the limit", async () => {
    mocks.search.mockRejectedValueOnce(new SearchNotReadyError());
    expect((await POST(post({ query: "ghee" }))).status).toBe(503);
    mocks.search.mockRejectedValueOnce(new SearchBusyError());
    expect((await POST(post({ query: "ghee" }))).status).toBe(429);
  });
});
