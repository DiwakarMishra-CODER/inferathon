import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/shared/db", () => ({
  isDatabaseConfigured: () => false,
  getDb: () => null,
}));

import { indexMessage } from "@/lib/sie";
import { SearchBusyError, cleanQuery, resetSearchLimitsForTests, searchMessages, strengthOf } from "./messages";

const info = { model: "m", ms: 1, credits: 1 };

/**
 * STAND-IN vectors shaped like SIE's: a "ghee price" direction and a "wedding payment" direction, so the question
 * lands nearest the message that answers it. The reranker reply is recorded in the same shape SIE returns.
 */
function vectorFor(text: string): number[] {
  const t = text.toLowerCase();
  const ghee = /ghee|rate|price|bhav/.test(t) ? 1 : 0;
  const wedding = /shaadi|wedding|48|caterer/.test(t) ? 1 : 0;
  return [ghee, wedding, 0.1];
}

function stand(rerankScores?: Record<string, number>) {
  const calls: string[] = [];
  const sie = {
    async embed(_model: string, texts: string[], isQuery?: boolean) {
      calls.push(isQuery ? "embed-query" : "embed");
      return { vectors: texts.map(vectorFor), info };
    },
    async rerank(_model: string, _query: string, items: { id: string; text: string }[]) {
      calls.push("rerank");
      const ranked = items.map((it) => ({ id: it.id, score: rerankScores?.[it.text] ?? 0.05, rank: 0 })).sort((a, b) => b.score - a.score).map((r, i) => ({ ...r, rank: i }));
      return { ranked, info };
    },
  };
  return { sie, calls };
}

const GHEE = "Ghee ka rate agle mahine se ₹20 kilo badhega, Ghee Shakkar Traders";
const WEDDING = "Shaadi wala order ka 48,000 Tuesday ko pakka";

describe("search old messages (B11)", () => {
  beforeEach(() => resetSearchLimitsForTests());

  it("finds the message that answers the question, scoped to the visitor's shop and demo run", async () => {
    const { sie } = stand({ [GHEE]: 0.91, [WEDDING]: 0.04 });
    await indexMessage("st_a", "run_1", "payee_ghee", GHEE, sie);
    await indexMessage("st_a", "run_1", "cust_shubh", WEDDING, sie);
    await indexMessage("st_other", "run_9", "payee_ghee", "Ghee rate secret of another shop", sie);
    await indexMessage("st_a", "run_old", "payee_ghee", "Ghee rate from before the reset", sie);

    const r = await searchMessages("st_a", "Ghee wale ne rate ke baare mein kya bola tha?", sie, "run_1");
    expect(r.hits[0]).toMatchObject({ text: GHEE, strength: "Strong", counterpartyId: "payee_ghee" });
    expect(r.hits.map((h) => h.text)).not.toContain("Ghee rate secret of another shop");
    expect(r.hits.map((h) => h.text)).not.toContain("Ghee rate from before the reset");
    expect(r.ambiguous).toBe(false);
    expect(r.models).toEqual({ embedding: "Qwen/Qwen3-Embedding-0.6B", reranker: "Qwen/Qwen3-Reranker-0.6B" });
  });

  it("embeds only the question, never the stored messages again, then reranks", async () => {
    const { sie: indexer } = stand();
    await indexMessage("st_b", "run_1", "payee_ghee", GHEE, indexer);
    const { sie, calls } = stand({ [GHEE]: 0.8 });
    await searchMessages("st_b", "ghee price", sie, "run_1");
    expect(calls).toEqual(["embed-query", "rerank"]);
  });

  it("says when the top two are too close to tell apart", async () => {
    const { sie } = stand({ [GHEE]: 0.71, [WEDDING]: 0.7 });
    await indexMessage("st_c", "run_1", "payee_ghee", GHEE, sie);
    await indexMessage("st_c", "run_1", "cust_shubh", WEDDING, sie);
    const r = await searchMessages("st_c", "ghee shaadi", sie, "run_1");
    expect(r.ambiguous).toBe(true);
  });

  it("an empty question calls nothing; a shop with no kept messages finds nothing", async () => {
    const { sie, calls } = stand();
    expect((await searchMessages("st_d", "   ", sie, "run_1")).hits).toEqual([]);
    expect(calls).toEqual([]);
    expect((await searchMessages("st_d", "ghee", sie, "run_1")).hits).toEqual([]);
  });

  it("limits a visitor to 30 searches in 10 minutes, so a public link can't run up SIE credit", async () => {
    const { sie } = stand();
    for (let i = 0; i < 30; i++) await searchMessages("st_e", "ghee", sie, "run_1");
    await expect(searchMessages("st_e", "ghee", sie, "run_1")).rejects.toBeInstanceOf(SearchBusyError);
    await expect(searchMessages("st_f", "ghee", sie, "run_1")).resolves.toBeTruthy();
  });

  it("cleans the question and labels matches by score", () => {
    expect(cleanQuery("  ghee\n  rate  ")).toBe("ghee rate");
    expect(cleanQuery("x".repeat(500))).toHaveLength(200);
    expect([strengthOf(0.9), strengthOf(0.4), strengthOf(0.1)]).toEqual(["Strong", "Close", "Weak"]);
  });
});
