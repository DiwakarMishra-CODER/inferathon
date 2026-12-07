import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { listSenders } from "@/lib/inbox";
import { MAX_QUERY_LENGTH, SearchBusyError, SearchNotReadyError, searchMessages } from "@/lib/search";
import { SieStopped } from "@/lib/sie";

/** SIE models can take 20 to 30 seconds to wake after a quiet spell. */
export const maxDuration = 60;

/**
 * Search old messages (B11): one question, answered from this visitor's kept messages with SIE's embeddings and
 * reranker. Read-only. The storeId comes only from the visitor cookie, never from the body.
 */
const body = z.object({ query: z.string().trim().min(1).max(MAX_QUERY_LENGTH) });

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: `Type a question of up to ${MAX_QUERY_LENGTH} characters.` }, { status: 400 });
  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    const result = await searchMessages(storeId, parsed.data.query);
    const names = new Map((await listSenders(storeId).catch(() => [])).filter((c) => c.id).map((c) => [c.id as string, c.name]));
    return NextResponse.json({ ...result, hits: result.hits.map((h) => ({ ...h, from: h.counterpartyId ? (names.get(h.counterpartyId) ?? null) : null })) });
  } catch (error) {
    if (error instanceof SearchNotReadyError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof SearchBusyError) return NextResponse.json({ error: error.message }, { status: 429 });
    if (error instanceof SieStopped) return NextResponse.json({ error: "SIE isn't answering just now. Try again in a minute." }, { status: 503 });
    console.error("[search] could not search:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Couldn't search your messages just now." }, { status: 503 });
  }
}
