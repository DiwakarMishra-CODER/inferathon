import type { PrismaClient } from "@/generated/prisma/client";
import type { ActionProposal, Due, PayeeKind } from "@/types";
import { createPaymentRequest, payToUpiId, refundPayment, UpiError } from "@/lib/upi";
import { getDues } from "@/lib/forecast";
import { checkOutgoing, type OutgoingPurpose, type SieApi } from "@/lib/sie";
import { recordAttempt } from "@/lib/store";
import { realNow, today } from "@/lib/shared/clock";
import { formatDay } from "@/lib/shared/dates";
import { formatCents } from "@/lib/shared/money";
import { ExecutionError, type ExecutionResult } from "./flow";

/**
 * The executor: the ONLY code that carries out actions (AGENTS.md section 4). It runs after APPROVE, or after the
 * owner approves an ESCALATE and the BLOCK rules pass again. Money goes through the simulated UPI gateway (lib/upi),
 * with ids made from the action's idempotency key, so a retry never pays twice. Everything is simulated and says so.
 *
 * Every message it sends (a reminder to a customer, a request to a supplier) is read first by SIE's guard model
 * (lib/sie/outgoing.ts); only "Safe" goes out, and a guard that can't answer means nothing is sent.
 */

type Proposal<K extends ActionProposal["type"]> = Extract<ActionProposal, { type: K }>;

const LEDGER_CATEGORY: Record<PayeeKind, "SUPPLIER" | "BILL" | "OWNER_TRANSFER" | "LOAN_REPAYMENT"> = {
  SUPPLIER: "SUPPLIER",
  BILL: "BILL",
  OWNER_TRANSFER: "OWNER_TRANSFER",
  LOAN: "LOAN_REPAYMENT",
};

export const PAYMENT_LINK = "{payment_link}";

/** A reminder template, used when there's no drafted text. Code, never AI, puts the link in. */
function reminderTemplate(name: string, shop: string, number: number, amountCents: number): string {
  return `Namaste ${name}, a gentle reminder from ${shop} about order #${number} (${formatCents(amountCents)}). You can pay by UPI here: ${PAYMENT_LINK}. Thank you, ${shop}.`;
}

/** Puts the payment link where the draft asks for it, or at the end. */
export function withPaymentLink(draft: string, link: string): string {
  return draft.includes(PAYMENT_LINK) ? draft.replaceAll(PAYMENT_LINK, link) : `${draft}\n\n${link}`;
}

/** The gateway's refusals in plain words: nothing moved. */
async function viaUpi<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof UpiError) throw new ExecutionError(error.message);
    throw error;
  }
}

export interface ExecutorOptions {
  /** The SIE client for the guard model; null means no guard is available, so messages fail closed and nothing is sent. Omitted: the live one, when SIE is set up. */
  sie?: SieApi | null;
}

export function createExecutor(db: PrismaClient, options: ExecutorOptions = {}) {
  const guardCheck = (text: string, purpose: OutgoingPurpose) => (options.sie !== undefined ? checkOutgoing(text, purpose, options.sie) : checkOutgoing(text, purpose));

  /** A payment from today on, whether it has its own row or is still a projection from a found payee. */
  async function findDue(storeId: string, dueId: string): Promise<Due> {
    const due = (await getDues(storeId)).find((d) => d.id === dueId);
    if (!due) throw new ExecutionError("That payment isn't due any more, so nothing was changed.");
    return due;
  }

  async function sendReminder(p: Proposal<"SEND_REMINDER">): Promise<ExecutionResult> {
    const order = await db.order.findFirst({ where: { id: p.params.orderId, storeId: p.storeId }, include: { customer: true, store: { select: { name: true } } } });
    if (!order) throw new ExecutionError("That order isn't there any more, so no reminder was sent.");
    const amountCents = Math.max(0, order.totalCents - (order.netCents ?? 0));
    if (amountCents <= 0 || amountCents !== p.amountCents) throw new ExecutionError("The amount still owed changed, so no reminder was sent. Check Recovery again.");
    const shop = order.store.name;
    // A fresh UPI payment link for the unpaid order, made now (never in the seed), with the amount fixed. Making it
    // first is safe: its ids come from the idempotency key, so if the guard flags every text below the link exists
    // unused, and the next attempt reuses the same link instead of making a second one.
    const request = await viaUpi(() =>
      createPaymentRequest({ storeId: p.storeId, orderId: order.id, orderNumber: order.number, amountCents, shopName: shop, idempotencyKey: p.idempotencyKey }),
    );
    const paymentUrl = request.payUrl ?? request.intentUri;
    // The guard model reads the FINAL body, payment link included, byte for byte as it will be sent. A drafted text
    // it flags gives way to the plain template (with the same link), which must pass too; if nothing passes,
    // nothing is sent, and the error (and the receipt detail built from it) quotes the last body actually checked.
    const template = reminderTemplate(order.customer.name, shop, order.number, amountCents);
    let body = withPaymentLink(p.draftText ?? template, paymentUrl);
    let check = await guardCheck(body, "customer_reminder");
    let fellBack = false;
    if (!check.ok && p.draftText) {
      const fallbackBody = withPaymentLink(template, paymentUrl);
      const again = await guardCheck(fallbackBody, "customer_reminder");
      if (!again.ok) throw new ExecutionError(`Reminder to ${order.customer.name}: ${again.note}`);
      body = fallbackBody;
      check = again;
      fellBack = true;
    }
    if (!check.ok) throw new ExecutionError(`Reminder to ${order.customer.name}: ${check.note}`);
    await db.$transaction(async (tx) => {
      await recordAttempt({ storeId: p.storeId, orderId: order.id, upiRequestId: request.id, amountCents, source: "REMINDER" }, tx);
      await tx.outboxMessage.create({
        data: {
          storeId: p.storeId,
          proposalId: p.id,
          orderId: order.id,
          to: order.customer.email,
          subject: p.sequence > 1 ? `A last reminder about ${shop} order #${order.number}` : `${shop}: order #${order.number}`,
          body,
          checkoutUrl: request.payUrl ?? "",
          upiRequestId: request.id,
          simulated: true,
        },
      });
    });
    return {
      detail: `Reminder to ${order.customer.name} put in Sent reminders (simulated), with a UPI payment link for ${formatCents(amountCents)}.${fellBack ? " The drafted text was flagged, so the plain template went instead." : ""} ${check.note}`,
      paymentIds: [request.id],
    };
  }

  async function setAside(p: Proposal<"SET_ASIDE">): Promise<ExecutionResult> {
    const { dailyAmountCents, startOn, endOn, forDate } = p.params;
    await db.setAside.create({ data: { storeId: p.storeId, proposalId: p.id, dailyAmountCents, startOn, endOn, forDate, active: true } });
    return {
      detail: `Keeping ${formatCents(dailyAmountCents)} a day back from your transfers to the bank until ${formatDay(forDate)}: ${formatCents(p.amountCents)} in all.`,
      paymentIds: [],
    };
  }

  async function movePayment(p: Proposal<"MOVE_PAYMENT">): Promise<ExecutionResult> {
    const { dueId, fromOn, toOn } = p.params;
    const due = await findDue(p.storeId, dueId);
    const moved = { dueOn: toOn, movedFromOn: fromOn, status: "MOVED" as const, simulated: true };
    await db.due.upsert({
      where: { id: dueId },
      update: moved,
      create: { id: dueId, storeId: p.storeId, payeeId: due.payeeId, amountCents: due.amountCents, ...moved },
    });
    return {
      detail: `Moved ${due.payeeName}'s ${formatCents(due.amountCents)} payment from ${formatDay(fromOn)} to ${formatDay(toOn)}. Simulated: no real payment date changed.`,
      paymentIds: [],
    };
  }

  async function gapLoan(p: Proposal<"GAP_LOAN">): Promise<ExecutionResult> {
    const { amountCents, feeCents, repayOn } = p.params;
    await db.gapLoan.create({ data: { storeId: p.storeId, proposalId: p.id, amountCents, feeCents, receivedOn: today(), repayOn, simulated: true } });
    return {
      detail: `Simulated loan recorded: ${formatCents(amountCents)} in today, ${formatCents(amountCents + feeCents)} back on ${formatDay(repayOn)}. No real loan was made.`,
      paymentIds: [],
    };
  }

  async function paySupplier(p: Proposal<"PAY_SUPPLIER">): Promise<ExecutionResult> {
    const payee = await db.payee.findFirst({ where: { id: p.params.payeeId, storeId: p.storeId } });
    if (!payee) throw new ExecutionError("That supplier isn't there any more, so nothing was paid.");
    if (!payee.upiId) throw new ExecutionError(`${payee.name} has no UPI ID saved, so nothing was paid.`);
    const upiId = payee.upiId;
    const due = p.params.dueId ? await findDue(p.storeId, p.params.dueId) : null;
    const { paymentRef, utr } = await viaUpi(() => payToUpiId({ upiId, amountCents: p.amountCents, note: payee.name, idempotencyKey: p.idempotencyKey }));
    const day = today();
    await db.$transaction([
      db.ledgerEntry.create({
        data: {
          id: `${p.id}_out`,
          storeId: p.storeId,
          occurredOn: day,
          direction: "OUT",
          amountCents: p.amountCents,
          category: LEDGER_CATEGORY[payee.kind],
          description: payee.name,
          payeeId: payee.id,
          paymentRef: utr,
        },
      }),
      ...(due
        ? [
            db.due.upsert({
              where: { id: due.id },
              update: { status: "PAID" },
              create: { id: due.id, storeId: p.storeId, payeeId: payee.id, dueOn: due.dueOn, amountCents: due.amountCents, status: "PAID" },
            }),
          ]
        : []),
    ]);
    return { detail: `Paid ${payee.name} ${formatCents(p.amountCents)} by UPI to ${upiId} (simulated), UTR ${utr}.`, paymentIds: [paymentRef, utr] };
  }

  async function refund(p: Proposal<"REFUND">): Promise<ExecutionResult> {
    const order = await db.order.findFirst({ where: { id: p.params.orderId, storeId: p.storeId } });
    if (!order) throw new ExecutionError("That order isn't there any more, so nothing was refunded.");
    const utr = p.params.utr ?? order.utr;
    if (!utr || order.status !== "PAID") throw new ExecutionError(`Order #${order.number} has no UPI payment to refund.`);
    const payment = await db.paymentAttempt.findFirst({ where: { storeId: p.storeId, orderId: order.id, utr, status: "PAID" } });
    if (!payment || payment.netCents === null || p.amountCents > payment.netCents) {
      throw new ExecutionError("The refund is more than this UPI payment. Nothing was refunded.");
    }
    const { refundId } = await viaUpi(() => refundPayment({ utr, amountCents: p.amountCents, idempotencyKey: p.idempotencyKey }));
    await db.$transaction([
      db.ledgerEntry.create({
        data: {
          id: `${p.id}_out`,
          storeId: p.storeId,
          occurredOn: today(),
          direction: "OUT",
          amountCents: p.amountCents,
          category: "REFUND",
          description: `Refund for order #${order.number}`,
          orderId: order.id,
          paymentRef: refundId,
        },
      }),
      db.order.updateMany({ where: { id: order.id, storeId: p.storeId }, data: { status: "REFUNDED" } }),
    ]);
    return { detail: `Refunded ${formatCents(p.amountCents)} for order #${order.number} by UPI (simulated).`, paymentIds: [utr, refundId] };
  }

  async function askSupplier(p: Proposal<"ASK_SUPPLIER">): Promise<ExecutionResult> {
    const payee = await db.payee.findFirst({ where: { id: p.params.payeeId, storeId: p.storeId } });
    if (!payee) throw new ExecutionError("That supplier isn't there any more, so nothing was asked.");
    // Send the text the owner saw and approved (draftText), and only if the guard model passes it.
    const body = p.draftText ?? p.params.message;
    const check = await guardCheck(body, "supplier_request");
    if (!check.ok) throw new ExecutionError(`Message to ${payee.name}: ${check.note}`);
    // The outbox message and the WAITING recovery action are written in ONE transaction: either both land or
    // neither does, so the shop is never shown as having asked a question nobody can answer (or tracked an ask
    // that was never sent). The recovery action's id is deterministic from the proposal id (the same pattern as
    // the `${p.id}_out` ledger entries above): a retry after a partial failure cannot mint a second WAITING row,
    // because the transaction fails on the duplicate id and rolls the outbox row back with it. Failures propagate
    // to the Guard flow's existing error handling; nothing is swallowed here.
    // The WAITING row carries the same fields the lifecycle writes for an ask, so the supplier's reply can be
    // marked accepted or refused against it and stale asks expire. The proposal carries no requested/original
    // dates (its params are payee, due and message), so the due links the original date and the message
    // carries the ask itself.
    await db.$transaction(async (tx) => {
      await tx.outboxMessage.create({
        data: {
          storeId: p.storeId,
          proposalId: p.id,
          // A supplier message is not about a customer order, so orderId stays null (the column is optional since
          // the supplier outbox migration; a due/payee id is never an Order id and would break the FK).
          orderId: null,
          to: payee.name,
          subject: `Message to ${payee.name}`,
          // Both propose paths set draftText and params.message to the same checked body; preferring draftText keeps
          // display and send identical.
          body,
          checkoutUrl: "",
          upiRequestId: null,
          simulated: true,
        },
      });
      await tx.recoveryAction.create({
        data: {
          id: `${p.id}_ra`,
          storeId: p.storeId,
          kind: "ASK_SUPPLIER",
          status: "WAITING",
          targetKind: "PAYEE",
          targetId: payee.id,
          payeeId: payee.id,
          orderId: null,
          dueId: p.params.dueId ?? null,
          amountCents: p.amountCents,
          message: body,
          maxAttempts: 3,
          expiresAt: new Date(realNow().getTime() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    });
    return { detail: `Asked ${payee.name} for more time (simulated). No payment date was changed. ${check.note}`, paymentIds: [] };
  }

  async function hold(p: Proposal<"HOLD_ORDER">): Promise<ExecutionResult> {
    const order = await db.order.findFirst({ where: { id: p.params.orderId, storeId: p.storeId }, select: { number: true } });
    if (!order) throw new ExecutionError("That order isn't there any more, so nothing was held.");
    await db.order.updateMany({ where: { id: p.params.orderId, storeId: p.storeId }, data: { riskHold: true } });
    return { detail: `Order #${order.number} is on hold. Its money isn't counted until you release it.`, paymentIds: [] };
  }

  return async function execute(proposal: ActionProposal): Promise<ExecutionResult> {
    switch (proposal.type) {
      case "SEND_REMINDER":
        return sendReminder(proposal);
      case "SET_ASIDE":
        return setAside(proposal);
      case "MOVE_PAYMENT":
        return movePayment(proposal);
      case "GAP_LOAN":
        return gapLoan(proposal);
      case "PAY_SUPPLIER":
        return paySupplier(proposal);
      case "REFUND":
        return refund(proposal);
      case "ASK_SUPPLIER":
        return askSupplier(proposal);
      case "HOLD_ORDER":
        return hold(proposal);
    }
  };
}

