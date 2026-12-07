import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/shared/db", () => ({
  isDatabaseConfigured: () => false,
  getDb: () => null,
}));

import type { ChatMessage } from "./parser";
import {
  MAX_PROCESS_PER_RUN,
  __resetChatImportProcessedForTests,
  isBusinessRelevant,
  processChatImport,
  type ParticipantMapping,
} from "./import";
import {
  __resetImportedMemoryForTests,
  existingFingerprints,
  fingerprint,
  listImportedMessages,
  saveImportedMessages,
} from "./store";

function makeMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    sender: "Ravi Sharma",
    at: "2026-12-06T10:24:00+05:30",
    body: "kal payment bhej dunga",
    system: false,
    mediaOmitted: false,
    line: 1,
    ...overrides,
  };
}

beforeEach(() => {
  __resetImportedMemoryForTests();
  __resetChatImportProcessedForTests();
});

describe("fingerprint", () => {
  it("is stable for the same store, sender, time and body", () => {
    const msg = makeMsg();
    const a = fingerprint("store-1", msg);
    const b = fingerprint("store-1", { sender: msg.sender, at: msg.at, body: msg.body });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs when the time, body or store differs", () => {
    const msg = makeMsg();
    const base = fingerprint("store-1", msg);
    expect(fingerprint("store-1", { ...msg, at: "2026-12-06T10:25:00+05:30" })).not.toBe(base);
    expect(fingerprint("store-1", { ...msg, body: "dusra sandesh" })).not.toBe(base);
    expect(fingerprint("store-2", msg)).not.toBe(base);
  });
});

describe("saveImportedMessages (memory path, no database)", () => {
  it("saves once and counts re-saves as duplicates, keeping counterparty ids", async () => {
    const storeId = "store-save-1";
    const messages = [
      makeMsg({ line: 1 }),
      makeMsg({ line: 2, at: "2026-12-06T11:00:00+05:30", body: "dusra sandesh", sender: "Meena Gupta" }),
    ];
    const mapping: Record<string, string | null> = { "Ravi Sharma": "cp-ravi", "Meena Gupta": null };

    const first = await saveImportedMessages(storeId, messages, mapping);
    expect(first).toEqual({ saved: 2, duplicates: 0 });

    const second = await saveImportedMessages(storeId, messages, mapping);
    expect(second).toEqual({ saved: 0, duplicates: 2 });

    const listed = await listImportedMessages(storeId);
    expect(listed).toHaveLength(2);
    expect(listed[0]).toMatchObject({ sender: "Ravi Sharma", counterpartyId: "cp-ravi", source: "whatsapp-export" });
    expect(listed[1]).toMatchObject({ sender: "Meena Gupta", counterpartyId: null });

    const existing = await existingFingerprints(storeId, messages.map((m) => fingerprint(storeId, m)));
    expect(existing.size).toBe(2);
  });

  it("counts a repeated message inside one call as a duplicate", async () => {
    const storeId = "store-save-2";
    const msg = makeMsg();
    const result = await saveImportedMessages(storeId, [msg, { ...msg, line: 9 }]);
    expect(result).toEqual({ saved: 1, duplicates: 1 });
  });
});

describe("isBusinessRelevant", () => {
  it("skips system lines and media placeholders", () => {
    expect(isBusinessRelevant(makeMsg({ sender: "", system: true, body: "group created" }))).toBe(false);
    expect(isBusinessRelevant(makeMsg({ body: "<Media omitted>", mediaOmitted: true }))).toBe(false);
  });

  it("skips pure greetings, thanks, acknowledgements and emoji-only bodies", () => {
    expect(isBusinessRelevant(makeMsg({ body: "Namaste ji" }))).toBe(false);
    expect(isBusinessRelevant(makeMsg({ body: "ok thanks" }))).toBe(false);
    expect(isBusinessRelevant(makeMsg({ body: "👍" }))).toBe(false);
    expect(isBusinessRelevant(makeMsg({ body: "हाँ ठीक है" }))).toBe(false);
  });

  it("keeps money, date and order signals in English, Hinglish and Hindi", () => {
    expect(isBusinessRelevant(makeMsg({ body: "Kal ₹5,000 bhej dunga" }))).toBe(true);
    expect(isBusinessRelevant(makeMsg({ body: "Payment UTR 123456789012 se bhej diya" }))).toBe(true);
    expect(isBusinessRelevant(makeMsg({ body: "mahine ke end tak de dena" }))).toBe(true);
    expect(isBusinessRelevant(makeMsg({ body: "10 litre doodh kharab tha, adjust kar dena" }))).toBe(true);
    expect(isBusinessRelevant(makeMsg({ body: "ok payment bhej dena" }))).toBe(true);
    expect(isBusinessRelevant(makeMsg({ body: "कल पैसे भेज देना" }))).toBe(true);
  });

  it("prefers relevant when unsure rather than dropping a possible commitment", () => {
    expect(isBusinessRelevant(makeMsg({ body: "Dukaan par aaj bahut bheed thi" }))).toBe(true);
  });
});

describe("processChatImport with injected read/index", () => {
  const mapping: Record<string, ParticipantMapping> = {
    "Ravi Sharma": { counterpartyId: "cp-ravi", isSelf: false },
    Lakshmi: { counterpartyId: null, isSelf: true },
  };

  function chatFixture(): ChatMessage[] {
    return [
      makeMsg({ line: 5, at: "2026-12-06T12:00:00+05:30", body: "Bill mein ₹2,000 adjust kar dena" }),
      makeMsg({ line: 1, body: "Namaste 🙏" }),
      makeMsg({ line: 2, sender: "", system: true, body: "Messages and calls are end-to-end encrypted." }),
      makeMsg({ line: 3, sender: "Lakshmi", body: "Theek hai, kal de dena" }),
      makeMsg({ line: 4, body: "<Media omitted>", mediaOmitted: true }),
      makeMsg({ line: 6, sender: "Meena Gupta", at: "2026-12-06T13:00:00+05:30", body: "Kal 20 kg peda ready kar dena" }),
      makeMsg({ line: 7 }),
    ];
  }

  it("reads fresh relevant messages in time order, skips self/system/smalltalk, indexes and collects proposals", async () => {
    const storeId = "store-process-1";
    const read = vi.fn(async (_storeId: string, input: { sender: string; text: string; at: string }) => ({
      changeId: `change-${input.sender}-${input.at}`,
    }));
    const index = vi.fn(async () => ({ id: "ev-1" }));

    const result = await processChatImport(storeId, chatFixture(), mapping, { read, index });

    expect(result.stored).toBe(7);
    expect(result.duplicates).toBe(0);
    expect(result.skippedSystem).toBe(1);
    expect(result.skippedSelf).toBe(1);
    expect(result.skippedIrrelevant).toBe(2);
    expect(result.remaining).toBe(0);
    expect(result.errors).toEqual([]);
    expect(result.processed).toBe(3);
    expect(result.indexed).toBe(3);
    expect(index).toHaveBeenCalledTimes(3);

    const readInputs = read.mock.calls.map((call) => call[1]);
    expect(readInputs.map((i) => i.sender)).toEqual(["Ravi Sharma", "Ravi Sharma", "Meena Gupta"]);
    expect(readInputs.map((i) => i.at)).toEqual(["2026-12-06", "2026-12-06", "2026-12-06"]);
    expect(readInputs.some((i) => i.sender === "Lakshmi")).toBe(false);

    expect(result.proposals).toHaveLength(3);
    expect(result.proposals[0]).toMatchObject({
      changeId: "change-Ravi Sharma-2026-12-06",
      sender: "Ravi Sharma",
      body: "kal payment bhej dunga",
      at: "2026-12-06T10:24:00+05:30",
    });
    expect(result.proposals.every((p) => p.changeId !== null)).toBe(true);
  });

  it("does not re-read or re-index on a second run of the same export", async () => {
    const storeId = "store-process-2";
    const read1 = vi.fn(async () => ({ changeId: "change-1" }));
    const index1 = vi.fn(async () => ({ id: "ev-1" }));
    const first = await processChatImport(storeId, chatFixture(), mapping, { read: read1, index: index1 });
    expect(first.processed).toBe(3);

    const read2 = vi.fn(async () => ({ changeId: "change-2" }));
    const index2 = vi.fn(async () => ({ id: "ev-2" }));
    const second = await processChatImport(storeId, chatFixture(), mapping, { read: read2, index: index2 });

    expect(read2).not.toHaveBeenCalled();
    expect(index2).not.toHaveBeenCalled();
    expect(second.processed).toBe(0);
    expect(second.stored).toBe(0);
    expect(second.duplicates).toBe(7);
    expect(second.proposals).toEqual([]);
    expect(second.indexed).toBe(0);
  });

  it("does not re-read after the process-local cache is cleared (restart: processedAt is the truth)", async () => {
    const storeId = "store-process-restart";
    const msg = makeMsg();
    const read1 = vi.fn(async () => ({ changeId: "change-1" }));
    const index1 = vi.fn(async () => ({ id: "ev-1" }));
    const first = await processChatImport(storeId, [msg], mapping, { read: read1, index: index1 });
    expect(first.processed).toBe(1);

    // The durable marker is on the stored row (memory path here; the database column in prod).
    const listed = await listImportedMessages(storeId);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.processedAt).not.toBeNull();
    expect(typeof listed[0]?.processedAt).toBe("string");

    // Simulate a restart: only the import module's in-process cache is forgotten.
    // Store rows (and their processedAt) survive, so the message must not be re-read.
    __resetChatImportProcessedForTests();

    const read2 = vi.fn(async () => ({ changeId: "change-2" }));
    const index2 = vi.fn(async () => ({ id: "ev-2" }));
    const second = await processChatImport(storeId, [msg], mapping, { read: read2, index: index2 });
    expect(read2).not.toHaveBeenCalled();
    expect(index2).not.toHaveBeenCalled();
    expect(second.processed).toBe(0);
    expect(second.proposals).toEqual([]);
  });

  it("keeps a proposal entry with a null changeId when the agent saves none", async () => {
    const storeId = "store-process-3";
    const read = vi.fn(async () => ({ changeId: null }));
    const index = vi.fn(async () => undefined);
    const result = await processChatImport(storeId, [makeMsg()], mapping, { read, index });
    expect(result.processed).toBe(1);
    expect(result.proposals).toEqual([
      { changeId: null, sender: "Ravi Sharma", at: "2026-12-06T10:24:00+05:30", body: "kal payment bhej dunga" },
    ]);
    expect(result.indexed).toBe(1);
  });

  it("records per-message read errors and continues", async () => {
    const storeId = "store-process-4";
    const ok = makeMsg({ line: 1, body: "kal payment bhej dunga" });
    const bad = makeMsg({ line: 2, at: "2026-12-06T11:00:00+05:30", body: "₹2,000 bhej dunga" });
    const read = vi.fn(async (_storeId: string, input: { text: string }) => {
      if (input.text.includes("₹2,000")) throw new Error("agent exploded");
      return { changeId: "change-ok" };
    });
    const index = vi.fn(async () => ({ id: "ev-1" }));

    const result = await processChatImport(storeId, [bad, ok], mapping, { read, index });
    expect(result.processed).toBe(1);
    expect(result.indexed).toBe(1);
    expect(result.proposals).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("agent exploded");
    expect(result.errors[0]).toContain("Ravi Sharma");
  });

  it("records index errors, keeps the proposal, and does not re-read on retry", async () => {
    const storeId = "store-process-5";
    const read = vi.fn(async () => ({ changeId: "change-1" }));
    const index = vi.fn(async () => {
      throw new Error("embedder down");
    });
    const first = await processChatImport(storeId, [makeMsg()], mapping, { read, index });
    expect(first.processed).toBe(1);
    expect(first.indexed).toBe(0);
    expect(first.proposals).toHaveLength(1);
    expect(first.errors[0]).toContain("embedder down");

    const read2 = vi.fn(async () => ({ changeId: "change-2" }));
    const second = await processChatImport(storeId, [makeMsg()], mapping, { read: read2, index });
    expect(read2).not.toHaveBeenCalled();
    expect(second.processed).toBe(0);
  });

  it("caps reads per run, reports the remainder, and a retry reads exactly the remainder", async () => {
    const storeId = "store-process-6";
    const total = MAX_PROCESS_PER_RUN + 5;
    const messages: ChatMessage[] = Array.from({ length: total }, (_, i) =>
      makeMsg({
        line: i + 1,
        at: `2026-12-06T${String(10 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00+05:30`,
        body: `Kal ₹${1000 + i} bhej dunga ${i}`,
      }),
    );
    const readBodies1: string[] = [];
    const read1 = vi.fn(async (_storeId: string, input: { text: string }) => {
      readBodies1.push(input.text);
      return { changeId: "c" };
    });
    const index = vi.fn(async () => ({ id: "ev" }));

    const first = await processChatImport(storeId, messages, mapping, { read: read1, index });
    expect(first.processed).toBe(MAX_PROCESS_PER_RUN);
    expect(first.indexed).toBe(MAX_PROCESS_PER_RUN);
    expect(first.remaining).toBe(5);
    expect(first.proposals).toHaveLength(MAX_PROCESS_PER_RUN);
    expect(first.stored).toBe(total);

    const readBodies2: string[] = [];
    const read2 = vi.fn(async (_storeId: string, input: { text: string }) => {
      readBodies2.push(input.text);
      return { changeId: "c" };
    });
    const second = await processChatImport(storeId, messages, mapping, { read: read2, index });
    expect(second.processed).toBe(5);
    expect(second.remaining).toBe(0);
    expect(readBodies2).toHaveLength(5);
    expect(readBodies2.some((b) => readBodies1.includes(b))).toBe(false);
  });
});
