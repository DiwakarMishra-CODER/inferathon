import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ensureStore, getVisitorStoreId } from "@/lib/demo";
import { searchMessages, type SearchFilters } from "@/lib/search";
import { realNow } from "@/lib/shared/clock";
import { isIsoDate } from "@/lib/shared/dates";

/**
 * Old-message search for this visitor's shop: GET /api/search?q=&counterpartyId=&from=&to=&sourceKind=&limit=
 *
 * The storeId comes ONLY from the visitor cookie (getVisitorStoreId), never from the query.
 * Scores never leave lib/search: hits carry the message, who sent it, its day and where it came from.
 */

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must use YYYY-MM-DD.")
  .refine(isIsoDate, "That date does not exist. Use a real day in YYYY-MM-DD form.");

const querySchema = z
  .object({
    q: z.string().trim().min(1, "Write what you are looking for.").max(300, "Keep the search to 300 characters or fewer."),
    counterpartyId: z.string().trim().min(1).max(200).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    sourceKind: z.string().trim().min(1).max(64).optional(),
    limit: z.coerce.number().int().min(1).max(25).default(10),
  })
  .refine((d) => !d.from || !d.to || d.from <= d.to, {
    message: "The from date is after the to date.",
    path: ["from"],
  });

/**
 * In-memory limiter, mirroring the inbox agent's in lib/inbox/index.ts: at most 30 searches in
 * 10 minutes per shop and 600 a day across all visitors. Search can call SIE, so a public link
 * must not be able to run up credit. One server process; enough for the demo.
 */
const PER_STORE = 30;
const WINDOW_MS = 10 * 60 * 1000;
const PER_DAY = 600;

const recent = new Map<string, number[]>();
let day = { key: "", count: 0 };

/** True when this shop already searched too much just now (and counts this search otherwise). */
function overSearchLimit(storeId: string): boolean {
  const now = realNow().getTime();
  const key = new Date(now).toISOString().slice(0, 10);
  if (day.key !== key) day = { key, count: 0 };
  if (day.count >= PER_DAY) return true;
  const mine = (recent.get(storeId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (mine.length >= PER_STORE) return true;
  mine.push(now);
  recent.set(storeId, mine);
  if (recent.size > 5_000) recent.delete(recent.keys().next().value!);
  day.count += 1;
  return false;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const raw: Record<string, string> = { q: params.get("q") ?? "" };
  for (const key of ["counterpartyId", "from", "to", "sourceKind", "limit"] as const) {
    const value = params.get(key);
    if (value !== null && value.trim() !== "") raw[key] = value;
  }

  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "That search could not be read." },
      { status: 400 },
    );
  }
  const { q, counterpartyId, from, to, sourceKind, limit } = parsed.data;

  const filters: SearchFilters = { limit };
  if (counterpartyId !== undefined) filters.counterpartyId = counterpartyId;
  if (from !== undefined) filters.from = from;
  if (to !== undefined) filters.to = to;
  if (sourceKind !== undefined) filters.sourceKind = sourceKind;

  try {
    const storeId = await getVisitorStoreId();
    if (overSearchLimit(storeId)) {
      return NextResponse.json(
        { error: "Too many searches just now. Try again in a little while." },
        { status: 429 },
      );
    }
    await ensureStore(storeId);
    const result = await searchMessages(storeId, q, filters);
    return NextResponse.json({ hits: result.hits, mode: result.mode, sieConfigured: result.sieConfigured });
  } catch (error) {
    console.error("[search] could not search:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Search could not finish. Nothing was changed." }, { status: 500 });
  }
}
