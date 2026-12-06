import { NextResponse } from "next/server";

/**
 * Lightweight ping endpoint for external uptime monitors (e.g. UptimeRobot, cron-job.org).
 * - Zero database queries (avoids Supabase pool exhaustion).
 * - Zero authentication requirements.
 * - No external API or payment provider calls.
 * - Zero sensitive data exposure.
 * Opened every 10 minutes by an uptime pinger, so the server stays warm and the first visitor doesn't wait.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  return NextResponse.json({ ok: true, pong: true }, { headers: NO_STORE });
}

export async function HEAD() {
  return new NextResponse(null, { status: 200, headers: NO_STORE });
}
