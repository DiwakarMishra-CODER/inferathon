import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import type { Cents, InboxChange, InboxOrderDraft, InboxProposal, InboxResult, IsoDate, StoreId } from "@/types";
import { realNow } from "@/lib/shared/clock";
import { getDb, isDatabaseConfigured } from "@/lib/shared/db";
import { formatDay } from "@/lib/shared/dates";
import { formatRupees } from "@/lib/shared/money";
import { loadInboxContext, type InboxContext } from "./context";
import { deduplicatePromises } from "@/lib/forecast";
import { createPromise, getForecastEligiblePromises, revisePromise } from "@/lib/promises";
import { indexMessage } from "@/lib/sie";
import { orderTotal } from "./order";

/**
 * Keep or discard: what the inbox agent proposed, saved as a PlanChange, and applied only when the owner keeps it.
 *
 * Keeping re-checks the proposal against fresh records first (the payment is still what it was when the message was
 * read, the order is still unpaid), then, in one transaction, marks it kept, makes the change and writes an audit
 * event. A kept change records a fact the owner confirmed (the dairy's new bill, a customer's promise); it moves no
 * money, so it doesn't go to the Margin Guard, whose rules are for money moving. Paying, reminding and loans still do.
 */

const KEEPABLE = ["UPDATE_PAYMENT", "ADD_PAYMENT", "EXPECT_MONEY", "ADD_GOAL", "SHORT_PAYMENT", "ADD_ORDER", "ADD_CREDIT"] as const;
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
  /** ADD_ORDER: the order as the agent read it (customer and priced lines). */
  details?: unknown;
}

const orderDraft = z.object({
  customerId: z.string().min(1).nullable(),
  customerName: z.string().trim().min(1).max(120),
  remindersAllowed: z.boolean(),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1),
        productName: z.string(),
        quantity: z.number().int().positive().max(10_000),
        unitPriceCents: z.number().int().nonnegative(),
        lineCents: z.number().int().nonnegative(),
        words: z.string(),
      }),
    )
    .min(1)
    .max(20),
});

const creditDetails = z.object({ reason: z.string().trim().min(1).max(200) });
const shownDetails = z.object({ creditShownId: z.string().min(1) });

/** ADD_CREDIT: why the supplier will take money off. Null when it's missing. */
export function parseCreditReason(details: unknown): string | null {
  const parsed = creditDetails.safeParse(details);
  return parsed.success ? parsed.data.reason : null;
}

/** A bill that shows a promised credit: the credit's id. Null for any other change. */
function parseCreditShown(details: unknown): string | null {
  const parsed = shownDetails.safeParse(details);
  return parsed.success ? parsed.data.creditShownId : null;
}

const promiseTargetDetails = z.object({ promiseId: z.string().min(1), promiseVersion: z.number().int().positive() });

export interface PromiseTarget {
  promiseId: string;
  promiseVersion: number;
}

/**
 * EXPECT_MONEY revision target, saved in the PlanChange `details` the pipeline read: the promise
 * this message re-promises, at the version it was read at. Null for a new-promise proposal (and
 * for proposals saved before revisions were recorded, which Keep treats as new promises).
 */
export function parsePromiseTarget(details: unknown): PromiseTarget | null {
  const parsed = promiseTargetDetails.safeParse(details);
  return parsed.success ? parsed.data : null;
}

/** The target the pipeline attached to a revision proposal at runtime (not a saved field yet). */
function proposalPromiseTarget(p: InboxProposal): PromiseTarget | null {
  const target = (p as InboxProposal & { promiseTarget?: unknown }).promiseTarget;
  const parsed = promiseTargetDetails.safeParse(target);
  return parsed.success ? parsed.data : null;
}

/** What a proposal saves beside its fields, for Keep: the order, the credit's reason, the credit a bill shows, or the promise a re-promise revises. */
function detailsOf(p: InboxProposal): Prisma.InputJsonValue | undefined {
  if (p.kind === "ADD_ORDER" && p.order) return p.order as unknown as Prisma.InputJsonValue;
  if (p.kind === "ADD_CREDIT" && p.creditReason) return { reason: p.creditReason };
  if (p.kind === "EXPECT_MONEY") {
    const target = proposalPromiseTarget(p);
    if (target) return { promiseId: target.promiseId, promiseVersion: target.promiseVersion };
  }
  if (p.creditShownId) return { creditShownId: p.creditShownId };
  return undefined;
}

/** The saved order, checked: null when it isn't a complete order. */
export function parseOrderDraft(details: unknown): InboxOrderDraft | null {
  const parsed = orderDraft.safeParse(details);
  return parsed.success ? parsed.data : null;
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
      // A revision (the message re-promised the same outstanding): the promise it targets must
      // still be open, still for this order, and still exactly what was read — version, amount
      // still to come, and day. Anything else is stale, in the same words as a changed payment.
      const target = parsePromiseTarget(change.details);
      if (target) {
        const existing = (ctx.openPromises ?? []).find((p) => p.id === target.promiseId);
        if (!existing || existing.obligationId !== change.orderId || (existing.status !== "OPEN" && existing.status !== "PARTIALLY_FULFILLED")) {
          return { ok: false, reason: "That promise isn't open any more, so nothing was changed. Forward it again." };
        }
        if (existing.version !== target.promiseVersion || existing.amountCents !== change.fromAmountCents || existing.date !== change.fromDate) {
          return { ok: false, reason: `That promise changed after the message was read (it's ${formatRupees(existing.amountCents)} now), so nothing was changed. Forward it again.` };
        }
      }
      return { ok: true, summary: `${formatRupees(amount)} from ${order.customerName} is counted on ${formatDay(change.date)}, as promised.` };
    }
    case "SHORT_PAYMENT": {
      const order = ctx.openOrders.find((o) => o.id === change.orderId);
      if (!order || order.status !== "PARTIALLY_PAID" || amount === null || change.fromAmountCents === null) {
        return { ok: false, reason: "That order or payment has changed, so nothing was changed. Forward the payment again." };
      }
      if (order.totalCents !== change.fromAmountCents || order.receivedCents !== amount || amount >= order.totalCents) {
        return { ok: false, reason: "The amount owed changed after the message was read, so nothing was changed. Forward the payment again." };
      }
      return { ok: true, summary: `${formatRupees(order.totalCents - amount)} remains owed by ${order.customerName}.` };
    }
    case "ADD_GOAL":
      return { ok: true, summary: `${change.label ?? "It"} is on your Want to do list${amount ? `, ${formatRupees(amount)}` : ""}.` };
    case "ADD_ORDER": {
      const order = parseOrderDraft(change.details);
      if (!order || amount === null || !change.date) return { ok: false, reason: "The order isn't complete, so nothing was changed. Forward it again." };
      // Prices are re-checked against the price list now: an order is never saved at an old price.
      for (const line of order.lines) {
        const product = ctx.products.find((p) => p.id === line.productId);
        if (!product) return { ok: false, reason: `${line.productName} isn't on your price list any more, so nothing was changed.` };
        if (product.priceCents !== line.unitPriceCents) {
          return { ok: false, reason: `${product.name} costs ${formatRupees(product.priceCents)} now, not ${formatRupees(line.unitPriceCents)}, so nothing was changed. Forward the order again.` };
        }
        if (line.lineCents !== line.quantity * line.unitPriceCents) return { ok: false, reason: "The order's lines don't add up, so nothing was changed. Forward it again." };
      }
      if (orderTotal(order.lines) !== amount) return { ok: false, reason: "The order's total doesn't add up, so nothing was changed. Forward it again." };
      if (order.customerId && !ctx.contacts.some((c) => c.kind === "CUSTOMER" && c.id === order.customerId)) {
        return { ok: false, reason: `${order.customerName} isn't one of your customers any more, so nothing was changed.` };
      }
      return { ok: true, summary: `${order.customerName} owes ${formatRupees(amount)}, due ${formatDay(change.date)}.` };
    }
    case "ADD_CREDIT": {
      const payee = ctx.payees.find((p) => p.id === change.payeeId);
      if (!payee || amount === null || amount <= 0 || !parseCreditReason(change.details)) return { ok: false, reason: "That supplier or amount isn't there any more, so nothing was changed." };
      return { ok: true, summary: `${payee.name} owes you ${formatRupees(amount)} off the next bill. tmrw checks the bill when it comes.` };
    }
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
      ...(detailsOf(p) !== undefined ? { details: detailsOf(p) } : {}),
    },
  });
  return changeId;
}

export type Decision = { ok: true; message: string } | { ok: false; message: string };

class AlreadyDecided extends Error {}
class StaleExpectMoney extends Error {}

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
    details: row.details,
  };
  if (change.kind === "SHORT_PAYMENT") return { ok: false, message: "Choose whether to accept the deduction or ask for the remainder." };
  const ctx = await loadInboxContext(storeId);
  const check = checkKeep(change, ctx);
  if (!check.ok) return { ok: false, message: check.reason };

  const source = `From ${row.sender}: "${(row.message ?? "").slice(0, 180)}"`;
  // Set inside the transaction; the cast stops TypeScript assuming it stays null.
  let created = null as { orderId: string; number: number; customerId: string } | null;
  let newDueId = null as string | null;
  let expectMoneyCustomerId = null as string | null;
  let expectMoneyPromiseId = null as string | null;
  try {
    // A new order takes the next order number; two at once can collide, so the loser tries again (up to 4 times).
    for (let attempt = 0; ; attempt++) {
      try {
        created = null as typeof created;
        newDueId = null as string | null;
        expectMoneyCustomerId = null as typeof expectMoneyCustomerId;
        expectMoneyPromiseId = null as typeof expectMoneyPromiseId;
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
              newDueId = `${storeId}_due_inbox_${id()}`;
              await tx.due.create({ data: { id: newDueId, storeId, payeeId: change.payeeId!, dueOn: change.date!, amountCents: change.amountCents!, source: "INBOX", sourceDetail: source } });
              break;
            case "EXPECT_MONEY": {
              // Inside this transaction, so the PlanChange, the promise and the audit row land
              // together or not at all. A revision target re-validates version, amount still to
              // come and day against the row as it stands now; stale refuses the whole Keep.
              const orderRow = await tx.order.findFirst({ where: { id: change.orderId!, storeId }, include: { customer: { select: { id: true, name: true } } } });
              if (!orderRow) throw new StaleExpectMoney();
              const target = parsePromiseTarget(change.details);
              if (target) {
                const promise = await tx.promise.findFirst({ where: { id: target.promiseId, storeId } });
                if (
                  !promise ||
                  promise.obligationId !== change.orderId ||
                  promise.version !== target.promiseVersion ||
                  (promise.status !== "OPEN" && promise.status !== "PARTIALLY_FULFILLED")
                ) {
                  throw new StaleExpectMoney();
                }
                const allocated = await tx.settlementAllocation.aggregate({
                  where: { storeId, promiseId: promise.id, Settlement: { verified: true } },
                  _sum: { amountCents: true },
                });
                const allocatedCents = allocated._sum.amountCents ?? 0;
                if (Math.max(0, promise.promisedAmountCents - allocatedCents) !== change.fromAmountCents || promise.promisedDate !== change.fromDate) {
                  throw new StaleExpectMoney();
                }
                before = { amountCents: promise.promisedAmountCents, date: promise.promisedDate };
                // The kept amount is what is still to come; the commitment becomes what was
                // already verified received plus that, so a part-received promise keeps its
                // received portion instead of shrinking below it.
                const newPromisedCents = (allocatedCents + change.amountCents!) as Cents;
                const revised = await revisePromise(
                  {
                    promiseId: promise.id,
                    storeId,
                    expectedVersion: target.promiseVersion,
                    newAmountCents: newPromisedCents,
                    newDate: change.date!,
                    reason: "Customer re-promised the amount still owed (inbox)",
                    evidence: source,
                    revisionType: newPromisedCents !== promise.promisedAmountCents ? "AMOUNT_REVISION" : "DATE_REVISION",
                  },
                  tx,
                );
                if (revised === null) throw new StaleExpectMoney();
                expectMoneyPromiseId = promise.id;
              } else {
                expectMoneyPromiseId = await createPromise(
                  {
                    storeId,
                    counterpartyId: orderRow.customer.id,
                    counterpartyName: orderRow.customer.name,
                    counterpartyType: "CUSTOMER",
                    obligationId: orderRow.id,
                    obligationType: "ORDER",
                    promisedAmountCents: change.amountCents!,
                    promisedDate: change.date!,
                    sourceEvidence: source,
                    sourceType: "INBOX",
                  },
                  tx,
                );
              }
              expectMoneyCustomerId = orderRow.customer.id;
              break;
            }
            case "ADD_GOAL":
              await tx.goal.create({ data: { id: `${storeId}_goal_inbox_${id()}`, storeId, title: change.label ?? "From the inbox", amountCents: change.amountCents ?? 0, wantedOn: change.date, source: "ASSISTANT" } });
              break;
            case "ADD_ORDER":
              created = await createOrderFrom(tx, storeId, changeId, parseOrderDraft(change.details)!, change.amountCents!, change.date!, ctx.today);
              break;
            case "ADD_CREDIT": {
              const payee = ctx.payees.find((p) => p.id === change.payeeId)!;
              await tx.supplierCredit.create({
                data: { id: `${storeId}_crd_${id()}`, storeId, payeeId: payee.id, payeeName: payee.name, amountCents: change.amountCents!, reason: parseCreditReason(change.details)!, promisedOn: ctx.today, sourceEvidence: source },
              });
              break;
            }
          }
          // A bill that showed a promised credit: the credit is kept, and the money off is recorded against that bill.
          const shownId = parseCreditShown(change.details);
          const billDueId = change.kind === "UPDATE_PAYMENT" ? change.dueId : newDueId;
          if (shownId && billDueId) {
            const credit = await tx.supplierCredit.findFirst({ where: { id: shownId, storeId, status: "PROMISED" } });
            if (credit) {
              await tx.supplierCredit.update({ where: { id: credit.id }, data: { status: "SHOWN", shownOnDueId: billDueId, shownOn: ctx.today } });
              await tx.financialAdjustment.create({
                data: { id: `${storeId}_adj_${id()}`, storeId, type: "DAMAGE_DEDUCTION", amountCents: credit.amountCents, obligationId: billDueId, obligationType: "DUE", reason: `${credit.payeeName}: ${credit.reason}`.slice(0, 500), approvedBy: "OWNER", approvedAt: realNow() },
              });
            }
          }
          await tx.financialAuditEvent.create({
            data: {
              storeId,
              entityType: "PlanChange",
              entityId: changeId,
              action: "KEPT",
              actor: "OWNER",
              before: before ?? undefined,
              after: { kind: change.kind, amountCents: change.amountCents, date: change.date, source, ...(created ? { orderId: created.orderId, orderNumber: created.number } : {}), ...(expectMoneyPromiseId ? { promiseId: expectMoneyPromiseId } : {}) },
            },
          });
        });
        break;
      } catch (error) {
        if (change.kind === "ADD_ORDER" && isUniqueViolation(error) && attempt < 3) continue;
        throw error;
      }
    }
  } catch (error) {
    if (error instanceof AlreadyDecided) return { ok: false, message: "Already decided." };
    if (error instanceof StaleExpectMoney) return { ok: false, message: "That promise changed after the message was read, so nothing was changed. Forward it again." };
    throw error;
  }

  if (created) {
    // The message becomes evidence for this customer, so a later "woh order" can be found with SIE search.
    void indexKeptMessage(storeId, created.customerId, row.message);
    return { ok: true, message: `Order #${created.number} saved. ${check.summary}` };
  }

  // The promise create/revision already landed inside Keep's transaction above; only the
  // best-effort follow-ups (monitor wake-up and search indexing) run now, after the commit.
  if (change.kind === "EXPECT_MONEY" && expectMoneyCustomerId && change.orderId) {
    void (async () => { const { triggerMonitor } = await import("@/lib/monitor/trigger"); await triggerMonitor(storeId, `promise:${change.orderId}`); })();
    void indexKeptMessage(storeId, expectMoneyCustomerId, row.message);
  }

  // A kept moved payment is the supplier agreeing to the new day (their reply was forwarded and the owner kept
  // the move), so the ask that was waiting on them is accepted. Best-effort: Keep has already happened.
  if (change.kind === "UPDATE_PAYMENT" && change.payeeId && change.date && change.fromDate && change.date !== change.fromDate) {
    await markSupplierAskAccepted(storeId, change.payeeId, change.date, change.dueId);
  }

  return { ok: true, message: check.summary };
}

/**
 * Which WAITING supplier ask a kept moved payment accepts: the one for the exact bill that moved (the kept
 * change's dueId), falling back to the only waiting ask when there is exactly one for this supplier; several
 * waiting with no due match accepts none, so an acceptance is never attached to a guessed bill. Mirrors
 * pickWaitingSupplierAction in lib/recovery/supplier.ts; kept local because that module imports this module's
 * barrel (resolveDay), so a static import here would cycle. Pure: tested without a database.
 */
export function pickSupplierAskToAccept(
  waiting: readonly { id: string; dueId: string | null }[],
  dueId: string | null,
): { id: string; dueId: string | null } | null {
  if (dueId) {
    const exact = waiting.filter((a) => a.dueId === dueId);
    if (exact.length === 1) return exact[0]!;
  }
  return waiting.length === 1 ? waiting[0]! : null;
}

/**
 * Marks the WAITING recovery action for the bill this kept change moved ACCEPTED, with the new day as the
 * response (see pickSupplierAskToAccept for the matching rule). Refusals are marked at read time instead
 * (app/api/inbox/route.ts noteSupplierRefusal, and the WhatsApp receive path): an explicit refusal parse
 * closes the ask and replans, no Keep needed. Acceptance is signalled only by a kept moved payment, so it is
 * marked here. Never fails Keep.
 */
async function markSupplierAskAccepted(storeId: StoreId, payeeId: string, movedTo: IsoDate, dueId: string | null): Promise<void> {
  try {
    const db = getDb();
    if (typeof db.recoveryAction?.findMany !== "function") return;
    const waiting = await db.recoveryAction.findMany({
      where: { storeId, payeeId, status: "WAITING" },
      orderBy: { createdAt: "desc" },
      select: { id: true, dueId: true },
    });
    const accepted = pickSupplierAskToAccept(waiting, dueId);
    if (!accepted) return;
    const { setRecoveryActionStatus } = await import("@/lib/recovery/lifecycle");
    await setRecoveryActionStatus(storeId, accepted.id, "ACCEPTED", `Supplier agreed: payment moves to ${movedTo}.`);
  } catch (error) {
    console.error("[inbox] couldn't mark the supplier ask accepted:", error instanceof Error ? error.message : error);
  }
}

/**
 * The real order from a kept ADD_ORDER, inside Keep's transaction: the customer (added if new, with reminders off),
 * the next order number, and one line per product at the price Keep just checked. Unpaid and owed from its due day,
 * like any credit order: Recovery reminds the customer after that day (only with their consent), and it isn't counted
 * as money coming in until it's paid or promised.
 */
async function createOrderFrom(tx: Prisma.TransactionClient, storeId: StoreId, changeId: string, order: InboxOrderDraft, totalCents: Cents, dueOn: IsoDate, today: IsoDate): Promise<{ orderId: string; number: number; customerId: string }> {
  let customerId = order.customerId;
  if (customerId) {
    const found = await tx.customer.findFirst({ where: { id: customerId, storeId }, select: { id: true } });
    if (!found) throw new Error("That customer isn't in this shop.");
  } else {
    customerId = `${storeId}_cust_inbox_${id()}`;
    await tx.customer.create({ data: { id: customerId, storeId, name: order.customerName, email: "", contactConsent: false, firstSeenOn: today } });
  }
  const last = await tx.order.findFirst({ where: { storeId }, orderBy: { number: "desc" }, select: { number: true } });
  const number = (last?.number ?? 1000) + 1;
  const orderId = `${storeId}_ord_${number}`;
  await tx.order.create({ data: { id: orderId, storeId, number, customerId, status: "ABANDONED", placedOn: today, placedAt: realNow(), totalCents, dueOn } });
  await tx.orderItem.createMany({
    data: order.lines.map((l, i) => ({ id: `${orderId}_item_${i + 1}`, storeId, orderId, productId: l.productId, quantity: l.quantity, unitPriceCents: l.unitPriceCents })),
  });
  await tx.planChange.update({ where: { id: changeId }, data: { orderId } });
  return { orderId, number, customerId };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/** Saves a kept message as SIE search evidence for its customer. Never fails Keep: without SIE it does nothing. */
async function indexKeptMessage(storeId: StoreId, counterpartyId: string, message: string | null): Promise<void> {
  if (!message) return;
  try {
    const store = await getDb().store.findUnique({ where: { id: storeId }, select: { demoRunId: true } });
    await indexMessage(storeId, store?.demoRunId ?? null, counterpartyId, message);
  } catch (error) {
    console.error("[inbox] couldn't index the kept message:", error instanceof Error ? error.message : error);
  }
}

export type ShortPaymentDecision = "ACCEPT_SHORT" | "ASK_REST";

class StaleShortPayment extends Error {}

/** Records the owner's choice without contacting the customer. Asking for the balance leaves it recoverable. */
export async function decideShortPayment(storeId: StoreId, changeId: string, decision: ShortPaymentDecision): Promise<Decision> {
    if (!isDatabaseConfigured()) return { ok: false, message: "This decision needs the database, which isn't connected." };
    const db = getDb();
    const row = await db.planChange.findFirst({ where: { id: changeId, storeId, sender: { not: null }, kind: "SHORT_PAYMENT" } });
    if (!row) return { ok: false, message: "That short payment isn't in your inbox." };
    if (row.status !== "PROPOSED") return { ok: false, message: "That short payment was already decided." };

    const change: StoredChange = {
      kind: "SHORT_PAYMENT",
      amountCents: row.amountCents,
      date: null,
      fromDate: null,
      fromAmountCents: row.fromAmountCents,
      dueId: null,
      payeeId: null,
      orderId: row.orderId,
      label: row.label,
    };
    const check = checkKeep(change, await loadInboxContext(storeId));
    if (!check.ok) return { ok: false, message: check.reason };
    const receivedCents = change.amountCents!;
    const totalCents = change.fromAmountCents!;
    const shortfallCents = totalCents - receivedCents;
    const source = `From ${row.sender}: "${(row.message ?? "").slice(0, 180)}"`;

    try {
      await db.$transaction(async (tx) => {
        const claimed = await tx.planChange.updateMany({
          where: { id: changeId, storeId, status: "PROPOSED" },
          data: { status: "KEPT", decidedAt: realNow() },
        });
        if (claimed.count === 0) throw new AlreadyDecided();

        const orderUpdate = await tx.order.updateMany({
          where: { id: row.orderId!, storeId, status: "PARTIALLY_PAID", totalCents, netCents: receivedCents },
          data: decision === "ACCEPT_SHORT" ? { status: "PAID" } : { netCents: receivedCents },
        });
        if (orderUpdate.count === 0) throw new StaleShortPayment();

        if (decision === "ACCEPT_SHORT") {
          await tx.financialAdjustment.create({
            data: {
              id: `${storeId}_adj_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
              storeId,
              type: "ACCEPTED_DEDUCTION",
              amountCents: shortfallCents,
              obligationId: row.orderId,
              obligationType: "ORDER",
              reason: `Owner accepted the short payment. ${row.note ?? ""}`.slice(0, 500),
              approvedBy: "OWNER",
              approvedAt: realNow(),
            },
          });
          const promise = await tx.promise.findFirst({
            where: { storeId, obligationId: row.orderId, obligationType: "ORDER", status: { in: ["OPEN", "PARTIALLY_FULFILLED"] } },
            orderBy: { createdAt: "desc" },
          });
          if (promise) {
            const allocation = await tx.settlementAllocation.aggregate({
              where: { storeId, promiseId: promise.id, Settlement: { verified: true } },
              _sum: { amountCents: true },
            });
            const settledCents = allocation._sum.amountCents ?? 0;
            const newVersion = promise.version + 1;
            const status = settledCents >= receivedCents ? "FULFILLED" : "PARTIALLY_FULFILLED";
            const updated = await tx.promise.updateMany({
              where: { id: promise.id, storeId, version: promise.version },
              data: { promisedAmountCents: receivedCents, status, version: newVersion, updatedAt: realNow() },
            });
            if (updated.count === 0) throw new StaleShortPayment();
            await tx.promiseHistory.create({
              data: {
                id: `${promise.id}_h_${newVersion}`,
                promiseId: promise.id,
                storeId,
                revisionType: "OWNER_CONFIRMATION",
                previousAmountCents: promise.promisedAmountCents,
                newAmountCents: receivedCents,
                previousDate: promise.promisedDate,
                newDate: promise.promisedDate,
                reason: `Owner accepted a ${shortfallCents}-paise short payment.`,
                evidence: source,
              },
            });
          }
        }

        const title = decision === "ACCEPT_SHORT"
          ? `Accepted short payment: ${row.title}`
          : `Remainder still owed: ${row.title}`;
        await tx.planChange.update({ where: { id: changeId }, data: { title } });
        await tx.financialAuditEvent.create({
          data: {
            storeId,
            entityType: "PlanChange",
            entityId: changeId,
            action: decision,
            actor: "OWNER",
            before: { orderStatus: "PARTIALLY_PAID", totalCents, receivedCents },
            after: {
              orderStatus: decision === "ACCEPT_SHORT" ? "PAID" : "PARTIALLY_PAID",
              totalCents,
              shortfallCents,
              source,
            },
          },
        });
      });
    } catch (error) {
      if (error instanceof AlreadyDecided) return { ok: false, message: "Already decided." };
      if (error instanceof StaleShortPayment) return { ok: false, message: "The payment changed while you were deciding. Nothing was changed; forward it again." };
      throw error;
    }

  if (decision === "ACCEPT_SHORT") {
    return { ok: true, message: `Accepted the ${formatRupees(shortfallCents)} deduction. The order is settled.` };
  }
  return { ok: true, message: `${formatRupees(shortfallCents)} remains owed. No message was sent; the balance stays in Recovery.` };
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
    ? new Set((await db.order.findMany({ where: { storeId, id: { in: orderObligationIds }, status: { in: ["ABANDONED", "FAILED", "PENDING", "PARTIALLY_PAID"] } }, select: { id: true } })).map((o) => o.id))
    : new Set<string>();
  const rows = eligible.flatMap((p) => {
    if (p.obligationType === "ORDER" && p.obligationId && !unpaid.has(p.obligationId)) return [];
    return [{ promiseId: p.id, sender: p.counterpartyName, amountCents: p.promisedAmountCents, date: p.promisedDate, orderId: p.obligationId ?? p.id }];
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
