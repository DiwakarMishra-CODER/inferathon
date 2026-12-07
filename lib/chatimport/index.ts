/**
 * lib/chatimport: B10 backend - deterministic WhatsApp exported-chat import.
 * parser.ts reads Android/iPhone `_chat.txt` files into messages, store.ts
 * keeps them once per store, and import.ts feeds the business-relevant ones
 * (bounded, one at a time) through the existing inbox agent as reviewable
 * proposals and into search evidence. Importing a chat never keeps a
 * proposal, moves money, or contacts anyone.
 */
export {
  ChatTooLargeError,
  MAX_CHAT_BYTES,
  MAX_CHAT_MESSAGES,
  parseChat,
  type ChatMessage,
  type ParseResult,
} from "./parser";
export {
  existingFingerprints,
  fingerprint,
  listImportedMessages,
  markProcessed,
  processedFingerprints,
  saveImportedMessages,
  __resetImportedMemoryForTests,
  type ImportedMessageRecord,
} from "./store";
export {
  MAX_PROCESS_PER_RUN,
  __resetChatImportProcessedForTests,
  isBusinessRelevant,
  processChatImport,
  type ParticipantMapping,
} from "./import";
