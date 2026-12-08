/**
 * lib/recovery: the Recovery agent.
 * Finds money the shop is owed and PROPOSES reminders: unpaid orders that are due (a caterer's overdue invoice, a
 * khata balance on its settling day) and failed UPI payments. It never sends anything itself: every proposal goes to
 * the Margin Guard (lib/guard), whose executor makes the fresh UPI payment link and writes the simulated outbox.
 * The search is a deterministic query. The message is drafted by lib/ai (checked by code, with a template fallback).
 */
import { randomUUID } from "node:crypto";
import type { ActionProposal, Cents, IsoDate, OutboxMessage, Receipt, RecoveryCandidate, StoreId } from "@/types";
import { ensureStore } from "@/lib/demo";
import { getDues } from "@/lib/forecast";
import { submitProposal } from "@/lib/guard";
import { atDemoDate, nowIso, realNow, today, todayForStore } from "@/lib/shared/clock";
import { addDays } from "@/lib/shared/dates";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { nextProposalKey } from "@/lib/shared/keys";
import { draftReminder, draftSupplierExtension, supplierMessageProblem, type SupplierExtensionInput, type SupplierExtensionLanguage } from "@/lib/ai";

const CONTACT_WINDOW_MS = 48 * 60 * 60 * 1000;

/** A caller-fixable problem with a supplier ask (unknown supplier, no unpaid bill, bad date, duplicate). The route maps these to 400 with the plain message; anything else is a 503. */
export class SupplierAskValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupplierAskValidationError";
  }
}

/** Drafts are model calls (or template work at least): at most 5 per shop in 10 minutes, in memory, checked before drafting. */
const supplierAskDraftSeen = new Map<string, number[]>();

export function allowSupplierAskDraft(storeId: StoreId, now = Date.now()): boolean {
  const windowMs = 10 * 60 * 1000;
  const times = (supplierAskDraftSeen.get(storeId) ?? []).filter((t) => now - t < windowMs);
  const over = times.length >= 5;
  if (!over) times.push(now);
  supplierAskDraftSeen.set(storeId, times);
  return !over;
}

/**
 * Unpaid orders that are due, and failed payments: unpaid first, newest first. An order whose due date is still ahead
 * (a khata balance that settles at the month's end) isn't chased early. Without a database, none.
 */
export async function findRecoveryCandidates(storeId: StoreId): Promise<RecoveryCandidate[]> {
  if (!isDatabaseConfigured()) return [];
  const db = getDb();
  const since = new Date(realNow().getTime() - CONTACT_WINDOW_MS);
  const day = await todayForStore(storeId);
  const orders = await db.order.findMany({
    where: { storeId, status: { in: ["ABANDONED", "FAILED", "PARTIALLY_PAID"] }, OR: [{ dueOn: null }, { dueOn: { lte: day } }] },
    include: { customer: { select: { name: true, contactConsent: true } }, _count: { select: { outbox: { where: { sentAt: { gte: since } } } } } },
  });
  return orders
    .map((o) => ({
      orderId: o.id,
      orderNumber: o.number,
      customerId: o.customerId,
      customerName: o.customer.name,
      status: o.status as RecoveryCandidate["status"],
      amountCents: Math.max(0, o.totalCents - (o.netCents ?? 0)),
      lastActivityOn: o.placedOn,
      contactConsent: o.customer.contactConsent,
      remindersSentLast48h: o._count.outbox,
    }))
    .sort((a, b) => Number(a.status === "FAILED") - Number(b.status === "FAILED") || b.lastActivityOn.localeCompare(a.lastActivityOn) || b.orderNumber - a.orderNumber);
}

/** A SEND_REMINDER proposal for one order: the next sequence, its idempotency key, and the drafted message. */
export async function proposeReminder(storeId: StoreId, orderId: string): Promise<ActionProposal> {
  const order = await getDb().order.findFirst({
    where: { id: orderId, storeId },
    include: { customer: { select: { name: true } }, store: { select: { name: true } }, items: { include: { product: { select: { name: true } } } } },
  });
  if (!order) throw new Error(`Order ${orderId} isn't in store ${storeId}.`);
  // A reminder asks for what is still unpaid. A fully paid order still becomes a proposal, for its total: the Margin
  // Guard is the one that says no (rule 1, Already paid) and prints a receipt saying why, rather than an error here.
  const outstanding = Math.max(0, order.totalCents - (order.netCents ?? 0));
  const amountCents = outstanding > 0 ? outstanding : order.totalCents;
  const { idempotencyKey, sequence } = await nextProposalKey(storeId, "SEND_REMINDER", order.id);
  const draft = await draftReminder({
    shopName: order.store.name,
    customerName: order.customer.name,
    orderNumber: order.number,
    amountCents,
    items: order.items.map((i) => i.product.name),
    sequence,
  });
  return {
    id: `prop_${randomUUID()}`,
    storeId,
    type: "SEND_REMINDER",
    target: { kind: "ORDER", id: order.id, label: `Order #${order.number}, ${order.customer.name}` },
    amountCents,
    proposedBy: { kind: "AGENT", agent: "RECOVERY" },
    idempotencyKey,
    sequence,
    draftText: draft.body,
    params: { orderId: order.id, customerId: order.customerId, channel: "SIMULATED_OUTBOX" },
    createdAt: nowIso(),
    demoDate: await today(storeId),
  };
}

/** The bill a supplier ask is about, whether it is stored as a Due row or only projected by the forecast. */
export interface SupplierDueCandidate {
  id: string;
  payeeId: string;
  amountCents: Cents;
  dueOn: IsoDate;
  status: string;
}

/**
 * Picks the bill for a supplier ask from a stored Due (preferred) or the forecast's projected dues. A DETECTED
 * payee (the milk bill) has no Due row until the owner confirms it, but the planner still offers ASK_SUPPLIER for
 * its projected due, so the ask must be able to use that code-computed amount and date. Pure, so it is unit-tested.
 */
export function pickSupplierDue(
  stored: SupplierDueCandidate | null,
  projected: readonly SupplierDueCandidate[],
  payeeId: string,
  dueId: string | null,
): SupplierDueCandidate | null {
  if (stored) return stored;
  const candidates = projected
    .filter((d) => d.payeeId === payeeId && d.status !== "PAID")
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return dueId ? (candidates.find((d) => d.id === dueId) ?? null) : (candidates[0] ?? null);
}

/** An existing ASK_SUPPLIER proposal, as little of it as the dedupe check needs. */
export interface ExistingSupplierAsk {
  idempotencyKey?: string | null;
  params?: unknown;
}

/**
 * The idempotency key for a supplier ask, scoped to the bill as well as the supplier: the same supplier can be
 * asked about a second bill without the Guard's duplicate rule treating it as the same ask. The sequence still
 * comes from the payee-based count in nextProposalKey, and the proposal's target stays the payee (Guard context).
 */
export function supplierAskIdempotencyKey(baseKey: string, payeeId: string, dueId: string | null): string {
  if (!dueId) return baseKey;
  const marker = `:${payeeId}:`;
  if (!baseKey.includes(marker)) return baseKey;
  return baseKey.replace(marker, `:${payeeId}:${dueId}:`);
}

/**
 * Whether an ask for this exact bill (payee + due) was already proposed. Keyed on (payee, params.dueId), not the
 * payee alone, so a second bill for the same supplier is allowed; the scoped idempotency key is the backstop for
 * rows written before params carried the due. Pure, so it is unit-tested.
 */
export function isDuplicateSupplierAsk(existing: readonly ExistingSupplierAsk[], payeeId: string, dueId: string, scopedKey?: string): boolean {
  return existing.some((e) => {
    if (scopedKey && e.idempotencyKey === scopedKey) return true;
    const params = e.params;
    if (params && typeof params === "object") {
      const p = params as { payeeId?: unknown; dueId?: unknown };
      return p.payeeId === payeeId && p.dueId === dueId;
    }
    return false;
  });
}

async function existingSupplierAsks(storeId: StoreId, payeeId: string): Promise<ExistingSupplierAsk[]> {
  const rows = await getDb().proposal.findMany({
    where: { storeId, type: "ASK_SUPPLIER", targetId: payeeId },
    select: { params: true, idempotencyKey: true },
  });
  return rows.map((r) => ({ idempotencyKey: r.idempotencyKey, params: r.params }));
}

async function findSupplierDue(
  storeId: StoreId,
  payeeId: string,
  dueId: string | null,
): Promise<SupplierDueCandidate | null> {
  const db = getDb();
  const stored = dueId
    ? await db.due.findFirst({ where: { id: dueId, storeId, payeeId } })
    : await db.due.findFirst({ where: { storeId, payeeId, status: { not: "PAID" } }, orderBy: { dueOn: "asc" } });
  if (stored) return stored;
  return pickSupplierDue(null, await getDues(storeId), payeeId, dueId);
}

/**
 * An ASK_SUPPLIER proposal for one payee, with a checked message asking for more time. The message is drafted by
 * lib/ai (with a template fallback) or supplied by the owner (revalidated here, fail closed), the amount and both
 * dates come from the bill itself, and the proposal is only returned: the caller submits it to the Margin Guard.
 * Nothing here moves the due date; the Guard's executor only puts the message in the simulated outbox.
 */
export async function proposeSupplierExtension(
  storeId: StoreId,
  args: { payeeId: string; dueId?: string | null; requestedOn: IsoDate; language?: SupplierExtensionLanguage; editedMessage?: string },
): Promise<ActionProposal> {
  const db = getDb();
  const payee = await db.payee.findFirst({ where: { id: args.payeeId, storeId }, include: { store: { select: { name: true } } } });
  if (!payee) throw new SupplierAskValidationError("That supplier isn't in this shop.");
  const due = await findSupplierDue(storeId, payee.id, args.dueId ?? null);
  if (!due) throw new SupplierAskValidationError(`${payee.name} has no unpaid bill to ask about.`);
  if (args.requestedOn <= due.dueOn) throw new SupplierAskValidationError("The requested date is not after the due date.");
  // Counted by code from the shop's own records, so the message can mention the relationship with a real number.
  const pastPayments = await db.ledgerEntry.count({
    where: { storeId, payeeId: payee.id, direction: "OUT", occurredOn: { lte: await todayForStore(storeId) } },
  });
  const input: SupplierExtensionInput = {
    pastPayments,
    shopName: payee.store.name,
    supplierName: payee.name,
    amountCents: due.amountCents,
    originalDueOn: due.dueOn,
    requestedOn: args.requestedOn,
    language: args.language,
  };
  // The idempotency key is fixed before drafting, so an exact repeat is refused here - before any model spend -
  // instead of only at Guard submit. The repeat check is keyed on (supplier, bill): asking about a second bill
  // for the same supplier is a different ask and is allowed. The Guard's duplicate rule and the unique key remain
  // the backstop for two truly simultaneous calls.
  const { idempotencyKey: baseKey, sequence } = await nextProposalKey(storeId, "ASK_SUPPLIER", payee.id);
  const idempotencyKey = supplierAskIdempotencyKey(baseKey, payee.id, due.id);
  if (isDuplicateSupplierAsk(await existingSupplierAsks(storeId, payee.id), payee.id, due.id, idempotencyKey)) {
    throw new SupplierAskValidationError("This exact request was already asked for. Open Approvals to see it.");
  }
  let body: string;
  if (args.editedMessage !== undefined) {
    const problem = supplierMessageProblem(args.editedMessage, input);
    if (problem) throw new SupplierAskValidationError(`That message cannot be sent: ${problem}.`);
    body = args.editedMessage;
  } else {
    body = (await draftSupplierExtension(input)).body;
  }
  return {
    id: `prop_${randomUUID()}`,
    storeId,
    type: "ASK_SUPPLIER",
    target: { kind: "PAYEE", id: payee.id, label: payee.name },
    amountCents: due.amountCents,
    proposedBy: { kind: "AGENT", agent: "RECOVERY" },
    idempotencyKey,
    sequence,
    draftText: body,
    params: { payeeId: payee.id, dueId: due.id, message: body },
    createdAt: nowIso(),
    demoDate: await today(storeId),
  };
}

/**
 * An ASK_SUPPLIER proposal for one payee: asks for more time, without moving the due date. Without a message it
 * delegates to `proposeSupplierExtension` (checked AI draft or template) and needs the plan's requested date -
 * no date is invented here. With a message supplied, the message is validated against the bill's own amount and
 * dates before anything is proposed (fail closed), and the bill must belong to this payee in this store.
 * When no requested date accompanies a supplied message, the validation reference date is two days after the
 * bill's due date, so callers with a real plan date should pass `requestedOn`.
 */
export async function proposeAskSupplier(
  storeId: StoreId,
  payeeId: string,
  dueId: string | null = null,
  message?: string,
  requestedOn?: IsoDate,
): Promise<ActionProposal> {
  if (message === undefined) {
    if (!requestedOn) throw new SupplierAskValidationError("Tell us which later date to ask for.");
    return proposeSupplierExtension(storeId, { payeeId, dueId, requestedOn });
  }
  const db = getDb();
  const payee = await db.payee.findFirst({ where: { id: payeeId, storeId }, include: { store: { select: { name: true } } } });
  if (!payee) throw new SupplierAskValidationError("That supplier isn't in this shop.");
  const due = await findSupplierDue(storeId, payee.id, dueId);
  if (!due) throw new SupplierAskValidationError(`${payee.name} has no unpaid bill to ask about.`);
  const requested = requestedOn ?? addDays(due.dueOn, 2);
  if (requested <= due.dueOn) throw new SupplierAskValidationError("The requested date is not after the due date.");
  const problem = supplierMessageProblem(message, {
    shopName: payee.store.name,
    supplierName: payee.name,
    amountCents: due.amountCents,
    originalDueOn: due.dueOn,
    requestedOn: requested,
  });
  if (problem) throw new SupplierAskValidationError(`That message cannot be sent: ${problem}.`);
  // Same dedupe as proposeSupplierExtension: keyed on (supplier, bill) and scoped into the idempotency key, so a
  // second bill for the same supplier is allowed while an exact repeat is refused here instead of at Guard submit.
  const { idempotencyKey: baseKey, sequence } = await nextProposalKey(storeId, "ASK_SUPPLIER", payee.id);
  const idempotencyKey = supplierAskIdempotencyKey(baseKey, payee.id, due.id);
  if (isDuplicateSupplierAsk(await existingSupplierAsks(storeId, payee.id), payee.id, due.id, idempotencyKey)) {
    throw new SupplierAskValidationError("This exact request was already asked for. Open Approvals to see it.");
  }
  return {
    id: `prop_${randomUUID()}`,
    storeId,
    type: "ASK_SUPPLIER",
    target: { kind: "PAYEE", id: payee.id, label: payee.name },
    amountCents: due.amountCents,
    proposedBy: { kind: "AGENT", agent: "RECOVERY" },
    idempotencyKey,
    sequence,
    draftText: message,
    params: { payeeId: payee.id, dueId: due.id, message },
    createdAt: nowIso(),
    demoDate: await today(storeId),
  };
}

/**
 * The agent's round: one first reminder for every unpaid order that is due that hasn't had one proposed yet, each sent to
 * the Guard. Runs when the owner opens Approvals. Safe to run again: orders already handled are skipped, and a repeat
 * that slips through is blocked by the Guard's duplicate rule.
 */
export async function runRecoveryAgent(storeId: StoreId): Promise<Receipt[]> {
  if (!isDatabaseConfigured()) return [];
  // A visitor's first page renders alongside the layout that creates their copy; make sure it exists first.
  await ensureStore(storeId);
  const [candidates, proposed] = await Promise.all([
    findRecoveryCandidates(storeId),
    getDb().proposal.findMany({ where: { storeId, type: "SEND_REMINDER" }, select: { targetId: true } }),
  ]);
  const done = new Set(proposed.map((p) => p.targetId));
  // One at a time: each decision takes a few database trips, and the database has a small pool of connections.
  const receipts: Receipt[] = [];
  for (const c of candidates.filter((x) => !done.has(x.orderId))) receipts.push(await submitProposal(await proposeReminder(storeId, c.orderId)));
  return receipts;
}

/** A follow-up reminder for an order that already had one: the next sequence, judged by the Guard like any other. */
export async function proposeFollowUp(storeId: StoreId, orderId: string): Promise<Receipt> {
  return submitProposal(await proposeReminder(storeId, orderId));
}

/** Reminders the Guard's executor placed in the simulated outbox, newest first. */
export async function listOutbox(storeId: StoreId): Promise<OutboxMessage[]> {
  if (!isDatabaseConfigured()) return [];
  const rows = await getDb().outboxMessage.findMany({ where: { storeId }, include: { proposal: { select: { demoDate: true } } }, orderBy: { sentAt: "desc" } });
  return rows.map((m) => ({
    id: m.id,
    storeId: m.storeId,
    proposalId: m.proposalId,
    orderId: m.orderId,
    to: m.to,
    subject: m.subject,
    body: m.body,
    checkoutUrl: m.checkoutUrl,
    upiRequestId: m.upiRequestId,
    sentAt: atDemoDate(m.sentAt, m.proposal.demoDate),
    simulated: true,
  }));
}

export * from "./planner";
export * from "./replan";
export * from "./supplier";
export * from "./lifecycle";
