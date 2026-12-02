-- The inbox agent's proposed changes (lib/inbox): a planned payment's new amount or day, and a customer's promise to pay.
ALTER TYPE "PlanChangeKind" ADD VALUE 'UPDATE_PAYMENT';
ALTER TYPE "PlanChangeKind" ADD VALUE 'EXPECT_MONEY';

-- The thing itself ("New kadhai"), which payment or order a change is about, what it was before, the message it came from, and when the owner decided.
ALTER TABLE "PlanChange" ADD COLUMN "label" TEXT,
ADD COLUMN "dueId" TEXT,
ADD COLUMN "orderId" TEXT,
ADD COLUMN "fromAmountCents" INTEGER,
ADD COLUMN "sender" TEXT,
ADD COLUMN "message" TEXT,
ADD COLUMN "decidedAt" TIMESTAMP(3);

CREATE INDEX "PlanChange_storeId_status_idx" ON "PlanChange"("storeId", "status");
