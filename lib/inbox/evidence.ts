/** Re-export of the SIE evidence helpers for inbox callers (module boundary: go through @/lib/sie). */
export {
  EMBEDDING_MODEL,
  RERANKER_MODEL,
  indexMessage,
  searchEvidence,
  resolveObligationFromEvidence,
  type EvidenceHit,
  type IndexMessageResult,
  type ObligationCandidate,
} from "@/lib/sie";