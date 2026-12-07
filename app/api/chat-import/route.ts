import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_CHAT_BYTES, chatReport, guessSelf, parseChat, pickMessages } from "@/lib/chat";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { isInboxReady, readChatMessages, shopAndContacts } from "@/lib/inbox";
import { SieStopped } from "@/lib/sie";

/** Up to 8 messages, three at a time; SIE can take 20 to 30 seconds to wake after a quiet spell. */
export const maxDuration = 120;

/**
 * Read a whole chat (B10). "preview" only splits the file by code (no SIE): who's in it, which messages name money,
 * what's skipped. "read" sends those messages to the inbox agent and returns what the chat leaves open. Nothing is
 * saved. The storeId comes only from the visitor cookie.
 */
const body = z.object({
  text: z.string().min(1).max(MAX_CHAT_BYTES),
  /** The shop's own name in the chat; omitted: code guesses; null: read every side. */
  self: z.string().max(120).nullable().optional(),
  mode: z.enum(["preview", "read"]),
});

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an exported WhatsApp chat (.txt) of up to 1 MB." }, { status: 400 });
  const { text, mode } = parsed.data;
  const chat = parseChat(text);
  if (chat.messages.length === 0) {
    return NextResponse.json({ error: "No WhatsApp messages found in that file. In WhatsApp, open the chat, tap More, then Export chat, Without media." }, { status: 400 });
  }
  if (mode === "read" && !isInboxReady()) return NextResponse.json({ error: "Reading messages needs SIE, and SIE_API_KEY is missing." }, { status: 503 });
  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    const { shopName, names } = await shopAndContacts(storeId);
    const self = parsed.data.self === undefined ? guessSelf(chat.participants, shopName, names) : parsed.data.self;
    if (self !== null && !chat.participants.includes(self)) return NextResponse.json({ error: "That name isn't in the chat." }, { status: 400 });
    const pick = pickMessages(chat, self);
    const preview = { format: chat.format, participants: chat.participants, self, read: pick.read, skipped: pick.skipped, total: pick.total };
    if (mode === "preview") return NextResponse.json(preview);

    const reading = await readChatMessages(storeId, pick.read.map((b) => ({ sender: b.sender, text: b.text, sentOn: b.sentOn })));
    const report = chatReport(pick.read, reading.results, reading.today, reading.openOrders);
    const results = reading.results.map((r) => (r ? { kind: r.kind, status: r.status, title: r.proposal?.title ?? null, credits: r.totalCredits } : null));
    return NextResponse.json({ ...preview, report, results, notRead: reading.notRead, today: reading.today });
  } catch (error) {
    if (error instanceof SieStopped) return NextResponse.json({ error: "SIE isn't answering just now. Try again in a minute." }, { status: 503 });
    console.error("[chat-import] could not read the chat:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Couldn't read that chat just now." }, { status: 503 });
  }
}
