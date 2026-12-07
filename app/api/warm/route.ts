import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { warmModels } from "@/lib/inbox";
import { isSieConfigured, liveSie } from "@/lib/sie";
import { realNow } from "@/lib/shared/clock";
import { getEnv } from "@/lib/shared/env";

/**
 * Wakes every SIE model, so the first judge's voice note or bill photo doesn't wait for one to load (that can take
 * minutes). An uptime pinger calls it every 10 minutes around demos and judging:
 * GET /api/warm?key=<CRON_SECRET>. It answers at once and wakes the models afterwards; a second call within a few
 * minutes is skipped, so a pinger set too often can't spend credit twice. About 80 to 100 SIE credits a round.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MIN_GAP_MS = 4 * 60 * 1000;
let lastRun = 0;

function authorized(request: NextRequest): boolean {
  const secret = getEnv().CRON_SECRET;
  if (!secret) return false;
  const given = request.nextUrl.searchParams.get("key") ?? request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function GET(request: NextRequest) {
  const headers = { "cache-control": "no-store" };
  if (!authorized(request)) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers });
  if (!isSieConfigured()) return NextResponse.json({ ok: false, error: "SIE isn't set up." }, { status: 503, headers });
  const now = realNow().getTime();
  if (now - lastRun < MIN_GAP_MS) return NextResponse.json({ ok: true, skipped: "warmed a few minutes ago" }, { headers });
  lastRun = now;
  after(async () => {
    const results = await warmModels(liveSie());
    const slow = results.filter((r) => r.ms > 10_000).map((r) => `${r.model.split("/").pop()} ${Math.round(r.ms / 1000)} s`);
    const failed = results.filter((r) => !r.ok).map((r) => `${r.model.split("/").pop()}: ${r.note}`);
    console.info(`[warm] ${results.filter((r) => r.ok).length} of ${results.length} models answered${slow.length ? `; slow: ${slow.join(", ")}` : ""}${failed.length ? `; failed: ${failed.join(" | ")}` : ""}`);
  });
  return NextResponse.json({ ok: true, warming: 9 }, { headers });
}
