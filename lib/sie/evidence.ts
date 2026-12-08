/**
 * lib/sie/evidence: store-scoped, demo-run-isolated, counterparty-scoped evidence retrieval for the inbox agent.
 *
 * SIE (through @/lib/sie) embeds text (Qwen/Qwen3-Embedding-0.6B) and reranks candidates
 * (Qwen/Qwen3-Reranker-0.6B); code stores the vectors in the MessageEmbedding table, computes cosine in Node,
 * filters by storeId/demoRunId/counterpartyId (tenant isolation) and decides. Model name is stored with every
 * vector so incompatible vectors are never compared.
 *
 * Only this module's callers go through @/lib/sie; the SIE SDK is never imported here directly.
 *
 * Simulated: when SIE is not configured (or the query cannot be embedded), indexing stores nothing and
 * searchEvidence returns no hits at all, fail closed, rather than dressing zero-score candidates up as matches.
 */
import type { MessageEmbedding, StoreId } from "@/types";
import { isDatabaseConfigured, getDb } from "@/lib/shared/db";
import { isSieConfigured, liveSie } from "@/lib/sie";

// Model identifiers verified against the installed SIE SDK contract (encode/score). SIE Serverless exposes these
// under the /v1/encode and /v1/score endpoints. If a model is unavailable at runtime, the call becomes SieUnsure
// and the caller turns the message into a question (fail closed on retrieval, never a guess).
export const EMBEDDING_MODEL = "Qwen/Qwen3-Embedding-0.6B";
export const RERANKER_MODEL = "Qwen/Qwen3-Reranker-0.6B";

// Cosine helpers and thresholds mirror lib/search so behaviour stays consistent.
const MIN_SCORE = 0.3;
const AMBIGUITY_MARGIN = 0.05;
const CANDIDATE_LIMIT = 20;
const RESULT_LIMIT_DEFAULT = 10;

// ---------------------------------------------------------------------------
// In-memory fallback (no database), mirroring lib/search.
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
  createdAt: Date | string;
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

function matchesScope(e: MessageEmbedding, storeId: string, demoRunId?: string | null, counterpartyId?: string | null): boolean {
  if (e.storeId !== storeId) return false;
  if (demoRunId !== undefined && demoRunId !== null && e.demoRunId !== demoRunId) return false;
  if (counterpartyId !== undefined && counterpartyId !== null && e.counterpartyId !== counterpartyId) return false;
  return true;
}

function cosine(a: number[], b: number[]): number {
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

function hashId(storeId: string, demoRunId: string | null, counterpartyId: string | null, text: string, model: string): string {
  // Deterministic id so re-indexing the same message is idempotent.
  const raw = `${storeId}|${demoRunId ?? ""}|${counterpartyId ?? ""}|${model}|${text}`;
  let h = 0;
  for (let i = 0; i < raw.length; i++) {
    h = (h * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return `ev_${storeId.slice(0, 8)}_${h.toString(36)}`;
}

async function listStored(
  storeId: string,
  demoRunId: string | null | undefined,
  counterpartyId: string | null | undefined,
): Promise<MessageEmbedding[]> {
  if (!isDatabaseConfigured()) {
    return Array.from(MEMORY.values()).filter((e) => matchesScope(e, storeId, demoRunId, counterpartyId));
  }
  try {
    const where: Record<string, unknown> = { storeId };
    if (demoRunId !== undefined) where.demoRunId = demoRunId;
    if (counterpartyId !== undefined) where.counterpartyId = counterpartyId;
    const rows = await getDb().messageEmbedding.findMany({ where });
    const out = rows.map((r) => rowToEmbedding(r as never));
    for (const e of out) MEMORY.set(e.id, e);
    return out.filter((e) => matchesScope(e, storeId, demoRunId, counterpartyId));
  } catch {
    return Array.from(MEMORY.values()).filter((e) => matchesScope(e, storeId, demoRunId, counterpartyId));
  }
}

export interface IndexMessageResult {
  id: string;
  storeId: string;
  demoRunId: string | null;
  counterpartyId: string | null;
  text: string;
  model: string;
  reused: boolean;
}

/** Extra indexing facts for owner-facing message search: when the message itself was sent, and where it came from. */
export interface IndexMessageOpts {
  /** When the message itself was sent (as opposed to now, when it is indexed). */
  occurredAt?: Date | string | null;
  /** The source record's id (for example an ImportedMessage or Order id). Defaults to the embedding id. */
  sourceId?: string;
  /** What kind of source this is (for example "message" or a chat-import kind). Defaults to "message". */
  sourceKind?: string;
}

type IndexMessageSie = {
  embed: (model: string, texts: string[], isQuery?: boolean) => Promise<{ vectors: number[][]; info: unknown }>;
};

function isSieClient(value: IndexMessageSie | IndexMessageOpts | null | undefined): value is IndexMessageSie {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { embed?: unknown }).embed === "function"
  );
}

/**
 * Persistently index one message for a counterparty. Store-scoped, demo-run isolated and counterparty-scoped.
 * Idempotent: a message with the same store/demoRun/counterparty/text/model is reused, never re-embedded.
 * Returns the stored embedding record (or null when no vector could be produced).
 *
 * The optional fifth argument is the SIE client (tests pass a stand-in; existing callers pass nothing), and
 * `opts` may be passed either as that fifth argument or as the sixth, after the client:
 * `indexMessage(storeId, demoRunId, counterpartyId, text)` (existing callers, unchanged),
 * `indexMessage(..., text, sie, { occurredAt, sourceId, sourceKind })`, or
 * `indexMessage(..., text, { occurredAt, sourceId, sourceKind })` with the live SIE client.
 *
 * Reuse is keyed on the text: re-indexing the same text keeps the first stored record, including its
 * occurredAt. The one exception: when no occurredAt is stored yet and `opts.occurredAt` is provided, the
 * stored row's occurredAt is backfilled (updated in the database when one is configured).
 */
export async function indexMessage(
  storeId: StoreId,
  demoRunId: string | null,
  counterpartyId: string | null,
  text: string,
  sieOrOpts?: IndexMessageSie | IndexMessageOpts | null,
  opts?: IndexMessageOpts,
): Promise<MessageEmbedding | null> {
  const model = EMBEDDING_MODEL;
  const trimmed = (text ?? "").trim();
  if (!trimmed) return null;

  const suppliedSie: IndexMessageSie | null = isSieClient(sieOrOpts) ? sieOrOpts : null;
  const effectiveOpts: IndexMessageOpts = {
    ...(isSieClient(sieOrOpts) || sieOrOpts === null || sieOrOpts === undefined ? {} : sieOrOpts),
    ...(opts ?? {}),
  };
  const occurredAtIso = toOccurredIso(effectiveOpts.occurredAt ?? null);

  // Reuse an existing embedding for the same scope + text + model (no regeneration).
  const existing = (await listStored(storeId, demoRunId, counterpartyId)).find(
    (e) => e.text === trimmed && e.model === model,
  );
  if (existing) {
    // Backfill occurredAt only when the stored row has none yet; never overwrite the first message's time.
    if (occurredAtIso && !existing.occurredAt) {
      const updated: MessageEmbedding = { ...existing, occurredAt: occurredAtIso };
      if (!isDatabaseConfigured()) {
        MEMORY.set(updated.id, updated);
        return updated;
      }
      try {
        await getDb().messageEmbedding.update({
          where: { id: existing.id },
          data: { occurredAt: new Date(occurredAtIso) },
        });
        MEMORY.set(updated.id, updated);
        return updated;
      } catch {
        return existing;
      }
    }
    return existing;
  }

  // Embed via SIE (or a supplied stand-in for tests).
  let vector: number[] = [];
  const client = suppliedSie ?? (isSieConfigured() ? liveSie() : null);
  if (client) {
    try {
      const { vectors } = await client.embed(model, [trimmed], false);
      vector = Array.isArray(vectors) && vectors.length > 0 && Array.isArray(vectors[0]) ? vectors[0].map(Number) : [];
    } catch {
      vector = [];
    }
  }
  if (vector.length === 0) return null;

  const id = hashId(storeId, demoRunId, counterpartyId, trimmed, model);
  const record: MessageEmbedding = {
    id,
    storeId,
    demoRunId,
    sourceKind: effectiveOpts.sourceKind?.trim() ? effectiveOpts.sourceKind : "message",
    sourceId: effectiveOpts.sourceId?.trim() ? effectiveOpts.sourceId : id,
    counterpartyId,
    counterpartyKind: null,
    text: trimmed,
    embedding: vector,
    model,
    occurredAt: occurredAtIso,
    createdAt: new Date().toISOString(),
  };

  if (!isDatabaseConfigured()) {
    if (!MEMORY.has(id)) MEMORY.set(id, record);
    return MEMORY.get(id) ?? record;
  }
  try {
    const row = await getDb().messageEmbedding.upsert({
      where: { id },
      update: {},
      create: {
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
    // Fall back to memory; never throw for a storage hiccup.
    if (!MEMORY.has(id)) MEMORY.set(id, record);
    return MEMORY.get(id) ?? record;
  }
}

export interface EvidenceHit {
  id: string;
  text: string;
  score: number;
  model: string;
  counterpartyId: string | null;
  demoRunId: string | null;
  /** When the message itself was sent (ISO string), or null when it was never recorded. */
  occurredAt: string | null;
}

/**
 * Retrieve stored evidence for a counterparty, ranked by similarity to the query.
 * Reuses stored embeddings (never regenerates them); only the query is embedded.
 */
export async function searchEvidence(
  storeId: StoreId,
  demoRunId: string | null,
  counterpartyId: string | null,
  query: string,
  k: number = RESULT_LIMIT_DEFAULT,
  sie?: { embed: (model: string, texts: string[], isQuery?: boolean) => Promise<{ vectors: number[][]; info: unknown }>; rerank: (model: string, query: string, items: { id: string; text: string }[], instruction?: string) => Promise<{ ranked: { id: string; score: number; rank: number }[]; info: unknown }> },
): Promise<EvidenceHit[] & { ambiguous: boolean }> {
  const limit = Math.max(1, Math.floor(k || RESULT_LIMIT_DEFAULT));
  const candidates = (await listStored(storeId, demoRunId, counterpartyId)).filter(
    (e) => e.model === EMBEDDING_MODEL && Array.isArray(e.embedding) && e.embedding.length > 0,
  );

  // Embed the query (only the query; stored vectors are reused).
  const client = sie ?? (isSieConfigured() ? liveSie() : null);
  let qv: number[] = [];
  if (client) {
    try {
      const { vectors } = await client.embed(EMBEDDING_MODEL, [query], true);
      qv = Array.isArray(vectors) && vectors.length > 0 && Array.isArray(vectors[0]) ? vectors[0].map(Number) : [];
    } catch {
      qv = [];
    }
  }

  // Fail closed: without a usable query vector (no SIE client, an embed that threw, or an empty/invalid
  // vector back) there is nothing to rank by, so return no hits instead of zero-score candidates. The
  // existing `compatible.length <= limit` pass-through below would otherwise return arbitrary stored rows
  // scored 0. With a valid query vector the configured path below is unchanged.
  if (qv.length === 0 || qv.some((v) => !Number.isFinite(v))) {
    return Object.assign([] as EvidenceHit[], { ambiguous: false });
  }

  // Dimension compatibility: never compare vectors of different length/model.
  const compatible = qv.length > 0 ? candidates.filter((e) => e.embedding.length === qv.length) : candidates;

  const scored = compatible
    .map((e) => ({ e, score: qv.length > 0 ? cosine(qv, e.embedding) : 0 }))
    .filter((x) => x.score >= MIN_SCORE || compatible.length <= limit)
    .sort((a, b) => b.score - a.score)
    .slice(0, CANDIDATE_LIMIT);

  // Rerank when SIE is available.
  const finalScores = new Map<string, number>();
  const items = scored.map((x) => ({ id: x.e.id, text: x.e.text }));
  if (items.length > 0 && client) {
    try {
      const { ranked } = await client.rerank(RERANKER_MODEL, query, items, "Rank messages by how directly they support the shop owner's question.");
      for (const r of ranked ?? []) finalScores.set(r.id, r.score);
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
      model: x.e.model,
      counterpartyId: x.e.counterpartyId,
      demoRunId: x.e.demoRunId,
      occurredAt: x.e.occurredAt ?? null,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const ambiguous =
    results.length >= 2 &&
    Number.isFinite(results[0]?.score) &&
    Number.isFinite(results[1]?.score) &&
    Math.abs(results[0].score - results[1].score) <= AMBIGUITY_MARGIN;

  const out = results as EvidenceHit[] & { ambiguous: boolean };
  out.ambiguous = ambiguous;
  return out;
}

export interface ObligationCandidate {
  id: string;
  obligationType: "ORDER" | "DUE";
  counterpartyId: string | null;
  description: string;
  score: number;
  supportingMessages: EvidenceHit[];
}

/**
 * Resolve which existing obligation a vague message ("shaadi wala order") refers to, using stored evidence
 * (embeddings + reranker) for that counterparty. Returns candidate obligations with scores and the supporting
 * source messages. When two are plausible, the result is marked ambiguous so the caller asks instead of guessing.
 */
export async function resolveObligationFromEvidence(
  storeId: StoreId,
  counterpartyId: string | null,
  text: string,
): Promise<ObligationCandidate[] & { ambiguous: boolean }> {
  // Collect candidate obligations from the database (orders + unpaid dues for this counterparty).
  const obligations: { id: string; type: "ORDER" | "DUE"; description: string }[] = [];
  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      const orders = await db.order.findMany({
        where: { storeId, customerId: counterpartyId ?? undefined, status: { in: ["PENDING", "PARTIALLY_PAID", "FAILED", "ABANDONED"] } },
        orderBy: { number: "asc" },
      });
      for (const o of orders) {
        obligations.push({
          id: o.id,
          type: "ORDER",
          description: `Order #${o.number}: ${o.totalCents} paise, due ${o.dueOn ?? "no date"}`,
        });
      }
      const dues = await db.due.findMany({
        where: { storeId, payeeId: counterpartyId ?? undefined, status: { in: ["SCHEDULED", "MOVED"] } },
      });
      for (const d of dues) {
        obligations.push({
          id: d.id,
          type: "DUE",
          description: `Payment ${d.amountCents} paise due ${d.dueOn}`,
        });
      }
    } catch {
      // no obligations available
    }
  }

  if (obligations.length === 0) {
    const out = [] as unknown as ObligationCandidate[] & { ambiguous: boolean };
    out.ambiguous = false;
    return out;
  }

  // Demo-run id for this store (for evidence scoping).
  let demoRunId: string | null = null;
  if (isDatabaseConfigured()) {
    try {
      const store = await getDb().store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
      demoRunId = store?.demoRunId ?? null;
    } catch {
      demoRunId = null;
    }
  }

  const client = isSieConfigured() ? liveSie() : null;

  // Score obligations against the message text. Use embeddings when SIE is available, else keyword overlap.
  let scores: number[] = obligations.map(() => 0);
  if (client) {
    try {
      const texts = [text, ...obligations.map((o) => o.description)];
      const { vectors } = await client.embed(EMBEDDING_MODEL, texts, false);
      if (Array.isArray(vectors) && vectors.length === texts.length) {
        const qv = vectors[0].map(Number);
        scores = obligations.map((_, i) => cosine(qv, vectors[i + 1].map(Number)));
      }
      // Rerank descriptions for final ordering when possible.
      try {
        const items = obligations.map((o) => ({ id: o.id, text: o.description }));
        const { ranked } = await client.rerank(RERANKER_MODEL, text, items, "Rank obligations by how directly the message refers to them.");
        const scoreMap = new Map((ranked ?? []).map((r) => [r.id, r.score]));
        if (scoreMap.size > 0) {
          scores = obligations.map((o) => scoreMap.get(o.id) ?? scores[obligations.indexOf(o)]);
        }
      } catch {
        // keep cosine scores
      }
    } catch {
      // fall back to keyword overlap below
    }
  }
  // Keyword-overlap fallback when no scores were produced.
  if (scores.every((s) => s === 0)) {
    const lower = text.toLowerCase();
    scores = obligations.map((o) => {
      const words = o.description.toLowerCase().split(/\W+/).filter(Boolean);
      return words.reduce((acc, w) => (lower.includes(w) ? acc + 1 : acc), 0) / Math.max(words.length, 1);
    });
  }

  // Supporting source messages per candidate (scoped to counterparty).
  const supporting = await searchEvidence(storeId, demoRunId, counterpartyId, text, 5, client ?? undefined).catch(() => [] as unknown as EvidenceHit[] & { ambiguous: boolean });

  const candidates: ObligationCandidate[] = obligations
    .map((o, i) => ({
      id: o.id,
      obligationType: o.type,
      counterpartyId,
      description: o.description,
      score: Number.isFinite(scores[i]) ? scores[i] : 0,
      supportingMessages: supporting.slice(0, 3),
    }))
    .sort((a, b) => b.score - a.score);

  const ambiguous =
    candidates.length >= 2 &&
    Number.isFinite(candidates[0]?.score) &&
    Number.isFinite(candidates[1]?.score) &&
    Math.abs(candidates[0].score - candidates[1].score) <= AMBIGUITY_MARGIN;

  const out = candidates as ObligationCandidate[] & { ambiguous: boolean };
  out.ambiguous = ambiguous;
  return out;
}