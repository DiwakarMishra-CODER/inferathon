/**
 * A per-visitor limit on Bolo transcription, mirroring lib/ai/limit.ts: at most 8 recordings in 10 minutes and
 * 40 a day per visitor. In memory (one server), which is enough for a demo and keeps a public link from running
 * up SIE credit. Typed questions are limited inside lib/ai instead.
 */

const WINDOWS = [
  { ms: 10 * 60 * 1000, max: 8 },
  { ms: 24 * 60 * 60 * 1000, max: 40 },
] as const;

const seen = new Map<string, number[]>();
const ipSeen = new Map<string, number[]>();
const IP_WINDOWS = [{ ms: 10 * 60 * 1000, max: 20 }] as const;
const GLOBAL_WINDOWS = [{ ms: 10 * 60 * 1000, max: 120 }] as const;
const GLOBAL_KEY = "__all__";

function fresh(map: Map<string, number[]>, key: string, longest: number, now: number): number[] {
  const times = (map.get(key) ?? []).filter((t) => now - t < longest);
  map.set(key, times);
  return times;
}

function overLimit(times: readonly number[], windows: readonly { ms: number; max: number }[], now: number): boolean {
  return windows.some((w) => times.filter((t) => now - t < w.ms).length >= w.max);
}

function take(map: Map<string, number[]>, key: string, windows: readonly { ms: number; max: number }[], now: number): boolean {
  const longest = windows.at(-1)!.ms;
  const times = fresh(map, key, longest, now);
  const over = overLimit(times, windows, now);
  if (!over) times.push(now);
  if (map.size > 5_000) map.delete(map.keys().next().value!);
  return !over;
}

/** True if this visitor may record another question now (and counts it). */
export function allowBoloTranscription(visitor: string, now = Date.now()): boolean {
  return take(seen, visitor, WINDOWS, now);
}

/**
 * The same check keyed by client IP, plus one global bucket. The visitor cookie is unsigned and freely
 * mintable, so a per-visitor limit alone cannot protect SIE credit: rotating cookies must not reset the
 * budget. At most 20 recordings per IP and 120 overall in 10 minutes (in memory, one server).
 */
export function allowBoloTranscriptionByIp(ip: string, now = Date.now()): boolean {
  const key = ip || "unknown";
  const ipTimes = fresh(ipSeen, key, IP_WINDOWS[0]!.ms, now);
  const globalTimes = fresh(ipSeen, GLOBAL_KEY, GLOBAL_WINDOWS[0]!.ms, now);
  if (overLimit(ipTimes, IP_WINDOWS, now) || overLimit(globalTimes, GLOBAL_WINDOWS, now)) return false;
  ipTimes.push(now);
  globalTimes.push(now);
  if (ipSeen.size > 5_000) ipSeen.delete(ipSeen.keys().next().value!);
  return true;
}

/** Tests only. */
export function resetBoloLimitsForTests(): void {
  seen.clear();
  ipSeen.clear();
}
