/**
 * lib/sie: the Superlinked Inference Engine (SIE), the hackathon's sponsor tool. Small open models for reading voice
 * notes and photos, tidying Hinglish into English, choosing what a message is about and pulling out its fields.
 * Only this module imports the SIE SDK (ESLint enforces it). The rules that use the answers live in lib/inbox.
 */
export { SieStopped, SieUnsure, isSieConfigured, liveSie, parseGuardAnswer, type GuardVerdict, type PersonalSpan, type SieApi, type SieCallInfo, type SieEmbedResult, type SieRerankResult } from "./client";
export { OUTGOING_GUARD_MODEL, checkOutgoing, type OutgoingCheck, type OutgoingPurpose } from "./outgoing";
export {
  EMBEDDING_MODEL,
  RERANKER_MODEL,
  indexMessage,
  searchEvidence,
  resolveObligationFromEvidence,
  type IndexMessageResult,
  type EvidenceHit,
  type ObligationCandidate,
} from "./evidence";
