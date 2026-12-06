import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { choosePlaysAs, NotAContact, unlinkPhone, whatsAppView } from "@/lib/whatsapp";

/**
 * Real WhatsApp for this visitor's copy of the shop: GET its link and latest messages (the inbox polls it), POST who
 * the visitor's phone plays (a new link code until it's linked), DELETE to unlink the phone.
 */
export const dynamic = "force-dynamic";

const OFF = { error: "Real WhatsApp isn't set up on this copy of tmrw." };
const body = z.object({ playsAs: z.string().trim().min(1).max(80) });

async function storeId() {
  const id = await getVisitorStoreId();
  await ensureStore(id);
  return id;
}

function failed(error: unknown) {
  console.error("[whatsapp] link:", error instanceof Error ? error.message : error);
  return NextResponse.json({ error: "Couldn't reach the database just now. Try again." }, { status: 500 });
}

/** Polled every few seconds by /inbox: read only, so it doesn't note a visit each time. */
export async function GET() {
  try {
    const view = await whatsAppView(await getVisitorStoreId());
    return view ? NextResponse.json({ view }, { headers: { "cache-control": "no-store" } }) : NextResponse.json(OFF, { status: 404 });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Pick who your phone plays." }, { status: 400 });
  try {
    const view = await choosePlaysAs(await storeId(), parsed.data.playsAs);
    return view ? NextResponse.json({ view }) : NextResponse.json(OFF, { status: 404 });
  } catch (error) {
    if (error instanceof NotAContact) return NextResponse.json({ error: error.message }, { status: 400 });
    return failed(error);
  }
}

export async function DELETE() {
  try {
    const view = await unlinkPhone(await storeId());
    return view ? NextResponse.json({ view }) : NextResponse.json(OFF, { status: 404 });
  } catch (error) {
    return failed(error);
  }
}
