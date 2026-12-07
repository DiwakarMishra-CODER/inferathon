/**
 * B11: search the shop's old messages ("Ghee wale ne rate ke baare mein kya bola tha?").
 *
 * Kept inbox messages are stored with an SIE embedding (lib/inbox keeps them, lib/sie indexes them). Here SIE embeds
 * only the question and reranks the closest messages; code scopes the search to this visitor's copy of the shop (its
 * store and demo run), limits how often a visitor can search, and labels each match by its score. Read-only: a search
 * never changes anything.
 */
import type { StoreId } from "@/types";
import { isDatabaseConfigured, getDb } from "@/lib/shared/db";
import { realNow } from "@/lib/shared/clock";
import { isSieConfigured, liveSie, searchEvidence } from "@/lib/sie";
import { MODELS, THRESHOLDS } from "./rules";

/** The longest question searched: a search box, not a document. */
export const MAX_QUERY_LENGTH = 200;
/** Searches one visitor may run in 10 minutes: each one costs an SIE embed and a rerank. */
const PER_VISITOR = 30;
const WINDOW_MS = 10 * 60 * 1000;

export type MatchStrength = "Strong" | "Close" | "Weak";

export interface MessageHit {
  id: string;
  text: string;
  score: number;
  strength: MatchStrength;
  counterpartyId: string | null;
}

export interface MessageSearch {
  query: string;
  hits: MessageHit[];
  /** The top two are too close to tell apart: the page says so instead of picking one. */
  ambiguous: boolean;
  /** Which SIE models did the work, shown on the page. */
  models: { embedding: string; reranker: string };
}

export class SearchBusyError extends Error {
  constructor() {
    super("You've searched a lot in a few minutes. Try again in a little while.");
    this.name = "SearchBusyError";
  }
}

export class SearchNotReadyError extends Error {
  constructor() {
    super("Search isn't set up yet: SIE_API_KEY is missing.");
    this.name = "SearchNotReadyError";
  }
}

type EvidenceSie = NonNullable<Parameters<typeof searchEvidence>[5]>;

/** How sure a match is, from its score (rules.ts holds the cut-off). */
export function strengthOf(score: number): MatchStrength {
  if (score >= 0.6) return "Strong";
  if (score >= THRESHOLDS.minScore) return "Close";
  return "Weak";
}

/** The question as searched: one line, trimmed, at most MAX_QUERY_LENGTH characters. */
export function cleanQuery(query: string): string {
  return query.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
}

const recent = new Map<StoreId, number[]>();

function takeTurn(storeId: StoreId): void {
  const now = realNow().getTime();
  const mine = (recent.get(storeId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (mine.length >= PER_VISITOR) throw new SearchBusyError();
  mine.push(now);
  recent.set(storeId, mine);
}

/** For tests only. */
export function resetSearchLimitsForTests(): void {
  recent.clear();
}

/** The demo run messages were kept under: a reset starts a new run, so old runs' messages never show. */
async function demoRunOf(storeId: StoreId): Promise<string | null> {
  if (!isDatabaseConfigured()) return null;
  const store = await getDb().store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
  return store?.demoRunId ?? null;
}

export function isSearchReady(): boolean {
  return isSieConfigured();
}

/**
 * Finds this shop's kept messages that best answer the question. Throws SearchNotReadyError without SIE and
 * SearchBusyError over the limit; an empty question returns no hits without calling SIE.
 */
export async function searchMessages(storeId: StoreId, query: string, sie?: EvidenceSie, demoRunId?: string | null): Promise<MessageSearch> {
  const q = cleanQuery(query);
  const models = { embedding: MODELS.embedding, reranker: MODELS.reranker };
  if (!q) return { query: q, hits: [], ambiguous: false, models };
  const client = sie ?? (isSieConfigured() ? liveSie() : null);
  if (!client) throw new SearchNotReadyError();
  takeTurn(storeId);
  const run = demoRunId !== undefined ? demoRunId : await demoRunOf(storeId);
  const found = await searchEvidence(storeId, run, null, q, THRESHOLDS.resultLimit, client);
  const hits = found
    .filter((h) => h.text.trim().length > 0)
    .map((h) => ({ id: h.id, text: h.text, score: Math.round(h.score * 1000) / 1000, strength: strengthOf(h.score), counterpartyId: h.counterpartyId }));
  return { query: q, hits, ambiguous: Boolean(found.ambiguous) && hits.length >= 2, models };
}
