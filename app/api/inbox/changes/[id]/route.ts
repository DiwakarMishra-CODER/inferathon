import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getVisitorStoreId } from "@/lib/demo";
import { decideShortPayment, discardChange, keepChange } from "@/lib/inbox";

/** The owner keeps or discards a change the inbox agent proposed, on their own copy of the shop. */
const body = z.object({ decision: z.enum(["KEEP", "DISCARD", "ACCEPT_SHORT", "ASK_REST"]) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: "Use Keep or Discard for a regular proposal. For a short payment, choose Accept deduction, Ask for the rest, or Discard." },
      { status: 400 },
    );
  }
  const { id } = await params;
  const storeId = await getVisitorStoreId();
  try {
    const decision = parsed.data.decision === "KEEP"
      ? await keepChange(storeId, id)
      : parsed.data.decision === "DISCARD"
        ? await discardChange(storeId, id)
        : await decideShortPayment(storeId, id, parsed.data.decision);
    if (decision.ok) revalidatePath("/", "layout");
    return NextResponse.json(decision, { status: decision.ok ? 200 : 409 });
  } catch (error) {
    console.error("[inbox] could not apply the decision:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, message: "Couldn't save that just now. Nothing was changed." }, { status: 500 });
  }
}
