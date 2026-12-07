/**
 * lib/chat: an exported WhatsApp chat (.txt) read by code (B10). parse.ts splits it into messages (Android and
 * iPhone formats); pick.ts drops small talk and chooses what the inbox agent reads, so SIE calls stay few; open.ts
 * works out what the chat leaves open, from what the agent read and the shop's records as of today.
 */
export { MAX_CHAT_BYTES, parseChat, type ChatMessage, type ParsedChat } from "./parse";
export { MAX_FOR_AGENT, MAX_TEXT, guessSelf, joinRuns, namesMoney, pickMessages, type ChatBlock, type ChatPick, type SkipReason } from "./pick";
export { chatReport, type ChatReport, type OpenItem, type OpenKind, type OrderNow } from "./open";
