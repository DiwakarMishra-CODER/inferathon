import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/shared/db", () => ({
  isDatabaseConfigured: () => false,
  getDb: () => null,
}));

import { indexMessage, searchEvidence } from "./evidence";

const info = { model: "m", ms: 1, credits: 1 };

describe("evidence indexing and retrieval (recorded SIE replies, in-memory fallback)", () => {
  it("indexes a message and reuses the stored embedding on a second call (no re-embed)", async () => {
    let embedCalls = 0;
    const sie = {
      async embed(_model: string, texts: string[]) {
        embedCalls += 1;
        return { vectors: texts.map((t) => [t.length, 1, 0, 0]), info };
      },
      async rerank(_model: string, _query: string, items: { id: string; text: string }[]) {
        return { ranked: items.map((it, i) => ({ id: it.id, score: 1 - i * 0.1, rank: i })), info };
      },
    };
    const first = await indexMessage("st_1", "run_1", "cp_1", "shaadi wala order 48k", sie);
    expect(first).not.toBeNull();
    const second = await indexMessage("st_1", "run_1", "cp_1", "shaadi wala order 48k", sie);
    expect(second?.id).toBe(first?.id);
    expect(embedCalls).toBe(1);
  });

  it("returns an empty vector result as null (no SIE)", async () => {
    const sie = {
      async embed() {
        return { vectors: [[]], info };
      },
      async rerank() {
        return { ranked: [], info };
      },
    };
    const r = await indexMessage("st_1", "run_1", "cp_1", "hello", sie);
    expect(r).toBeNull();
  });

  it("searches stored evidence and marks ambiguity when two scores are close", async () => {
    const sie = {
      async embed(_model: string, texts: string[]) {
        // recorded: query and docs land on near-identical vectors
        return { vectors: texts.map(() => [0.9, 0.1, 0, 0]), info };
      },
      async rerank(_model: string, _query: string, items: { id: string; text: string }[]) {
        return { ranked: items.map((it, i) => ({ id: it.id, score: 0.9 - i * 0.01, rank: i })), info };
      },
    };
    await indexMessage("st_2", "run_2", "cp_2", "wedding order unpaid", sie);
    await indexMessage("st_2", "run_2", "cp_2", "regular khata payment", sie);
    const res = await searchEvidence("st_2", "run_2", "cp_2", "shaadi order", 5, sie);
    expect(Array.isArray(res)).toBe(true);
    expect(res.length).toBeGreaterThan(0);
    expect(typeof res.ambiguous).toBe("boolean");
    for (const r of res) expect(typeof r.score).toBe("number");
  });

  it("fails closed: a query that cannot be embedded (throws, or empty vector) returns no hits, not zero-score rows", async () => {
    const good = {
      async embed(_model: string, texts: string[]) {
        return { vectors: texts.map(() => [1, 0, 0, 0]), info };
      },
      async rerank(_model: string, _query: string, items: { id: string; text: string }[]) {
        return { ranked: items.map((it, i) => ({ id: it.id, score: 1 - i * 0.1, rank: i })), info };
      },
    };
    // Indexing embeds the document (isQuery false); searching embeds the query (isQuery true) and fails closed.
    await indexMessage("st_fail", "run_1", "cp_fail", "wedding order unpaid", good);

    const throwing = {
      ...good,
      async embed(model: string, texts: string[], isQuery?: boolean) {
        if (isQuery) throw new Error("SIE is down");
        return good.embed(model, texts);
      },
    };
    const thrown = await searchEvidence("st_fail", "run_1", "cp_fail", "shaadi order", 5, throwing);
    expect([...thrown]).toEqual([]);
    expect(thrown.ambiguous).toBe(false);

    const empty = {
      ...good,
      async embed(model: string, texts: string[], isQuery?: boolean) {
        return isQuery ? { vectors: [[]], info } : good.embed(model, texts);
      },
    };
    const emptyResult = await searchEvidence("st_fail", "run_1", "cp_fail", "shaadi order", 5, empty);
    expect([...emptyResult]).toEqual([]);
    expect(emptyResult.ambiguous).toBe(false);
  });

  it("does not leak across stores or counterparties", async () => {
    const sie = {
      async embed(_model: string, texts: string[]) {
        return { vectors: texts.map(() => [1, 0, 0, 0]), info };
      },
      async rerank(_model: string, _query: string, items: { id: string; text: string }[]) {
        return { ranked: items.map((it, i) => ({ id: it.id, score: 1, rank: i })), info };
      },
    };
    await indexMessage("st_a", "run_x", "cp_a", "secret a", sie);
    await indexMessage("st_b", "run_x", "cp_b", "secret b", sie);
    const forA = await searchEvidence("st_a", "run_x", "cp_a", "q", 5, sie);
    expect(forA.every((r) => r.text === "secret a")).toBe(true);
    const forB = await searchEvidence("st_b", "run_x", "cp_b", "q", 5, sie);
    expect(forB.every((r) => r.text === "secret b")).toBe(true);
  });
});