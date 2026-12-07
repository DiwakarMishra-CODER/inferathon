/**
 * lib/chat: an exported WhatsApp chat (.txt) read by code (B10). parse.ts splits it into messages (Android and
 * iPhone formats); pick.ts drops small talk and chooses what the inbox agent reads, so SIE calls stay few.
 */
export { MAX_CHAT_BYTES, parseChat, type ChatMessage, type ParsedChat } from "./parse";
export { MAX_FOR_AGENT, MAX_TEXT, joinRuns, namesMoney, pickMessages, type ChatBlock, type ChatPick, type SkipReason } from "./pick";
