import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxResult } from "@/types";

// after() needs a live Next.js request; here it runs the callback on the next tick, like after the response.
const afterCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    afterCalls.count += 1;
    void Promise.resolve().then(task);
  },
}));

const mocks = vi.hoisted(() => {
  class InboxBusyError extends Error {}
  class SieStopped extends Error {}
  // The real parser's refusal rule, reduced to the words these tests use: a refusal word with no acceptance
  // word. "theek hai" alongside "nahi" is neither, so nothing is marked on it.
  const parseSupplierResponse = vi.fn((text: string) => {
    const refused = /\b(?:no|nahi|nahin)\b/i.test(text) && !/\b(?:ok|okay|theek|yes|fine|done)\b/i.test(text);
    return { accepted: !refused && /\b(?:theek|ok|yes)\b/i.test(text), refused, date: null, vague: false, note: null };
  });
  return {
    InboxBusyError,
    SieStopped,
    parseSupplierResponse,
    getVisitorStoreId: vi.fn(async () => "store_cookie"),
    ensureStore: vi.fn(async () => "existing" as const),
    isInboxReady: vi.fn(() => true),
    readForwardedMessage: vi.fn(async (): Promise<InboxResult> => ({
      sender: "Doodhwala Dairy",
      source: "TEXT",
      original: "Nahi, 10 tareekh ko hi payment chahiye",
      english: null,
      kind: "nothing_to_do",
      confidence: 0.9,
      runnerUp: null,
      fields: {},
      amountCents: null,
      date: null,
      from: { kind: "SUPPLIER", id: "payee_doodh", name: "Doodhwala Dairy" },
      status: "NO_ACTION",
      questions: [],
      proposal: null,
      impact: null,
      trace: [],
      totalMs: 0,
      totalCredits: 0,
      changeId: null,
    })),
    handleSupplierResponse: vi.fn(
      async (): Promise<{
        recoveryActionId: string | null;
        status: "REFUSED";
        newDueOn: null;
        dueId: string | null;
        payeeId: string;
        message: string;
      }> => ({
        recoveryActionId: "ra-1",
        status: "REFUSED",
        newDueOn: null,
        dueId: "due-1",
        payeeId: "payee_doodh",
        message: "payee_doodh refused the delay.",
      }),
    ),
    replan: vi.fn(async () => ({ storeId: "store_cookie", trigger: "supplier-refusal", changed: true, skipped: false, skipReason: null, plan: null })),
  };
});

vi.mock("@/lib/demo", () => ({
  getVisitorStoreId: mocks.getVisitorStoreId,
  ensureStore: mocks.ensureStore,
}));
vi.mock("@/lib/inbox", () => ({
  INBOX_SAMPLES: [],
  InboxBusyError: mocks.InboxBusyError,
  isInboxReady: mocks.isInboxReady,
  readForwardedMessage: mocks.readForwardedMessage,
}));
vi.mock("@/lib/sie", () => ({ SieStopped: mocks.SieStopped }));
vi.mock("@/lib/recovery", () => ({
  handleSupplierResponse: mocks.handleSupplierResponse,
  parseSupplierResponse: mocks.parseSupplierResponse,
  replan: mocks.replan,
}));

const { POST } = await import("./route");
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/inbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

/** The inbox result the route sees, with the sender and words swapped per test. */
async function readAs(original: string, from: InboxResult["from"] = { kind: "SUPPLIER", id: "payee_doodh", name: "Doodhwala Dairy" }) {
  const base = await mocks.readForwardedMessage();
  mocks.readForwardedMessage.mockResolvedValueOnce({ ...base, original, from });
}

describe("POST /api/inbox supplier refusal", () => {
  beforeEach(() => {
    mocks.handleSupplierResponse.mockClear();
    mocks.handleSupplierResponse.mockResolvedValue({
      recoveryActionId: "ra-1",
      status: "REFUSED" as const,
      newDueOn: null,
      dueId: "due-1",
      payeeId: "payee_doodh",
      message: "payee_doodh refused the delay.",
    });
    mocks.replan.mockClear();
    mocks.parseSupplierResponse.mockClear();
    mocks.readForwardedMessage.mockClear();
  });

  it("marks the waiting ask REFUSED and replans when the supplier refuses more time", async () => {
    await readAs("Nahi, 10 tareekh ko hi payment chahiye");
    const res = await post({ sender: "Doodhwala Dairy", text: "Nahi, 10 tareekh ko hi payment chahiye" });
    expect(res.status).toBe(200);
    expect(mocks.handleSupplierResponse).toHaveBeenCalledWith("store_cookie", "payee_doodh", "Nahi, 10 tareekh ko hi payment chahiye");
    await vi.waitFor(() => expect(mocks.replan).toHaveBeenCalledWith("store_cookie", "supplier-refusal"));
    // Through after(), so the replan isn't cut off when the response ends.
    expect(afterCalls.count).toBeGreaterThan(0);
  });

  it("leaves an acceptance to the Keep path: nothing is marked or replanned here", async () => {
    await readAs("theek hai, 12 ko de dena");
    const res = await post({ sender: "Doodhwala Dairy", text: "theek hai, 12 ko de dena" });
    expect(res.status).toBe(200);
    expect(mocks.handleSupplierResponse).not.toHaveBeenCalled();
    expect(mocks.replan).not.toHaveBeenCalled();
  });

  it("marks nothing on words that could be either answer", async () => {
    await readAs("nahi, theek hai, 12 ko de dena");
    const res = await post({ sender: "Doodhwala Dairy", text: "nahi, theek hai, 12 ko de dena" });
    expect(res.status).toBe(200);
    expect(mocks.handleSupplierResponse).not.toHaveBeenCalled();
    expect(mocks.replan).not.toHaveBeenCalled();
  });

  it("does not replan when no waiting ask was marked", async () => {
    mocks.handleSupplierResponse.mockResolvedValueOnce({
      recoveryActionId: null,
      status: "REFUSED" as const,
      newDueOn: null,
      dueId: null,
      payeeId: "payee_doodh",
      message: "payee_doodh refused the delay.",
    });
    await readAs("Nahi, 10 tareekh ko hi payment chahiye");
    const res = await post({ sender: "Doodhwala Dairy", text: "Nahi, 10 tareekh ko hi payment chahiye" });
    expect(res.status).toBe(200);
    expect(mocks.handleSupplierResponse).toHaveBeenCalledTimes(1);
    expect(mocks.replan).not.toHaveBeenCalled();
  });

  it("still answers 200 when recording the refusal fails", async () => {
    mocks.handleSupplierResponse.mockRejectedValueOnce(new Error("db down"));
    await readAs("Nahi, 10 tareekh ko hi payment chahiye");
    const res = await post({ sender: "Doodhwala Dairy", text: "Nahi, 10 tareekh ko hi payment chahiye" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.original).toBe("Nahi, 10 tareekh ko hi payment chahiye");
    expect(mocks.replan).not.toHaveBeenCalled();
  });
});
