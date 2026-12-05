/**
 * lib/search: evidence retrieval over the shop's messages and notes. SIE embeds the text (Qwen3-Embedding)
 * and reranks candidates (Qwen3-Reranker); code stores the vectors, computes cosine, filters by store and decides.
 * Thresholds here are starting points; check them against your own data.
 */

export const MODELS = {
  /** Dense embeddings for messages and notes (1024-dim, serverless). */
  embedding: "Qwen/Qwen3-Embedding-0.6B",
  /** Reranker for the final ordering. */
  reranker: "Qwen/Qwen3-Reranker-0.6B",
} as const;

export const THRESHOLDS = {
  /** Cosine below this: not a match. */
  minScore: 0.3,
  /** Top candidate within this of the runner-up: ambiguous. */
  ambiguityMargin: 0.05,
  /** How many candidates cosine keeps before reranking. */
  candidateLimit: 20,
  /** How many results search returns. */
  resultLimit: 10,
} as const;

/** Instruction for the reranker: what "relevant" means here. */
export const RERANK_INSTRUCTION =
  "Given a shop owner's question, rank the messages and notes by how directly they answer it.";