import { beforeEach, describe, expect, it, vi } from "vitest";

// No database: lib/search keeps embeddings in memory, keyed by storeId (the paths under test).
vi.mock("@/lib/shared/db", () => ({
  isDatabaseConfigured: () => false,
  getDb: () => {
    throw new Error("no database in these tests");
  },
}));

// Recorded SIE stand-in: tests flip `configured` and the embed/rerank replies through this hoisted state.
const sieState = vi.hoisted(() => ({
  configured: false,
  embedImpl: async (
    _model: string,
    texts: string[],
    _isQuery?: boolean,
  ): Promise<{ vectors: number[][]; info: { model: string; ms: number; credits: number | null } }> => {
    void _isQuery;
    return {
      vectors: texts.map(() => [1, 0]),
      info: { model: "m", ms: 1, credits: 1 },
    };
  },
  rerankImpl: async (
    _model: string,
    _query: string,
    items: { id: string; text: string }[],
    _instruction?: string,
  ): Promise<{
    ranked: { id: string; score: number; rank: number }[];
    info: { model: string; ms: number; credits: number | null };
  }> => {
    void _instruction;
    return {
      ranked: items.map((it, i) => ({ id: it.id, score: 1 - i * 0.1, rank: i })),
      info: { model: "m", ms: 1, credits: 1 },
    };
  },
}));

vi.mock("@/lib/sie", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sie")>();
  const fakeSie = {
    embed: (model: string, texts: string[], isQuery?: boolean) => sieState.embedImpl(model, texts, isQuery),
    rerank: (model: string, query: string, items: { id: string; text: string }[], instruction?: string) =>
      sieState.rerankImpl(model, query, items, instruction),
  };
  return {
    ...actual,
    isSieConfigured: () => sieState.configured,
    liveSie: () => fakeSie as unknown as ReturnType<typeof actual.liveSie>,
  };
});

import { indexMessage } from "@/lib/sie";
import { saveEmbedding } from "./index";
import { keywordSearchMessages, searchMessages } from "./messages";
import { MODELS } from "./rules";

let storeCounter = 0;
function freshStore(): string {
  storeCounter += 1;
  return `st_msgtest_${storeCounter}`;
}

interface SeedOpts {
  id: string;
  text: string;
  embedding?: number[];
  model?: string;
  counterpartyId?: string | null;
  counterpartyKind?: string | null;
  sourceKind?: string;
  sourceId?: string;
  occurredAt?: string | null;
  createdAt?: string;
}

async function seed(storeId: string, opts: SeedOpts): Promise<void> {
  await saveEmbedding(storeId, {
    id: opts.id,
    text: opts.text,
    embedding: opts.embedding ?? [1, 0],
    model: opts.model ?? "test-model",
    counterpartyId: opts.counterpartyId ?? null,
    counterpartyKind: opts.counterpartyKind ?? null,
    sourceKind: opts.sourceKind ?? "message",
    sourceId: opts.sourceId ?? opts.id,
    occurredAt: opts.occurredAt ?? null,
    createdAt: opts.createdAt ?? "2026-12-03T09:00:00.000Z",
  });
}

beforeEach(() => {
  sieState.configured = false;
  sieState.embedImpl = async (_model: string, texts: string[]) => ({
    vectors: texts.map(() => [1, 0]),
    info: { model: "m", ms: 1, credits: 1 },
  });
  sieState.rerankImpl = async (
    _model: string,
    _query: string,
    items: { id: string; text: string }[],
    _instruction?: string,
  ) => {
    void _instruction;
    return {
      ranked: items.map((it, i) => ({ id: it.id, score: 1 - i * 0.1, rank: i })),
      info: { model: "m", ms: 1, credits: 1 },
    };
  };
});

describe("keyword message search (in-memory, no SIE)", () => {
  it("finds exact tokens, ranked by matched tokens then recency", async () => {
    const store = freshStore();
    await seed(store, {
      id: `${store}_one_token`,
      text: "ghee ka bhav badh gaya",
      counterpartyId: "cp_ghee",
      occurredAt: "2026-11-20T10:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_both_tokens`,
      text: "ghee ka rate kal se badlega",
      counterpartyId: "cp_ghee",
      occurredAt: "2026-12-01T10:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_other`,
      text: "cheeni sasti ho gayi hai",
      counterpartyId: "cp_ghee",
      occurredAt: "2026-12-02T10:00:00.000Z",
    });

    const result = await keywordSearchMessages(store, "ghee rate");
    expect(result.mode).toBe("keyword");
    expect(result.sieConfigured).toBe(false);
    expect(result.hits.map((h) => h.id)).toEqual([`${store}_both_tokens`, `${store}_one_token`]);
    expect(result.hits[0]?.occurredOn).toBe("2026-12-01");
    // No raw scores ever leave the service, and the hit shape is exactly the contract.
    expect(result.hits[0]).not.toHaveProperty("score");
    expect(Object.keys(result.hits[0] ?? {}).sort()).toEqual(
      [
        "counterpartyId",
        "counterpartyKind",
        "id",
        "occurredOn",
        "orderId",
        "sender",
        "sourceId",
        "sourceKind",
        "text",
      ].sort(),
    );

    // searchMessages with SIE unavailable takes the same keyword path.
    const viaSearch = await searchMessages(store, "ghee rate");
    expect(viaSearch.mode).toBe("keyword");
    expect(viaSearch.hits.map((h) => h.id)).toEqual(result.hits.map((h) => h.id));
  });

  it("never leaks another store's messages", async () => {
    const storeA = freshStore();
    const storeB = freshStore();
    await seed(storeA, { id: `${storeA}_a`, text: "ghee a store wala", occurredAt: "2026-11-01T00:00:00.000Z" });
    await seed(storeB, { id: `${storeB}_b`, text: "ghee b store wala secret", occurredAt: "2026-12-01T00:00:00.000Z" });

    const forA = await searchMessages(storeA, "ghee");
    expect(forA.hits.map((h) => h.text)).toEqual(["ghee a store wala"]);

    const forB = await searchMessages(storeB, "ghee");
    expect(forB.hits.map((h) => h.text)).toEqual(["ghee b store wala secret"]);
  });

  it("filters by counterparty and by source kind", async () => {
    const store = freshStore();
    await seed(store, {
      id: `${store}_cp_a`,
      text: "ghee mangwaya hai a se",
      counterpartyId: "cp_a",
      occurredAt: "2026-11-10T00:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_cp_b`,
      text: "ghee mangwaya hai b se",
      counterpartyId: "cp_b",
      occurredAt: "2026-11-11T00:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_imported`,
      text: "ghee purani chat mein bola tha",
      counterpartyId: "cp_a",
      sourceKind: "imported_message",
      occurredAt: "2026-11-12T00:00:00.000Z",
    });

    const byCounterparty = await keywordSearchMessages(store, "ghee", { counterpartyId: "cp_a" });
    expect(byCounterparty.hits.map((h) => h.id).sort()).toEqual(
      [`${store}_cp_a`, `${store}_imported`].sort(),
    );

    const bySource = await keywordSearchMessages(store, "ghee", { sourceKind: "imported_message" });
    expect(bySource.hits.map((h) => h.id)).toEqual([`${store}_imported`]);
    expect(bySource.hits[0]?.sourceKind).toBe("imported_message");
  });

  it("filters by occurred date (occurredAt wins over the indexed date)", async () => {
    const store = freshStore();
    await seed(store, {
      id: `${store}_nov`,
      text: "ghee november mein bola",
      occurredAt: "2026-11-15T08:00:00.000Z",
      createdAt: "2026-12-05T08:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_dec`,
      text: "ghee december mein bola",
      occurredAt: "2026-12-05T08:00:00.000Z",
      createdAt: "2026-11-01T08:00:00.000Z",
    });

    const december = await keywordSearchMessages(store, "ghee", { from: "2026-12-01", to: "2026-12-31" });
    expect(december.hits.map((h) => h.id)).toEqual([`${store}_dec`]);
    expect(december.hits[0]?.occurredOn).toBe("2026-12-05");

    const upToNovember = await keywordSearchMessages(store, "ghee", { to: "2026-11-30" });
    expect(upToNovember.hits.map((h) => h.id)).toEqual([`${store}_nov`]);
  });

  it("clamps the limit to 1..25 and defaults to 10", async () => {
    const store = freshStore();
    for (let i = 0; i < 28; i++) {
      await seed(store, {
        id: `${store}_doc_${i}`,
        text: `clampword message number ${i}`,
        occurredAt: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}T00:00:00.000Z`,
      });
    }

    expect((await keywordSearchMessages(store, "clampword")).hits).toHaveLength(10);
    expect((await keywordSearchMessages(store, "clampword", { limit: 100 })).hits).toHaveLength(25);
    expect((await keywordSearchMessages(store, "clampword", { limit: 0 })).hits).toHaveLength(1);
    expect((await keywordSearchMessages(store, "clampword", { limit: 3 })).hits).toHaveLength(3);
  });

  it("returns no hits for an empty query and matches nothing it cannot read", async () => {
    const store = freshStore();
    await seed(store, { id: `${store}_x`, text: "kuch bhi ghee", occurredAt: "2026-12-01T00:00:00.000Z" });

    expect(await searchMessages(store, "")).toEqual({ hits: [], mode: "keyword", sieConfigured: false });
    expect((await searchMessages(store, "   ")).hits).toEqual([]);
    expect((await keywordSearchMessages(store, "zzz-not-there")).hits).toEqual([]);
  });
});

describe("semantic message search (recorded SIE replies)", () => {
  it("ranks by cosine over matching model/dimension vectors, reranked, with no scores exposed", async () => {
    sieState.configured = true;
    const store = freshStore();
    await seed(store, {
      id: `${store}_near`,
      text: "ghee ka rate badhega",
      embedding: [1, 0],
      model: MODELS.embedding,
      occurredAt: "2026-11-20T00:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_far`,
      text: "cheeni sasti hai",
      embedding: [0, 1],
      model: MODELS.embedding,
      occurredAt: "2026-12-01T00:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_wrong_model`,
      text: "ghee rate purana model",
      embedding: [1, 0],
      model: "some/other-model",
      occurredAt: "2026-12-02T00:00:00.000Z",
    });
    await seed(store, {
      id: `${store}_wrong_dim`,
      text: "ghee rate alag size",
      embedding: [1, 0, 0],
      model: MODELS.embedding,
      occurredAt: "2026-12-03T00:00:00.000Z",
    });

    const result = await searchMessages(store, "ghee ka rate kya bola tha");
    expect(result.mode).toBe("semantic");
    expect(result.sieConfigured).toBe(true);
    expect(result.hits.map((h) => h.id)).toEqual([`${store}_near`, `${store}_far`]);
    for (const hit of result.hits) expect(hit).not.toHaveProperty("score");
  });

  it("falls back to keyword when the query embedding comes back empty", async () => {
    sieState.configured = true;
    sieState.embedImpl = async () => ({ vectors: [[]], info: { model: "m", ms: 1, credits: 1 } });
    const store = freshStore();
    await seed(store, {
      id: `${store}_kw`,
      text: "ghee wale ne rate badhaya",
      embedding: [1, 0],
      model: MODELS.embedding,
      occurredAt: "2026-11-18T00:00:00.000Z",
    });

    const result = await searchMessages(store, "ghee rate");
    expect(result.mode).toBe("keyword");
    expect(result.sieConfigured).toBe(true);
    expect(result.hits.map((h) => h.id)).toEqual([`${store}_kw`]);
  });
});

describe("indexMessage occurredAt/source options (in-memory)", () => {
  const fakeSie = {
    async embed(_model: string, texts: string[]) {
      return { vectors: texts.map(() => [1, 0]), info: { model: "m", ms: 1, credits: 1 } };
    },
  };

  it("persists occurredAt, sourceId and sourceKind, and reuses the same text without overwriting them", async () => {
    const store = freshStore();
    const first = await indexMessage(store, "run_1", "cp_1", "ghee ka rate badhega", fakeSie, {
      occurredAt: "2026-11-18T07:30:00.000Z",
      sourceId: "imp_42",
      sourceKind: "imported_message",
    });
    expect(first?.occurredAt).toBe("2026-11-18T07:30:00.000Z");
    expect(first?.sourceId).toBe("imp_42");
    expect(first?.sourceKind).toBe("imported_message");

    const again = await indexMessage(store, "run_1", "cp_1", "ghee ka rate badhega", fakeSie, {
      occurredAt: "2026-12-01T00:00:00.000Z",
    });
    expect(again?.id).toBe(first?.id);
    expect(again?.occurredAt).toBe("2026-11-18T07:30:00.000Z");
  });

  it("backfills occurredAt on reuse when the stored row has none, and accepts opts as the fifth argument", async () => {
    const store = freshStore();
    const plain = await indexMessage(store, "run_1", "cp_2", "cheeni kal aayegi", fakeSie);
    expect(plain?.occurredAt).toBeNull();
    expect(plain?.sourceKind).toBe("message");

    const backfilled = await indexMessage(store, "run_1", "cp_2", "cheeni kal aayegi", fakeSie, {
      occurredAt: new Date("2026-11-25T09:00:00.000Z"),
    });
    expect(backfilled?.id).toBe(plain?.id);
    expect(backfilled?.occurredAt).toBe("2026-11-25T09:00:00.000Z");
  });
});
