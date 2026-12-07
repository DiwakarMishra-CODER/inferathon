/**
 * lib/search/messages: the owner's old-message search ("Ghee wale ne rate ke baare mein kya bola tha?").
 *
 * Reuses the evidence infrastructure: stored MessageEmbedding vectors (cosine in Node, then the SIE reranker)
 * when SIE is configured, and a deterministic code-only keyword match over MessageEmbedding rows and
 * ImportedMessage rows (imported WhatsApp chats) when it is not, or when the query embedding fails.
 * Every path is filtered server-side by the storeId argument (tenant isolation): database reads carry
 * `where: { storeId }`, in-memory reads are filtered to that store, and sender/order lookups for a hit are
 * by id + storeId. When a database is configured, embeddings from a different demo run of the same store are
 * excluded (rows with a null demoRunId, such as imported or live rows, stay visible).
 *
 * Raw similarity scores never leave this module: a MessageHit carries the message, who sent it (when code can
 * resolve a name for this store), the day the message itself carries (`occurredAt ?? at ?? createdAt`),
 * where it came from, and an order link when the source id is an order of this store. Code decides the order;
 * SIE only embeds and reranks.
 */
import type { MessageEmbedding, StoreId } from "@/types";
import { isDatabaseConfigured, getDb } from "@/lib/shared/db";
import { isSieConfigured } from "@/lib/sie";
import { listImportedMessages } from "@/lib/chatimport";
import { cosine, embedTexts, listEmbeddings, rerank } from "./index";
import { MODELS, RERANK_INSTRUCTION, THRESHOLDS } from "./rules";

export interface SearchFilters {
  counterpartyId?: string | null;
  sourceKind?: string;
  from?: string; // YYYY-MM-DD inclusive, matches occurred date
  to?: string; // YYYY-MM-DD inclusive
  limit?: number; // default 10, clamp 1..25
}

export interface MessageHit {
  id: string;
  text: string;
  sender: string | null; // counterparty display name if resolvable, else null
  counterpartyId: string | null;
  counterpartyKind: string | null;
  occurredOn: string | null; // YYYY-MM-DD of the message itself (occurredAt ?? imported at), else null
  sourceKind: string;
  sourceId: string;
  orderId: string | null; // obligation link if sourceId encodes one, else null (see below)
}

// ---------------------------------------------------------------------------
// Internal candidate: one message from either source, before enrichment.
// ---------------------------------------------------------------------------

interface Candidate {
  id: string;
  text: string;
  counterpartyId: string | null;
  counterpartyKind: string | null;
  occurredOn: string | null;
  /** ISO timestamp used only to order by recency; "" when the row carries no usable date. */
  recency: string;
  sourceKind: string;
  sourceId: string;
  /** Original participant name from an imported row; used as the sender when no counterparty resolves. */
  fallbackSender: string | null;
  embedding: number[] | null;
  model: string | null;
}

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
/** How many cosine candidates the reranker sees at most. */
const RERANK_CANDIDATES = THRESHOLDS.candidateLimit; // 20

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}

function sieConfigured(): boolean {
  try {
    return isSieConfigured();
  } catch {
    return false;
  }
}

/** Query tokens: lowercased words and numbers in any script (Hindi words stay intact), de-duplicated. */
function tokenize(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/gu)
    .filter(Boolean);
  return [...new Set(tokens)];
}

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

/** The YYYY-MM-DD a value belongs to, in the shop's time (Asia/Kolkata): a database Date is UTC, so slicing it
 * would show a 00:30 IST message on the previous day. Plain written dates keep their written day. */
function dateOn(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? IST_DAY.format(value) : null;
  }
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isFinite(parsed.getTime()) ? IST_DAY.format(parsed) : null;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? IST_DAY.format(parsed) : null;
}

/** Imported rows are stored with source "whatsapp-export"; their embeddings carry sourceKind "chat-import".
 * For filtering, both names mean the same thing: a WhatsApp import. */
const CHAT_IMPORT_KINDS = new Set(["chat-import", "whatsapp-export"]);

function kindMatches(candidateKind: string, filterKind: string): boolean {
  if (candidateKind === filterKind) return true;
  return CHAT_IMPORT_KINDS.has(candidateKind) && CHAT_IMPORT_KINDS.has(filterKind);
}

/** A sortable ISO timestamp for recency ordering, or "" when the value carries no usable date. */
function isoOf(value: Date | string | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : "";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}

function isDateParam(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * The filters, applied the same way to every source. A malformed from/to is ignored rather than matched
 * against nothing. A row with no occurred date only matches when no from/to filter is given.
 */
function passesFilters(candidate: Candidate, filters: SearchFilters): boolean {
  if (filters.counterpartyId !== undefined && filters.counterpartyId !== null) {
    if (candidate.counterpartyId !== filters.counterpartyId) return false;
  }
  if (filters.sourceKind !== undefined && filters.sourceKind !== "") {
    if (!kindMatches(candidate.sourceKind, filters.sourceKind)) return false;
  }
  const from = isDateParam(filters.from) ? filters.from : null;
  const to = isDateParam(filters.to) ? filters.to : null;
  if (from !== null || to !== null) {
    if (candidate.occurredOn === null) return false;
    if (from !== null && candidate.occurredOn < from) return false;
    if (to !== null && candidate.occurredOn > to) return false;
  }
  return true;
}

/**
 * This store's current demo run, read from the Store row. Only asked when a database is configured;
 * null (unknown) means no demo-run exclusion is applied.
 */
async function currentDemoRunId(storeId: StoreId): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const store = await getDb().store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
    return store?.demoRunId ?? null;
  } catch {
    return null;
  }
}

function embeddingCandidate(e: MessageEmbedding): Candidate {
  return {
    id: e.id,
    text: e.text,
    counterpartyId: e.counterpartyId,
    counterpartyKind: e.counterpartyKind,
    occurredOn: dateOn(e.occurredAt) ?? dateOn(e.createdAt),
    recency: isoOf(e.occurredAt) || isoOf(e.createdAt),
    sourceKind: e.sourceKind,
    sourceId: e.sourceId,
    fallbackSender: null,
    embedding: Array.isArray(e.embedding) && e.embedding.length > 0 ? e.embedding : null,
    model: e.model,
  };
}

/** This store's stored embeddings, demo-run filtered and through the caller's filters. */
async function embeddingCandidates(
  storeId: StoreId,
  filters: SearchFilters,
  demoRunId: string | null,
): Promise<Candidate[]> {
  const rows = await listEmbeddings(storeId);
  return rows
    .filter((e) => e.storeId === storeId)
    .filter((e) => !(demoRunId && e.demoRunId && e.demoRunId !== demoRunId))
    .map(embeddingCandidate)
    .filter((c) => passesFilters(c, filters));
}

/** This store's imported chat messages, database UNION process memory (listImportedMessages merges both and
 * falls back to memory when the database is unusable, e.g. a not-yet-migrated table): an import that was
 * saved only in memory must still be findable in this process. Rows from a different demo run are excluded. */
async function importedCandidates(storeId: StoreId, filters: SearchFilters, demoRunId: string | null): Promise<Candidate[]> {
  try {
    const rows = await listImportedMessages(storeId, 5000);
    return rows
      .filter((row) => !(demoRunId && row.demoRunId && row.demoRunId !== demoRunId))
      .map((row) => ({
        id: row.id,
        text: row.body,
        counterpartyId: row.counterpartyId,
        counterpartyKind: null,
        occurredOn: dateOn(row.at),
        recency: isoOf(row.at),
        sourceKind: row.source,
        sourceId: row.id,
        fallbackSender: row.sender ?? null,
        embedding: null,
        model: null,
      }))
      .filter((c) => passesFilters(c, filters));
  } catch {
    return [];
  }
}

/**
 * An imported message that was also indexed as an embedding would otherwise appear twice in keyword results.
 * Drop the imported copy when an embedding carries the same text on the same day for the same counterparty
 * (or the imported row has no counterparty). Genuinely repeated messages on different days stay.
 */
function dropImportedDuplicates(embeddings: Candidate[], imported: Candidate[]): Candidate[] {
  return imported.filter(
    (imp) =>
      !embeddings.some(
        (emb) =>
          emb.text.trim().toLowerCase() === imp.text.trim().toLowerCase() &&
          emb.occurredOn !== null &&
          emb.occurredOn === imp.occurredOn &&
          (imp.counterpartyId === null || emb.counterpartyId === imp.counterpartyId),
      ),
  );
}

// ---------------------------------------------------------------------------
// Enrichment: sender name and order link, per hit (at most 25), always store-scoped.
// ---------------------------------------------------------------------------

async function resolveSender(storeId: StoreId, candidate: Candidate): Promise<string | null> {
  if (candidate.counterpartyId && isDatabaseConfigured()) {
    try {
      const db = getDb();
      const preferPayee = /payee|supplier|bill/i.test(candidate.counterpartyKind ?? "");
      const lookups = preferPayee ? (["payee", "customer"] as const) : (["customer", "payee"] as const);
      for (const kind of lookups) {
        const row =
          kind === "customer"
            ? await db.customer.findFirst({
                where: { id: candidate.counterpartyId, storeId },
                select: { name: true },
              })
            : await db.payee.findFirst({
                where: { id: candidate.counterpartyId, storeId },
                select: { name: true },
              });
        if (row?.name) return row.name;
      }
    } catch {
      // Fall through to the imported row's own sender name.
    }
  }
  return candidate.fallbackSender;
}

async function resolveOrderId(
  storeId: StoreId,
  candidate: Candidate,
  cache: Map<string, string | null>,
): Promise<string | null> {
  // Cheap and bounded: only order-shaped sources are checked, one lookup by id + storeId per hit.
  if (!isDatabaseConfigured() || !/order/i.test(candidate.sourceKind)) return null;
  const cached = cache.get(candidate.sourceId);
  if (cached !== undefined) return cached;
  let orderId: string | null = null;
  try {
    const order = await getDb().order.findFirst({
      where: { id: candidate.sourceId, storeId },
      select: { id: true },
    });
    orderId = order?.id ?? null;
  } catch {
    orderId = null;
  }
  cache.set(candidate.sourceId, orderId);
  return orderId;
}

async function toHits(storeId: StoreId, candidates: Candidate[]): Promise<MessageHit[]> {
  const orderCache = new Map<string, string | null>();
  return Promise.all(
    candidates.map(async (c) => ({
      id: c.id,
      text: c.text,
      sender: await resolveSender(storeId, c),
      counterpartyId: c.counterpartyId,
      counterpartyKind: c.counterpartyKind,
      occurredOn: c.occurredOn,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      orderId: await resolveOrderId(storeId, c, orderCache),
    })),
  );
}

// ---------------------------------------------------------------------------
// Keyword path: deterministic token/substring match, most matched tokens first, then most recent.
// ---------------------------------------------------------------------------

async function keywordCandidates(
  storeId: StoreId,
  query: string,
  filters: SearchFilters,
  limit: number,
): Promise<Candidate[]> {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const demoRunId = await currentDemoRunId(storeId);
  const [embeddings, imported] = await Promise.all([
    embeddingCandidates(storeId, filters, demoRunId),
    importedCandidates(storeId, filters, demoRunId),
  ]);
  const candidates = [...embeddings, ...dropImportedDuplicates(embeddings, imported)];

  const scored = candidates
    .map((c) => {
      const lower = c.text.toLowerCase();
      return { c, matched: tokens.filter((t) => lower.includes(t)).length };
    })
    .filter((x) => x.matched > 0);

  scored.sort((a, b) => {
    if (b.matched !== a.matched) return b.matched - a.matched;
    if (a.c.recency !== b.c.recency) return a.c.recency < b.c.recency ? 1 : -1;
    return a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0;
  });

  return scored.slice(0, limit).map((x) => x.c);
}

async function keywordHits(
  storeId: StoreId,
  query: string,
  filters: SearchFilters,
  limit: number,
): Promise<MessageHit[]> {
  return toHits(storeId, await keywordCandidates(storeId, query, filters, limit));
}

/**
 * Keyword-only message search over this store's embeddings and imported messages. Same hit shape as
 * {@link searchMessages}; used directly when SIE is unavailable or the query cannot be embedded.
 */
export async function keywordSearchMessages(
  storeId: StoreId,
  query: string,
  filters?: SearchFilters,
): Promise<{ hits: MessageHit[]; mode: "keyword"; sieConfigured: boolean }> {
  const configured = sieConfigured();
  const trimmed = typeof query === "string" ? query.trim() : "";
  if (!trimmed) return { hits: [], mode: "keyword", sieConfigured: configured };
  const hits = await keywordHits(storeId, trimmed, filters ?? {}, clampLimit(filters?.limit));
  return { hits, mode: "keyword", sieConfigured: configured };
}

// ---------------------------------------------------------------------------
// Semantic path: embed the query once, cosine over this store's compatible vectors, rerank the top 20.
// Returns null when there is nothing semantic to rank with (no query vector, or no compatible rows),
// so the caller falls back to keyword instead of answering nothing.
// ---------------------------------------------------------------------------

async function semanticHits(
  storeId: StoreId,
  query: string,
  filters: SearchFilters,
  limit: number,
): Promise<MessageHit[] | null> {
  let queryVector: number[] = [];
  try {
    const vectors = await embedTexts([query], true);
    queryVector = Array.isArray(vectors) && vectors.length > 0 && Array.isArray(vectors[0]) ? vectors[0] : [];
  } catch {
    return null;
  }
  if (!Array.isArray(queryVector) || queryVector.length === 0) return null;

  const demoRunId = await currentDemoRunId(storeId);
  const candidates = (await embeddingCandidates(storeId, filters, demoRunId)).filter(
    (c) => c.model === MODELS.embedding && c.embedding !== null && c.embedding.length === queryVector.length,
  );
  if (candidates.length === 0) return null;

  const scored = candidates
    .map((c) => ({ c, score: cosine(queryVector, c.embedding as number[]) }))
    .sort((a, b) => b.score - a.score);

  // With more rows than the owner asked for, drop clear non-matches; if that empties the list, keyword decides.
  let kept = scored;
  if (scored.length > limit) {
    kept = scored.filter((x) => x.score >= THRESHOLDS.minScore);
    if (kept.length === 0) return null;
  }

  const top = kept.slice(0, RERANK_CANDIDATES);

  // Rerank when SIE can; the helper falls back to the cosine order when it cannot.
  const rerankScores = new Map<string, number>();
  try {
    const ranked = await rerank(
      query,
      top.map((x) => ({ id: x.c.id, text: x.c.text })),
      RERANK_INSTRUCTION,
    );
    const list = Array.isArray(ranked) ? ranked : [];
    for (const r of list) rerankScores.set(r.id, r.score);
  } catch {
    // Keep the cosine order.
  }

  const finalScore = (x: { c: Candidate; score: number }): number =>
    rerankScores.has(x.c.id) ? (rerankScores.get(x.c.id) as number) : x.score;

  const ordered = [...top].sort((a, b) => finalScore(b) - finalScore(a));
  return toHits(storeId, ordered.slice(0, limit).map((x) => x.c));
}

/**
 * Search this store's old messages by meaning (SIE embeddings + reranker) when SIE is configured, else by
 * exact words. An empty query matches nothing and embeds nothing. Scores are never exposed in the hits.
 */
export async function searchMessages(
  storeId: StoreId,
  query: string,
  filters?: SearchFilters,
): Promise<{ hits: MessageHit[]; mode: "semantic" | "keyword"; sieConfigured: boolean }> {
  const configured = sieConfigured();
  const trimmed = typeof query === "string" ? query.trim() : "";
  if (!trimmed) return { hits: [], mode: "keyword", sieConfigured: configured };

  const effectiveFilters = filters ?? {};
  const limit = clampLimit(effectiveFilters.limit);

  if (configured) {
    const hits = await semanticHits(storeId, trimmed, effectiveFilters, limit);
    if (hits !== null) {
      // Imported rows have no vector until indexed; semantic mode must not make them invisible.
      // Top up spare slots with exact-word imported hits the semantic pass did not return.
      // Only vectorless imported rows (model and embedding both null) may top up: embedding rows
      // that the semantic pass excluded for a wrong model/dimension (or a below-threshold cosine)
      // must not leak back in through the keyword path.
      if (hits.length >= limit) return { hits, mode: "semantic", sieConfigured: configured };
      const extraCandidates = (await keywordCandidates(storeId, trimmed, effectiveFilters, limit)).filter(
        (c) => c.model === null && c.embedding === null,
      );
      const extra = await toHits(storeId, extraCandidates);
      const seen = new Set(hits.map((h) => h.id));
      const merged = [...hits];
      for (const hit of extra) {
        if (merged.length >= limit) break;
        if (seen.has(hit.id)) continue;
        if (merged.some((h) => h.text.trim().toLowerCase() === hit.text.trim().toLowerCase() && h.occurredOn === hit.occurredOn)) continue;
        seen.add(hit.id);
        merged.push(hit);
      }
      return { hits: merged, mode: "semantic", sieConfigured: configured };
    }
  }

  const hits = await keywordHits(storeId, trimmed, effectiveFilters, limit);
  return { hits, mode: "keyword", sieConfigured: configured };
}
