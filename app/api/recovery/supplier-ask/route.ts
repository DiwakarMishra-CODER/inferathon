import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { submitProposal } from "@/lib/guard";
import { allowSupplierAskDraft, proposeSupplierExtension, SupplierAskValidationError } from "@/lib/recovery";
import { today } from "@/lib/shared/clock";
import { isIsoDate } from "@/lib/shared/dates";

/** Reading with SIE or drafting with Gemini can take longer than a host's default limit. */
export const maxDuration = 60;

/**
 * Drafts a supplier extension message for the visitor's own copy and submits it to the Margin Guard. ASK_SUPPLIER
 * always needs the owner's OK (Guard rule 8), so the receipt usually waits in Approvals; if approved, the executor
 * only puts the message in the simulated outbox. No due date moves here and no money moves.
 */
const body = z.object({
  payeeId: z.string().trim().min(1).max(128),
  dueId: z.string().trim().min(1).max(128).nullable().optional(),
  requestedOn: z
    .string()
    .refine((value) => isIsoDate(value) && value >= today(), "requestedOn must be a YYYY-MM-DD date, today or later"),
  language: z.enum(["en", "hinglish", "hi"]).optional(),
});

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Send a supplier, a bill, and a requested date in YYYY-MM-DD form." }, { status: 400 });
  }
  const storeId = await getVisitorStoreId();
  try {
    await ensureStore(storeId);
    if (!allowSupplierAskDraft(storeId)) {
      return NextResponse.json(
        { error: "You've drafted a lot of supplier messages in a few minutes. Try again in a little while." },
        { status: 429 },
      );
    }
    const proposal = await proposeSupplierExtension(storeId, {
      payeeId: parsed.data.payeeId,
      dueId: parsed.data.dueId ?? null,
      requestedOn: parsed.data.requestedOn,
      language: parsed.data.language,
    });
    const receipt = await submitProposal(proposal);
    return NextResponse.json({ receipt });
  } catch (error) {
    if (error instanceof SupplierAskValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("[supplier-ask] could not draft the message:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Couldn't draft that message just now. Nothing has been sent." }, { status: 503 });
  }
}
