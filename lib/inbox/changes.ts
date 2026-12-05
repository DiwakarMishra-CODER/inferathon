import { randomUUID } from "node:crypto";
import type { Cents, InboxChange, InboxProposal, InboxResult, IsoDate, StoreId } from "@/types";
import { realNow } from "@/lib/shared/clock";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { loadInboxContext, type InboxContext } from "./context";
import { deduplicatePromises } from "@/lib/forecast";
import { createPromise, getForecastEligiblePromises } from "@/lib/promises";

/**
 * Keep or discard: what the inbox agent proposed, saved as a PlanChange, and applied only when the owner keeps it.
 *
 * Keeping re-checks the proposal against fresh records first (the payment is still what it was when the message was
 * read, the order is still unpaid), then, in one transaction, marks it kept, makes the change and writes an audit
 * event. A kept change records a fact the owner confirmed (the dairy's new bill, a customer's promise); it moves no
 * money, so it doesn't go to the Margin Guard, whose rules are for money moving. Paying, reminding and loans still do.
 */

const KEEPABLE = ["UPDATE_PAYMENT", "ADD_PAYMENT", "EXPECT_MONEY", "ADD_GOAL"] as const;
export type KeepableKind = (typeof KEEPABLE)[number];

export function isKeepable(proposal: InboxProposal | null): proposal is InboxProposal & { kind: KeepableKind } {
  return proposal !== null && (KEEPABLE as readonly string[]).includes(proposal.kind);
}

/** The saved proposal, as Keep needs it. */
export interface StoredChange {
  kind: KeepableKind;
  amountCents: Cents | null;
  date: IsoDate | null;
  fromDate: IsoDate | null;
  fromAmountCents: Cents | null;
  dueId: string | null;
  payeeId: string | null;
  orderId: string | null;
  label: string | null;
}

export type KeepCheck = { ok: true; summary: string } | { ok: false; reason: string };

/** Whether keeping is still right, against the shop's records now. Pure: tested without a database. */
export function checkKeep(change: StoredChange, ctx: InboxContext): KeepCheck {
  const amount = change.amountCents;
  if (change.date && change.date < ctx.today) return { ok: false, reason: `${formatDay(change.date)} has passed, so nothing was changed.` };
  switch (change.kind) {
    case "UPDATE_PAYMENT": {
      const due = ctx.dues.find((d) => d.id === change.dueId);
      if (!due || amount === null) return { ok: false, reason: "That payment isn't coming up any more, so nothing was changed." };
      if (due.amountCents !== change.fromAmountCents) {
        return { ok: false, reason: `That payment changed after the message was read (it's ${formatRupees(due.amountCents)} now), so nothing was changed. Forward it again.` };
      }
      return { ok: true, summary: `${due.payeeName} on ${formatDay(change.date ?? due.dueOn)} is now ${formatRupees(amount)}.` };
    }
    case "ADD_PAYMENT": {
      const payee = ctx.payees.find((p) => p.id === change.payeeId);
      if (!payee || amount === null || !change.date) return { ok: false, reason: "That supplier or day isn't there any more, so nothing was changed." };
      return { ok: true, summary: `${payee.name}, ${formatRupees(amount)} on ${formatDay(change.date)}, is on your month.` };
    }
    case "EXPECT_MONEY": {
      const order = ctx.openOrders.find((o) => o.id === change.orderId);
      if (!order) return { ok: false, reason: "That order is already paid, or isn't there any more, so nothing was changed." };
      if (amount === null || !change.date) return { ok: false, reason: "The promise has no amount or day, so nothing was changed." };
      return { ok: true, summary: `${formatRupees(amount)} from ${order.customerName} is counted on ${formatDay(change.date)}, as promised.` };
    }
    case "ADD_GOAL":
      return { ok: true, summary: `${change.label ?? "It"} is on your Want to do list${amount ? `, ${formatRupees(amount)}` : ""}.` };
  }
}

const id = () => randomUUID().replace(/-/g, "").slice(0, 12);

/** Saves what the agent proposes, waiting for the owner. Null when there's nothing to keep, or no database. */
export async function saveProposal(storeId: StoreId, result: InboxResult): Promise<string | null> {
  const p = result.proposal;
  if (!isKeepable(p) || !isDatabaseConfigured()) return null;
  const changeId = `${storeId}_chg_${id()}`;
  await getDb().planChange.create({
    data: {
      id: changeId,
      storeId,
      batchId: "inbox",
      kind: p.kind,
      title: p.title,
      note: p.detail,
      label: p.label ?? null,
      amountCents: p.amountCents,
      date: p.date,
      fromDate: p.fromDate ?? null,
      fromAmountCents: p.fromAmountCents ?? null,
      payeeId: p.payeeId,
      dueId: p.dueId,
      orderId: p.orderId,
      sender: result.sender,
      message: result.original.slice(0, 1_500),
    },
  });
  return changeId;
}

export type Decision = { ok: true; message: string } | { ok: false; message: string };

class AlreadyDecided extends Error {}

/** The owner keeps a proposed change: re-checked, applied and audited in one go. Safe to press twice. */
export async function keepChange(storeId: StoreId, changeId: string): Promise<Decision> {
  if (!isDatabaseConfigured()) return { ok: false, message: "Keeping needs the database, which isn't connected." };
  const db = getDb();
  const row = await db.planChange.findFirst({ where: { id: changeId, storeId, sender: { not: null } } });
  if (!row) return { ok: false, message: "That change isn't in your inbox." };
  if (row.status !== "PROPOSED") return { ok: false, message: row.status === "KEPT" ? "Already kept." : "Already discarded." };
  if (!(KEEPABLE as readonly string[]).includes(row.kind)) return { ok: false, message: "That change can't be kept." };
  const change: StoredChange = {
    kind: row.kind as KeepableKind,
    amountCents: row.amountCents,
    date: row.date,
    fromDate: row.fromDate,
    fromAmountCents: row.fromAmountCents,
    dueId: row.dueId,
    payeeId: row.payeeId,
    orderId: row.orderId,
    label: row.label,
  };
  const check = checkKeep(change, await loadInboxContext(storeId));
  if (!check.ok) return { ok: false, message: check.reason };

  const source = `From ${row.sender}: "${(row.message ?? "").slice(0, 180)}"`;
  try {
    await db.$transaction(async (tx) => {
      const claimed = await tx.planChange.updateMany({ where: { id: changeId, storeId, status: "PROPOSED" }, data: { status: "KEPT", decidedAt: realNow() } });
      if (claimed.count === 0) throw new AlreadyDecided();
      let before: object | null = null;
      switch (change.kind) {
        case "UPDATE_PAYMENT": {
          const existing = await tx.due.findUnique({ where: { id: change.dueId! } });
          if (existing && existing.storeId !== storeId) throw new Error("Payment belongs to another shop.");
          before = existing ? { amountCents: existing.amountCents, dueOn: existing.dueOn } : { amountCents: change.fromAmountCents, dueOn: change.fromDate, projected: true };
          const dueOn = change.date ?? change.fromDate!;
          const movedFromOn = change.fromDate && change.fromDate !== dueOn ? change.fromDate : null;
          await tx.due.upsert({
            where: { id: change.dueId! },
            update: { amountCents: change.amountCents!, dueOn, ...(movedFromOn ? { movedFromOn } : {}), source: "INBOX", sourceDetail: source },
            create: { id: change.dueId!, storeId, payeeId: change.payeeId!, dueOn, amountCents: change.amountCents!, status: "SCHEDULED", movedFromOn, source: "INBOX", sourceDetail: source },
          });
          break;
        }
        case "ADD_PAYMENT":
          await tx.due.create({ data: { id: `${storeId}_due_inbox_${id()}`, storeId, payeeId: change.payeeId!, dueOn: change.date!, amountCents: change.amountCents!, source: "INBOX", sourceDetail: source } });
          break;
        case "EXPECT_MONEY":
          // The forecast reads kept promises itself (lib/forecast), while the order stays unpaid.
          break;
        case "ADD_GOAL":
          await tx.goal.create({ data: { id: `${storeId}_goal_inbox_${id()}`, storeId, title: change.label ?? "From the inbox", amountCents: change.amountCents ?? 0, wantedOn: change.date, source: "ASSISTANT" } });
          break;
      }
      await tx.financialAuditEvent.create({
        data: { storeId, entityType: "PlanChange", entityId: changeId, action: "KEPT", actor: "OWNER", before: before ?? undefined, after: { kind: change.kind, amountCents: change.amountCents, date: change.date, source } },
      });
    });
  } catch (error) {
    if (error instanceof AlreadyDecided) return { ok: false, message: "Already decided." };
    throw error;
  }

  // A kept promise is the authoritative commitment: create the Promise record in addition to the PlanChange audit trail.
  if (change.kind === "EXPECT_MONEY" && change.orderId && change.amountCents !== null && change.date) {
    const order = await db.order.findFirst({ where: { id: change.orderId, storeId }, include: { customer: { select: { id: true, name: true } } } });
    if (order) {
      await createPromise({
        storeId,
        counterpartyId: order.customer.id,
        counterpartyName: order.customer.name,
        counterpartyType: "CUSTOMER",
        obligationId: order.id,
        obligationType: "ORDER",
        promisedAmountCents: change.amountCents,
        promisedDate: change.date,
        sourceEvidence: source,
        sourceType: "INBOX",
      });
      void (async () => { const { triggerMonitor } = await import("@/lib/monitor/trigger"); await triggerMonitor(storeId, `promise:${change.orderId}`); })();
    }
  }

  return { ok: true, message: check.summary };
}

/** The owner discards a proposed change. Nothing in the month changes. */
export async function discardChange(storeId: StoreId, changeId: string): Promise<Decision> {
  if (!isDatabaseConfigured()) return { ok: false, message: "Discarding needs the database, which isn't connected." };
  const db = getDb();
  const done = await db.$transaction(async (tx) => {
    const claimed = await tx.planChange.updateMany({ where: { id: changeId, storeId, status: "PROPOSED", sender: { not: null } }, data: { status: "DISCARDED", decidedAt: realNow() } });
    if (claimed.count === 0) return false;
    await tx.financialAuditEvent.create({ data: { storeId, entityType: "PlanChange", entityId: changeId, action: "DISCARDED", actor: "OWNER" } });
    return true;
  });
  return done ? { ok: true, message: "Discarded. Nothing in your month changed." } : { ok: false, message: "Already decided, or not in your inbox." };
}

/**
 * Kept promises the forecast is counting right now (day still to come, order still unpaid), so a "covered" day never
 * hides that it rests on a promise. Empty without a database.
 */
export async function listCountedPromises(storeId: StoreId, today: IsoDate): Promise<{ sender: string; amountCents: Cents; date: IsoDate }[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const eligible = (await getForecastEligiblePromises(storeId, today)).slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const orderObligationIds = eligible
    .filter((p) => p.obligationType === "ORDER" && p.obligationId)
    .map((p) => p.obligationId as string);
  const unpaid = orderObligationIds.length
    ? new Set((await db.order.findMany({ where: { storeId, id: { in: orderObligationIds }, status: { in: ["ABANDONED", "FAILED", "PENDING"] } }, select: { id: true } })).map((o) => o.id))
    : new Set<string>();
  const rows = eligible.flatMap((p) => {
    if (p.obligationType === "ORDER" && p.obligationId && !unpaid.has(p.obligationId)) return [];
    return [{ sender: p.counterpartyName, amountCents: p.promisedAmountCents, date: p.promisedDate, orderId: p.obligationId ?? p.id }];
  });
  const deduped = deduplicatePromises(rows);
  return deduped.map((r) => ({ sender: (r as { sender: string }).sender, amountCents: r.amountCents, date: r.date }));
}

/** What the inbox proposed, newest first: waiting, kept and discarded. Empty without a database. */
export async function listInboxChanges(storeId: StoreId, options: { onlyWaiting?: boolean; limit?: number } = {}): Promise<InboxChange[]> {
  if (!isDatabaseConfigured()) return [];
  const rows = await getDb().planChange.findMany({
    where: { storeId, sender: { not: null }, kind: { in: [...KEEPABLE] }, ...(options.onlyWaiting ? { status: "PROPOSED" } : {}) },
    orderBy: { createdAt: "desc" },
    take: options.limit ?? 20,
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as InboxChange["kind"],
    status: r.status,
    title: r.title,
    detail: r.note,
    amountCents: r.amountCents,
    date: r.date,
    sender: r.sender,
    message: r.message,
    createdAt: r.createdAt.toISOString(),
  }));
}
