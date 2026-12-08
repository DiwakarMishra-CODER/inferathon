import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ActionProposal } from "@/types";
import type { SieApi } from "@/lib/sie";
import { createExecutor } from "./executor";
import { ExecutionError } from "./flow";

/** The ASK_SUPPLIER and SEND_REMINDER executors against a fake database. */

const info = { ms: 900, credits: 3 };

/** SIE's guard model answering one verdict, as Qwen3Guard does ("Unsafe", "Unethical Acts"). */
function guardSays(verdict: "Safe" | "Unsafe" | "Controversial", categories: string[] = []): SieApi {
  return { guard: async (model: string) => ({ verdict, categories, info: { model, ...info } }) } as unknown as SieApi;
}

/** A guard that records every text it is asked to read and answers per text, so tests can see the FINAL body. */
function capturingGuard(verdictFor: (reply: string) => "Safe" | "Unsafe" | "Controversial") {
  const calls: string[] = [];
  const sie = {
    guard: async (model: string, _request: string, reply: string) => {
      calls.push(reply);
      const verdict = verdictFor(reply);
      return {
        verdict,
        categories: verdict === "Safe" ? [] : verdict === "Unsafe" ? ["Unethical Acts"] : ["PII"],
        info: { model, ...info },
      };
    },
  } as unknown as SieApi;
  return { sie, calls };
}

const askSupplier: ActionProposal = {
  id: "prop_test",
  storeId: "st_test",
  type: "ASK_SUPPLIER",
  target: { kind: "PAYEE", id: "payee_ghee", label: "Ghee Shakkar Traders" },
  amountCents: 42_000_00,
  proposedBy: { kind: "AGENT", agent: "RECOVERY" },
  idempotencyKey: "run_test:ASK_SUPPLIER:payee_ghee:1",
  sequence: 1,
  draftText: "Namaste Ghee Shakkar Traders, the approved text.",
  params: { payeeId: "payee_ghee", dueId: "due_ghee_2026-12-18", message: "Namaste Ghee Shakkar Traders, the approved text." },
  createdAt: "2026-12-03T10:00:00+05:30",
  demoDate: "2026-12-03",
};

const reminderOrder = {
  id: "ord_12",
  number: 12,
  totalCents: 4_800_000,
  netCents: 0,
  customer: { name: "Shubh Vivah Caterers", email: "shubh@example.test" },
  store: { name: "Chashni Sweets" },
};

const sendReminder: ActionProposal = {
  id: "prop_reminder",
  storeId: "st_test",
  type: "SEND_REMINDER",
  target: { kind: "ORDER", id: "ord_12", label: "Order #12" },
  amountCents: 4_800_000,
  proposedBy: { kind: "AGENT", agent: "RECOVERY" },
  idempotencyKey: "run_test:SEND_REMINDER:ord_12:1",
  sequence: 1,
  draftText: "Namaste, kindly settle order #12 here: {payment_link}",
  params: { orderId: "ord_12", customerId: "cust_shubh", channel: "SIMULATED_OUTBOX" },
  createdAt: "2026-12-03T10:00:00+05:30",
  demoDate: "2026-12-03",
};

/**
 * A fake database whose $transaction stages writes and rolls them back on failure, like the real one:
 * if the work throws, none of the rows created inside it survive.
 */
function fakeDb(
  payee: { id: string; name: string } | null,
  options: { failRecoveryAction?: boolean; order?: typeof reminderOrder | null } = {},
) {
  const created: Array<Record<string, unknown>> = [];
  const recoveryCreated: Array<Record<string, unknown>> = [];
  const attempts: Array<Record<string, unknown>> = [];
  const order = options.order ?? null;
  const outboxCreate = async ({ data }: { data: Record<string, unknown> }) => {
    created.push(data);
    return data;
  };
  const recoveryCreate = async ({ data }: { data: Record<string, unknown> }) => {
    if (options.failRecoveryAction) throw new Error("recovery action insert failed");
    recoveryCreated.push(data);
    return data;
  };
  const tx = {
    outboxMessage: { create: outboxCreate },
    recoveryAction: { create: recoveryCreate },
    paymentAttempt: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        attempts.push(create);
        return create;
      },
    },
    order: { findFirst: async () => order, updateMany: async () => ({ count: 1 }) },
  };
  const db = {
    payee: { findFirst: async () => payee },
    order: { findFirst: async () => order },
    outboxMessage: { create: outboxCreate },
    recoveryAction: { create: recoveryCreate },
    $transaction: async (work: (txClient: typeof tx) => Promise<unknown>) => {
      const createdBefore = created.length;
      const recoveryBefore = recoveryCreated.length;
      const attemptsBefore = attempts.length;
      try {
        return await work(tx);
      } catch (error) {
        created.length = createdBefore;
        recoveryCreated.length = recoveryBefore;
        attempts.length = attemptsBefore;
        throw error;
      }
    },
  } as unknown as PrismaClient;
  return { db, created, recoveryCreated, attempts };
}

describe("executor ASK_SUPPLIER", () => {
  it("puts the approved text in the simulated outbox with no order id, and records the WAITING ask with it", async () => {
    const { db, created, recoveryCreated } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const result = await createExecutor(db, { sie: guardSays("Safe") })(askSupplier);
    expect(created).toEqual([
      {
        storeId: "st_test",
        proposalId: "prop_test",
        orderId: null,
        to: "Ghee Shakkar Traders",
        subject: "Message to Ghee Shakkar Traders",
        body: "Namaste Ghee Shakkar Traders, the approved text.",
        checkoutUrl: "",
        upiRequestId: null,
        simulated: true,
      },
    ]);
    expect(recoveryCreated).toHaveLength(1);
    expect(recoveryCreated[0]).toMatchObject({
      id: "prop_test_ra",
      storeId: "st_test",
      kind: "ASK_SUPPLIER",
      status: "WAITING",
      targetKind: "PAYEE",
      targetId: "payee_ghee",
      payeeId: "payee_ghee",
      orderId: null,
      dueId: "due_ghee_2026-12-18",
      amountCents: 42_000_00,
      message: "Namaste Ghee Shakkar Traders, the approved text.",
      maxAttempts: 3,
    });
    expect(recoveryCreated[0]?.expiresAt).toBeInstanceOf(Date);
    expect(result.detail).toBe("Asked Ghee Shakkar Traders for more time (simulated). No payment date was changed. Checked by Qwen3Guard-Gen-4B on SIE: safe.");
    expect(result.paymentIds).toEqual([]);
  });

  it("writes nothing when recording the WAITING ask fails: the outbox row rolls back with it", async () => {
    const { db, created, recoveryCreated } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" }, { failRecoveryAction: true });
    await expect(createExecutor(db, { sie: guardSays("Safe") })(askSupplier)).rejects.toThrow("recovery action insert failed");
    expect(created).toEqual([]);
    expect(recoveryCreated).toEqual([]);
  });

  it("fails plainly when the supplier is no longer there", async () => {
    const { db, created, recoveryCreated } = fakeDb(null);
    await expect(createExecutor(db, { sie: null })(askSupplier)).rejects.toBeInstanceOf(ExecutionError);
    expect(created).toEqual([]);
    expect(recoveryCreated).toEqual([]);
  });

  it("sends nothing when the guard model flags the message, and says why", async () => {
    const { db, created, recoveryCreated } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const run = createExecutor(db, { sie: guardSays("Unsafe", ["Unethical Acts"]) })(askSupplier);
    await expect(run).rejects.toThrow("Message to Ghee Shakkar Traders: Qwen3Guard-Gen-4B on SIE flagged it as unsafe (Unethical Acts), so it wasn't sent.");
    expect(created).toEqual([]);
    expect(recoveryCreated).toEqual([]);
  });

  it("sends nothing when the guard model can't answer (fails closed)", async () => {
    const { db, created, recoveryCreated } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    const down = { guard: async () => Promise.reject(new Error("gateway timeout")) } as unknown as SieApi;
    const quiet = { error: console.error };
    console.error = () => undefined;
    await expect(createExecutor(db, { sie: down })(askSupplier)).rejects.toBeInstanceOf(ExecutionError);
    console.error = quiet.error;
    expect(created).toEqual([]);
    expect(recoveryCreated).toEqual([]);
  });

  it("sends nothing from a copy without SIE (fails closed)", async () => {
    const { db, created, recoveryCreated } = fakeDb({ id: "payee_ghee", name: "Ghee Shakkar Traders" });
    await expect(createExecutor(db, { sie: null })(askSupplier)).rejects.toThrow(
      "Message to Ghee Shakkar Traders: The safety check isn't set up on this copy (SIE is missing), so it wasn't sent.",
    );
    expect(created).toEqual([]);
    expect(recoveryCreated).toEqual([]);
  });
});

describe("executor SEND_REMINDER", () => {
  it("guard reads the FINAL body, payment link included, and that exact body is sent", async () => {
    const { db, created } = fakeDb(null, { order: reminderOrder });
    const { sie, calls } = capturingGuard(() => "Safe");
    const result = await createExecutor(db, { sie })(sendReminder);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/store/pay/");
    expect(calls[0]).not.toContain("{payment_link}");
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ proposalId: "prop_reminder", orderId: "ord_12", simulated: true });
    expect(created[0]?.body).toBe(calls[0]);
    expect(result.paymentIds).toHaveLength(1);
    expect(result.detail).toContain("Checked by Qwen3Guard-Gen-4B on SIE: safe.");
  });

  it("a flagged draft gives way to the plain template, re-checked with the same link in it", async () => {
    const { db, created } = fakeDb(null, { order: reminderOrder });
    const { sie, calls } = capturingGuard((reply) => (reply.includes("kindly settle") ? "Unsafe" : "Safe"));
    const result = await createExecutor(db, { sie })(sendReminder);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("/store/pay/");
    expect(calls[1]).toContain("/store/pay/");
    expect(calls[1]).toContain("gentle reminder");
    expect(created).toHaveLength(1);
    expect(created[0]?.body).toBe(calls[1]);
    expect(result.detail).toContain("The drafted text was flagged, so the plain template went instead.");
  });

  it("when the guard flags the final body and the fallback too, nothing is sent and the error quotes the fallback verdict", async () => {
    const { db, created } = fakeDb(null, { order: reminderOrder });
    const { sie, calls } = capturingGuard((reply) => (reply.includes("kindly settle") ? "Unsafe" : "Controversial"));
    await expect(createExecutor(db, { sie })(sendReminder)).rejects.toThrow(
      "Reminder to Shubh Vivah Caterers: Qwen3Guard-Gen-4B on SIE flagged it as controversial (PII), so it wasn't sent.",
    );
    expect(calls).toHaveLength(2);
    expect(created).toEqual([]);
  });

  it("sends no reminder from a copy without SIE (fails closed)", async () => {
    const { db, created } = fakeDb(null, { order: reminderOrder });
    await expect(createExecutor(db, { sie: null })(sendReminder)).rejects.toThrow(
      "Reminder to Shubh Vivah Caterers: The safety check isn't set up on this copy (SIE is missing), so it wasn't sent.",
    );
    expect(created).toEqual([]);
  });
});
