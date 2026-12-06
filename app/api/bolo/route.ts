import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { answerBoloQuestion } from "@/lib/bolo";

/** Reading with SIE or drafting with Gemini can take longer than a host's default limit. */
export const maxDuration = 60;

/**
 * Bolo questions: one question (typed, or transcribed by /api/bolo/transcribe), answered read-only from this
 * visitor's own shop numbers. Action commands are refused, owed amounts come from code, and everything else
 * goes to the Ask engine (lib/ai). Speaking never sends a message and never moves money.
 *
 * Cross-store safety: the storeId comes ONLY from the visitor cookie (getVisitorStoreId), never from the body.
 */
// 1000 chars, matching the transcript box in BoloPanel: a full 30-second spoken question is often over 300.
const body = z.object({ question: z.string().trim().min(1).max(1000) });

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send a question of up to 1000 characters." }, { status: 400 });
  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    return NextResponse.json({ answer: await answerBoloQuestion(storeId, parsed.data.question) });
  } catch (error) {
    console.error("[bolo] could not answer:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Couldn't read your numbers just now." }, { status: 503 });
  }
}
