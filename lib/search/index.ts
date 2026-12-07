/**
 * lib/search: evidence retrieval over the shop's messages and notes.
 *
 * SIE embeds the text and reranks candidates; code stores the vectors (Float[] per row), computes cosine in Node,
 * filters by storeId (tenant isolation) and decides. No live SIE calls here beyond embedTexts/rerank helpers.
 */
import type { MessageEmbedding, StoreId } from "@/types";

export type { MessageEmbedding } from "@/types";
import { isDatabaseConfigured, getDb } from "@/lib/shared/db";
import { isSieConfigured, liveSie } from "@/lib/sie";
import { MODELS, THRESHOLDS, RERANK_INSTRUCTION } from "./rules";

// ---------------------------------------------------------------------------
// In-memory fallback for tests and for runs without a database.
// ---------------------------------------------------------------------------
const MEMORY = new Map<string, MessageEmbedding>();

function rowToEmbedding(row: {
  id: string;
  storeId: string;
  demoRunId: string | null;
  sourceKind: string;
  sourceId: string;
  counterpartyId: string | null;
  counterpartyKind: string | null;
  text: string;
  embedding: number[];
  model: string;
  occurredAt?: Date | string | null;
  createdAt: Date;
}): MessageEmbedding {
  return {
    id: row.id,
    storeId: row.storeId,
    demoRunId: row.demoRunId,
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    counterpartyId: row.counterpartyId,
    counterpartyKind: row.counterpartyKind,
    text: row.text,
    embedding: Array.isArray(row.embedding) ? row.embedding.map(Number) : [],
    model: row.model,
    occurredAt:
      row.occurredAt instanceof Date
        ? row.occurredAt.toISOString()
        : row.occurredAt
          ? String(row.occurredAt)
          : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

/** Normalize an occurredAt input (Date | ISO string | null) to an ISO string or null. Invalid input becomes null. */
function toOccurredIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function matchesFilters(e: MessageEmbedding, filters: Record<string, unknown>): boolean {
  if (filters.sourceKind !== undefined && e.sourceKind !== filters.sourceKind) return false;
  if (filters.sourceId !== undefined && e.sourceId !== filters.sourceId) return false;
  if (filters.counterpartyId !== undefined && e.counterpartyId !== filters.counterpartyId) return false;
  if (filters.counterpartyKind !== undefined && e.counterpartyKind !== filters.counterpartyKind) return false;
  if (filters.demoRunId !== undefined && e.demoRunId !== filters.demoRunId) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Cosine similarity (pure, unit-testable).
// ---------------------------------------------------------------------------
export function cosine(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]);
    const y = Number(b[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// ---------------------------------------------------------------------------
// Embedding (SIE). Falls back to empty on failure.
// ---------------------------------------------------------------------------
export async function embedTexts(texts: string[], isQuery: boolean = false): Promise<number[][]> {
  if (!Array.isArray(texts) || texts.length === 0) return [];
  if (!isSieConfigured()) return [];
  try {
    const sie = liveSie();
    const { vectors } = await sie.embed(MODELS.embedding, texts, isQuery);
    if (!Array.isArray(vectors)) return [];
    return vectors.map((v) => (Array.isArray(v) ? v.map(Number) : []));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Rerank (SIE). Returns a ranked array; also exposes `.ranked` and `.info`.
// ---------------------------------------------------------------------------
export async function rerank(query: string, items: { id: string; text: string }[], instruction?: string): Promise<{ id: string; score: number; rank: number }[]>;
export async function rerank(model: string, query: string, items: { id: string; text: string }[], instruction?: string): Promise<{ id: string; score: number; rank: number }[]>;
export async function rerank(...args: unknown[]): Promise<{ id: string; score: number; rank: number }[]> {
  // Support rerank(query, items, instruction), rerank(query, items, instruction) and rerank(model, query, items, instruction).
  let model: string = MODELS.reranker;
  let query = "";
  let items: { id: string; text: string }[] = [];
  let instruction: string | undefined;
  if (args.length >= 3 && Array.isArray(args[1])) {
    // query, items, [instruction]
    query = String(args[0]);
    items = args[1] as { id: string; text: string }[];
    if (typeof args[2] === "string") instruction = args[2];
  } else if (args.length >= 3 && typeof args[1] === "string" && Array.isArray(args[2])) {
    // model, query, items, [instruction]
    model = String(args[0]);
    query = String(args[1]);
    items = args[2] as { id: string; text: string }[];
    if (typeof args[3] === "string") instruction = args[3];
  } else if (args.length >= 2 && Array.isArray(args[1])) {
    query = String(args[0]);
    items = args[1] as { id: string; text: string }[];
    if (typeof args[2] === "string") instruction = args[2];
  } else if (args.length >= 1 && typeof args[0] === "string") {
    query = String(args[0]);
  }
  const instr = instruction ?? RERANK_INSTRUCTION;

  const out: { id: string; score: number; rank: number }[] = [];
  if (items.length === 0) {
    const arr = out as { id: string; score: number; rank: number }[] & { ranked: typeof out; info: { model: string; ms: number; credits: number | null } };
    arr.ranked = out;
    arr.info = { model, ms: 0, credits: null };
    return arr;
  }

  if (!isSieConfigured()) {
    // Fall back to no reranking: keep input order with cosine-neutral scores.
    items.forEach((it, i) => out.push({ id: it.id, score: 0, rank: i }));
    const arr = out as { id: string; score: number; rank: number }[] & { ranked: typeof out; info: { model: string; ms: number; credits: number | null } };
    arr.ranked = out;
    arr.info = { model, ms: 0, credits: null };
    return arr;
  }

  try {
    const sie = liveSie();
    const { ranked, info } = await sie.rerank(model, query, items, instr);
    for (const r of ranked) out.push({ id: r.id, score: r.score, rank: r.rank });
    const arr = out as { id: string; score: number; rank: number }[] & { ranked: typeof out; info: typeof info };
    arr.ranked = out;
    arr.info = info;
    return arr;
  } catch {
    items.forEach((it, i) => out.push({ id: it.id, score: 0, rank: i }));
    const arr = out as { id: string; score: number; rank: number }[] & { ranked: typeof out; info: { model: string; ms: number; credits: number | null } };
    arr.ranked = out;
    arr.info = { model, ms: 0, credits: null };
    return arr;
  }
}

// ---------------------------------------------------------------------------
// Storage helpers.
// ---------------------------------------------------------------------------
function newId(storeId: string): string {
  return `${storeId}_emb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveEmbedding(
  storeId: StoreId,
  input: Partial<MessageEmbedding> & { text: string; embedding: number[]; sourceKind: string; sourceId: string; model: string },
): Promise<MessageEmbedding> {
  const record: MessageEmbedding = {
    id: input.id ?? newId(storeId),
    storeId,
    demoRunId: input.demoRunId ?? null,
    sourceKind: input.sourceKind,
    sourceId: input.sourceId,
    counterpartyId: input.counterpartyId ?? null,
    counterpartyKind: input.counterpartyKind ?? null,
    text: input.text,
    embedding: Array.isArray(input.embedding) ? input.embedding.map(Number) : [],
    model: input.model,
    occurredAt: toOccurredIso(input.occurredAt ?? null),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  if (!isDatabaseConfigured()) {
    MEMORY.set(record.id, record);
    return record;
  }
  try {
    const row = await getDb().messageEmbedding.create({
      data: {
        id: record.id,
        storeId: record.storeId,
        demoRunId: record.demoRunId,
        sourceKind: record.sourceKind,
        sourceId: record.sourceId,
        counterpartyId: record.counterpartyId,
        counterpartyKind: record.counterpartyKind,
        text: record.text,
        embedding: record.embedding,
        model: record.model,
        occurredAt: record.occurredAt ? new Date(record.occurredAt) : null,
      },
    });
    const saved = rowToEmbedding(row as never);
    MEMORY.set(saved.id, saved);
    return saved;
  } catch {
    MEMORY.set(record.id, record);
    return record;
  }
}

export async function listEmbeddings(storeId: StoreId, filters: Record<string, unknown> = {}): Promise<MessageEmbedding[]> {
  if (!isDatabaseConfigured()) {
    return Array.from(MEMORY.values()).filter((e) => e.storeId === storeId && matchesFilters(e, filters));
  }
  try {
    const rows = await getDb().messageEmbedding.findMany({ where: { storeId, ...prismaFilters(filters) } });
    const out = rows.map((r) => rowToEmbedding(r as never));
    for (const e of out) MEMORY.set(e.id, e);
    return out.filter((e) => matchesFilters(e, filters));
  } catch {
    return Array.from(MEMORY.values()).filter((e) => e.storeId === storeId && matchesFilters(e, filters));
  }
}

function prismaFilters(filters: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (filters.sourceKind !== undefined) out.sourceKind = filters.sourceKind;
  if (filters.sourceId !== undefined) out.sourceId = filters.sourceId;
  if (filters.counterpartyId !== undefined) out.counterpartyId = filters.counterpartyId;
  if (filters.counterpartyKind !== undefined) out.counterpartyKind = filters.counterpartyKind;
  if (filters.demoRunId !== undefined) out.demoRunId = filters.demoRunId;
  return out;
}

export async function deleteEmbedding(storeId: StoreId, id: string): Promise<boolean> {
  MEMORY.delete(id);
  if (!isDatabaseConfigured()) return true;
  try {
    await getDb().messageEmbedding.deleteMany({ where: { id, storeId } });
    return true;
  } catch {
    return false;
  }
}

export async function deleteEmbeddings(storeId: StoreId, filters: Record<string, unknown> = {}): Promise<number> {
  const before = Array.from(MEMORY.values()).filter((e) => e.storeId === storeId && matchesFilters(e, filters));
  for (const e of before) MEMORY.delete(e.id);
  if (!isDatabaseConfigured()) return before.length;
  try {
    const res = await getDb().messageEmbedding.deleteMany({ where: { storeId, ...prismaFilters(filters) } });
    return res.count;
  } catch {
    return before.length;
  }
}

// Aliases for storage helpers (common names).
export const storeEmbedding = saveEmbedding;
export const createEmbedding = saveEmbedding;
export const addEmbedding = saveEmbedding;
export const upsertEmbedding = saveEmbedding;
export const getEmbeddings = listEmbeddings;
export const findEmbeddings = listEmbeddings;
export const searchEmbeddings = listEmbeddings;
export const removeEmbedding = deleteEmbedding;
export const removeEmbeddings = deleteEmbeddings;

// MessageEmbedding-prefixed aliases.
export const saveMessageEmbedding = saveEmbedding;
export const storeMessageEmbedding = saveEmbedding;
export const createMessageEmbedding = saveEmbedding;
export const addMessageEmbedding = saveEmbedding;
export const upsertMessageEmbedding = saveEmbedding;
export const listMessageEmbeddings = listEmbeddings;
export const getMessageEmbeddings = listEmbeddings;
export const findMessageEmbeddings = listEmbeddings;
export const deleteMessageEmbedding = deleteEmbedding;
export const deleteMessageEmbeddings = deleteEmbeddings;
export const removeMessageEmbedding = deleteEmbedding;
export const removeMessageEmbeddings = deleteEmbeddings;

// ---------------------------------------------------------------------------
// Ambiguity detection.
// ---------------------------------------------------------------------------
export function isAmbiguous(results: { score: number }[], margin: number = THRESHOLDS.ambiguityMargin): boolean {
  if (!Array.isArray(results) || results.length < 2) return false;
  const top = Number(results[0]?.score);
  const second = Number(results[1]?.score);
  if (!Number.isFinite(top) || !Number.isFinite(second)) return false;
  return Math.abs(top - second) <= margin;
}

export const detectAmbiguity = isAmbiguous;
export const ambiguous = isAmbiguous;
export const isAmbiguousResult = isAmbiguous;
export const detectAmbiguous = isAmbiguous;

// ---------------------------------------------------------------------------
// Search: brute-force cosine + rerank, tenant-isolated by storeId.
// ---------------------------------------------------------------------------
export async function search(
  storeId: StoreId,
  query: string,
  filters: Record<string, unknown> = {},
): Promise<{ id: string; text: string; score: number }[]> {
  const resultLimit = typeof filters.limit === "number" ? filters.limit : THRESHOLDS.resultLimit;
  const minScore = typeof filters.minScore === "number" ? filters.minScore : THRESHOLDS.minScore;

  const candidates = await listEmbeddings(storeId, filters);
  // Tenant isolation: never leak other stores.
  const scoped = candidates.filter((e) => e.storeId === storeId);

  const queryVectors = await embedTexts([query], true);
  const qv = Array.isArray(queryVectors) && queryVectors.length > 0 ? queryVectors[0] : [];
  if (!Array.isArray(qv) || qv.length === 0) {
    const out: { id: string; text: string; score: number }[] = [];
    (out as unknown as { ambiguous: boolean }).ambiguous = false;
    return out;
  }

  const scored = scoped
    .map((e) => ({ e, score: cosine(qv, e.embedding) }))
    .filter((x) => x.score >= minScore || scoped.length <= resultLimit)
    .sort((a, b) => b.score - a.score)
    .slice(0, THRESHOLDS.candidateLimit);

  // Rerank when SIE is available; otherwise keep cosine order.
  const finalScores = new Map<string, number>();
  const items = scored.map((x) => ({ id: x.e.id, text: x.e.text }));
  if (items.length > 0 && isSieConfigured()) {
    try {
      const ranked = await rerank(query, items, RERANK_INSTRUCTION);
      const list = Array.isArray(ranked) ? ranked : (ranked as { ranked?: typeof ranked }).ranked ?? [];
      for (const r of list) finalScores.set(r.id, r.score);
    } catch {
      // fall back to cosine
    }
  }
  if (finalScores.size === 0) {
    for (const x of scored) finalScores.set(x.e.id, x.score);
  }

  const results = scored
    .map((x) => ({
      id: x.e.id,
      text: x.e.text,
      score: finalScores.has(x.e.id) ? (finalScores.get(x.e.id) as number) : x.score,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, resultLimit);

  const amb = isAmbiguous(results);
  const out = results as { id: string; text: string; score: number }[] & { ambiguous: boolean };
  out.ambiguous = amb;
  return out;
}
// Workstream C: evidence retrieval helpers (re-exported from lib/sie/evidence).
export * from "./evidence";
// Owner-facing old-message search (same module; defined in ./messages, which imports cosine/embed/rerank above).
export * from "./messages";
