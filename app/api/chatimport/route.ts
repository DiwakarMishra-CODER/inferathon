import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ChatTooLargeError, parseChat, processChatImport } from "@/lib/chatimport";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { listSenders } from "@/lib/inbox";

/**
 * WhatsApp exported-chat import for this visitor's shop.
 *
 * Preview parses the file and returns only a summary (counts, participants, date range).
 * Process parses the file again on the server (client-parsed messages are never trusted),
 * saves each message once, and reads at most MAX_PROCESS_PER_RUN business messages one at a
 * time through the inbox agent. Importing never keeps a proposal, sends a message or moves money.
 *
 * Size guard: the zod text cap below is in characters (3 MiB worth). parseChat also checks the
 * true byte length with TextEncoder and the 5,000-message cap, and throws ChatTooLargeError,
 * which becomes a 413 here.
 *
 * The storeId comes ONLY from the visitor cookie (getVisitorStoreId), never from the body.
 * Chat bodies are never logged.
 */

/** Up to 60 business messages are read one by one, so this can take a while. */
export const maxDuration = 60;

const MAX_TEXT_CHARS = 3 * 1024 * 1024;
const TOO_LARGE_MESSAGE = "That chat file is over 3 MB, or has more than 5,000 messages.";

const textField = z
  .string()
  .min(1, "Choose a WhatsApp export file first.")
  .max(MAX_TEXT_CHARS, "That chat file is over 3 MB, or has more than 5,000 messages.");

const mappingEntry = z.object({
  counterpartyId: z.string().trim().min(1).max(200).nullable(),
  isSelf: z.boolean(),
});

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    text: textField,
    fileName: z.string().trim().max(255).optional(),
    dateOrder: z.enum(["DMY", "MDY"]).optional(),
  }),
  z.object({
    action: z.literal("process"),
    text: textField,
    fileName: z.string().trim().max(255).optional(),
    dateOrder: z.enum(["DMY", "MDY"]).optional(),
    mapping: z
      .record(z.string().min(1).max(200), mappingEntry)
      .refine((m) => Object.keys(m).length <= 500, "That chat has more people than one import can map. Import a smaller chat."),
  }),
]);

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Processing reads up to 60 messages through SIE per call, so it is rate-limited per shop (preview is
 * deterministic parsing only and stays unlimited). Four process runs in 10 minutes is far above honest
 * use (one import plus its capped retry) and keeps a public link from running up inference credit.
 */
const PROCESS_LIMIT = 4;
const PROCESS_WINDOW_MS = 10 * 60 * 1000;
const processRuns = new Map<string, number[]>();

function takeProcessTurn(storeId: string): boolean {
  const now = Date.now();
  const mine = (processRuns.get(storeId) ?? []).filter((t) => now - t < PROCESS_WINDOW_MS);
  if (mine.length >= PROCESS_LIMIT) {
    processRuns.set(storeId, mine);
    return false;
  }
  mine.push(now);
  processRuns.set(storeId, mine);
  return true;
}

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "That chat file could not be read." },
      { status: 400 },
    );
  }
  const input = parsed.data;

  try {
    const storeId = await getVisitorStoreId();
    await ensureStore(storeId);

    if (input.action === "preview") {
      const result = parseChat(input.text, input.dateOrder ? { dateOrder: input.dateOrder } : undefined);
      const days = result.messages.map((m) => m.at.slice(0, 10)).sort();
      return NextResponse.json({
        action: "preview",
        messageCount: result.messages.length,
        participants: result.participants,
        dateOrder: result.dateOrder,
        ambiguous: result.ambiguous,
        warnings: result.warnings,
        systemCount: result.systemCount,
        mediaCount: result.mediaCount,
        skipped: result.skipped,
        from: days[0] ?? null,
        to: days[days.length - 1] ?? null,
      });
    }

    if (!takeProcessTurn(storeId)) {
      return NextResponse.json(
        { error: "This shop has imported a lot in the last few minutes. Wait a little, then import the same file again. Nothing will duplicate." },
        { status: 429 },
      );
    }

    // Process: parse again server-side, never trust client-parsed messages. Participant mapping ids are
    // checked against this shop's own contacts; an id from anywhere else is dropped, never stored.
    const validCounterpartyIds = new Set(
      (await listSenders(storeId)).flatMap((s) => (s.id ? [s.id] : [])),
    );
    const mapping = Object.fromEntries(
      Object.entries(input.mapping).map(([sender, entry]) => [
        sender,
        {
          isSelf: entry.isSelf,
          counterpartyId:
            entry.counterpartyId !== null && validCounterpartyIds.has(entry.counterpartyId)
              ? entry.counterpartyId
              : null,
        },
      ]),
    );
    const chat = parseChat(input.text, input.dateOrder ? { dateOrder: input.dateOrder } : undefined);
    const result = await processChatImport(storeId, chat.messages, mapping);
    return NextResponse.json({
      action: "process",
      stored: result.stored,
      duplicates: result.duplicates,
      processed: result.processed,
      skippedIrrelevant: result.skippedIrrelevant,
      skippedSelf: result.skippedSelf,
      skippedSystem: result.skippedSystem,
      remaining: result.remaining,
      indexed: result.indexed,
      errors: result.errors,
      proposals: result.proposals.map((p) => ({
        changeId: p.changeId,
        sender: p.sender,
        at: p.at,
        body: truncate(p.body, 140),
      })),
    });
  } catch (error) {
    if (error instanceof ChatTooLargeError) {
      return NextResponse.json({ error: TOO_LARGE_MESSAGE }, { status: 413 });
    }
    console.error("[chatimport] could not import the chat:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "The import could not finish. Nothing was changed." }, { status: 500 });
  }
}
