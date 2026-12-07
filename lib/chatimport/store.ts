/**
 * lib/chatimport/store: idempotent storage for imported WhatsApp chat
 * messages (table `ImportedMessage`, orchestrator-owned schema).
 *
 * Idempotency: a message's fingerprint is sha256(`${storeId}|${at}|${sender}|${body}`)
 * (see `fingerprint` below), unique per store in the database. Re-importing
 * the same or an overlapping export never duplicates a row, while two genuine
 * messages with the same text at different times stay distinct. The processor
 * also asks `existingFingerprints` BEFORE saving, so messages that were
 * already imported are never re-read by the inbox agent.
 *
 * When no database is configured (local tests, DB-less runs) rows live in a
 * module-level memory map keyed by store+fingerprint instead, mirroring the
 * fallback pattern in lib/sie. This module never imports lib/inbox, lib/sie,
 * lib/upi or the Guard: it only stores evidence.
 */
import { createHash } from "node:crypto";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import type { ChatMessage } from "./parser";

/** sha256 hex of `${storeId}|${at}|${sender}|${body}` - the dedupe identity of one message. */
export function fingerprint(storeId: string, msg: { sender: string; at: string; body: string }): string {
  return createHash("sha256").update(`${storeId}|${msg.at}|${msg.sender}|${msg.body}`, "utf8").digest("hex");
}

/**
 * One stored imported message, as this module returns it.
 * `at` is the parser's ISO string in the memory path; rows read back from
 * the database carry the instant in UTC (`...Z`) because the column is a
 * DateTime. `source` is always "whatsapp-export" for this importer.
 */
export interface ImportedMessageRecord {
  id: string;
  storeId: string;
  fingerprint: string;
  sender: string;
  body: string;
  at: string;
  counterpartyId: string | null;
  demoRunId: string | null;
  processedAt: string | null;
  source: string;
}

const SOURCE = "whatsapp-export";
const DB_CHUNK = 1000;
const DEFAULT_LIST_LIMIT = 500;

type MemoryRow = ImportedMessageRecord;

const MEMORY = new Map<string, MemoryRow>();

function memoryKey(storeId: string, fp: string): string {
  return `${storeId}|${fp}`;
}

function toRecord(storeId: string, msg: ChatMessage, fp: string, counterpartyId: string | null): MemoryRow {
  return {
    id: `im_${fp}`,
    storeId,
    fingerprint: fp,
    sender: msg.sender,
    body: msg.body,
    at: msg.at,
    counterpartyId,
    demoRunId: null,
    processedAt: null,
    source: SOURCE,
  };
}

/** Fingerprints this process has marked read (memory fallback for `processedAt`). */
const MEMORY_PROCESSED = new Set<string>();

function saveToMemory(rows: MemoryRow[]): number {
  let saved = 0;
  for (const row of rows) {
    const key = memoryKey(row.storeId, row.fingerprint);
    if (!MEMORY.has(key)) {
      MEMORY.set(key, row);
      saved += 1;
    }
  }
  return saved;
}

/**
 * Which of `fingerprints` already exist for this store (database union
 * in-memory fallback). The processor calls this BEFORE saving so that
 * already-imported messages are not re-read by the inbox agent.
 */
export async function existingFingerprints(storeId: string, fingerprints: string[]): Promise<Set<string>> {
  const unique = [...new Set(fingerprints)];
  const found = new Set<string>();
  for (const fp of unique) {
    if (MEMORY.has(memoryKey(storeId, fp))) found.add(fp);
  }
  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      for (let i = 0; i < unique.length; i += DB_CHUNK) {
        const chunk = unique.slice(i, i + DB_CHUNK);
        const rows = await db.importedMessage.findMany({
          where: { storeId, fingerprint: { in: chunk } },
          select: { fingerprint: true },
        });
        for (const row of rows) found.add(row.fingerprint);
      }
    } catch {
      // Fall back to whatever memory knows; never fail an import on a lookup.
    }
  }
  return found;
}

/**
 * Save messages once per store. `saved` counts rows written by this call;
 * `duplicates` counts every input message that was already stored (or
 * repeated within this same call), so saved + duplicates === messages.length.
 * `counterpartyBySender` maps the WhatsApp display name to the shop's
 * counterparty id (null for the owner/self and for unmapped senders).
 */
export async function saveImportedMessages(
  storeId: string,
  messages: ChatMessage[],
  counterpartyBySender?: Record<string, string | null>,
): Promise<{ saved: number; duplicates: number }> {
  const seenInBatch = new Set<string>();
  const rows: MemoryRow[] = [];
  for (const msg of messages) {
    const fp = fingerprint(storeId, msg);
    if (seenInBatch.has(fp)) continue;
    seenInBatch.add(fp);
    rows.push(toRecord(storeId, msg, fp, counterpartyBySender?.[msg.sender] ?? null));
  }

  if (isDatabaseConfigured() && rows.length > 0) {
    try {
      const db = getDb();
      // Stamp the shop's current demo run so a reset copy never sees a previous run's imports in search.
      let demoRunId: string | null = null;
      try {
        const store = await db.store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
        demoRunId = store?.demoRunId ?? null;
      } catch {
        demoRunId = null;
      }
      for (const row of rows) row.demoRunId = demoRunId;
      let saved = 0;
      for (let i = 0; i < rows.length; i += DB_CHUNK) {
        const chunk = rows.slice(i, i + DB_CHUNK);
        const result = await db.importedMessage.createMany({
          data: chunk.map((row) => ({
            id: row.id,
            storeId: row.storeId,
            fingerprint: row.fingerprint,
            sender: row.sender,
            body: row.body,
            at: new Date(row.at),
            counterpartyId: row.counterpartyId,
            demoRunId: row.demoRunId,
            processedAt: null,
            source: row.source,
          })),
          skipDuplicates: true,
        });
        saved += result.count;
      }
      // Mirror into memory so this process dedupes consistently even if the
      // database later hiccups, matching the lib/sie evidence pattern.
      saveToMemory(rows);
      return { saved, duplicates: messages.length - saved };
    } catch {
      // Database present but unusable for this store (e.g. no such Store row
      // in DB-less tests with a stray DATABASE_URL): fall through to memory
      // so the import still dedupes within this process.
    }
  }

  const saved = saveToMemory(rows);
  return { saved, duplicates: messages.length - saved };
}

/**
 * Minimal listing for tests and dedupe checks: up to `limit` rows for this
 * store (default 500), oldest first by `at`, database and memory merged by
 * fingerprint. Shape is `ImportedMessageRecord` above.
 */
export async function listImportedMessages(storeId: string, limit?: number): Promise<ImportedMessageRecord[]> {
  const take = Math.max(1, Math.floor(limit ?? DEFAULT_LIST_LIMIT));
  const byFingerprint = new Map<string, ImportedMessageRecord>();
  for (const row of MEMORY.values()) {
    if (row.storeId === storeId) byFingerprint.set(row.fingerprint, row);
  }
  if (isDatabaseConfigured()) {
    try {
      const rows = await getDb().importedMessage.findMany({
        where: { storeId },
        orderBy: { at: "asc" },
        take,
      });
      for (const row of rows) {
        byFingerprint.set(row.fingerprint, {
          id: row.id,
          storeId: row.storeId,
          fingerprint: row.fingerprint,
          sender: row.sender,
          body: row.body,
          at: row.at instanceof Date ? row.at.toISOString() : String(row.at),
          counterpartyId: row.counterpartyId,
          demoRunId: row.demoRunId ?? null,
          processedAt: row.processedAt instanceof Date ? row.processedAt.toISOString() : (row.processedAt ?? null),
          source: row.source,
        });
      }
    } catch {
      // Memory rows above are the fallback.
    }
  }
  return [...byFingerprint.values()]
    .sort((a, b) => a.at.localeCompare(b.at) || a.fingerprint.localeCompare(b.fingerprint))
    .slice(0, take);
}

/** Test hook: forget every in-memory row (database rows are untouched). */
export function __resetImportedMemoryForTests(): void {
  MEMORY.clear();
  MEMORY_PROCESSED.clear();
}

/**
 * Which of `fingerprints` were already read by the inbox agent (durable `processedAt` in the database,
 * union the in-memory fallback set). The processor uses this, not process-local memory alone, so a
 * restart or redeploy between runs can never re-read a message and save a second proposal for it.
 */
export async function processedFingerprints(storeId: string, fingerprints: string[]): Promise<Set<string>> {
  const unique = [...new Set(fingerprints)];
  const found = new Set<string>();
  for (const fp of unique) {
    // The row's own processedAt is the truth in memory mode too, not only the side set:
    // a restart that loses the sets but keeps the rows still must not re-read.
    const row = MEMORY.get(memoryKey(storeId, fp));
    if (MEMORY_PROCESSED.has(memoryKey(storeId, fp)) || (row?.processedAt !== null && row?.processedAt !== undefined)) found.add(fp);
  }
  if (isDatabaseConfigured()) {
    try {
      const db = getDb();
      for (let i = 0; i < unique.length; i += DB_CHUNK) {
        const chunk = unique.slice(i, i + DB_CHUNK);
        const rows = await db.importedMessage.findMany({
          where: { storeId, fingerprint: { in: chunk }, processedAt: { not: null } },
          select: { fingerprint: true },
        });
        for (const row of rows) found.add(row.fingerprint);
      }
    } catch {
      // Memory set above is the fallback; never fail an import on a lookup.
    }
  }
  return found;
}

/** Mark messages as read by the agent (durable where a database is configured, memory otherwise). */
export async function markProcessed(storeId: string, fingerprints: string[]): Promise<void> {
  const unique = [...new Set(fingerprints)];
  // Real processing time (metadata set by the database path below as `new Date()`), never a business/demo date.
  const processedAt = new Date().toISOString();
  for (const fp of unique) {
    MEMORY_PROCESSED.add(memoryKey(storeId, fp));
    const row = MEMORY.get(memoryKey(storeId, fp));
    if (row && row.processedAt === null) row.processedAt = processedAt;
  }
  if (!isDatabaseConfigured() || unique.length === 0) return;
  try {
    const db = getDb();
    for (let i = 0; i < unique.length; i += DB_CHUNK) {
      const chunk = unique.slice(i, i + DB_CHUNK);
      await db.importedMessage.updateMany({
        where: { storeId, fingerprint: { in: chunk }, processedAt: null },
        data: { processedAt: new Date() },
      });
    }
  } catch {
    // The memory set still prevents re-reads in this process.
  }
}
