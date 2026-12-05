ALTER TYPE "OrderStatus" ADD VALUE 'PARTIALLY_PAID';
ALTER TYPE "PlanChangeKind" ADD VALUE 'SHORT_PAYMENT';
ALTER TABLE "PaymentAttempt" ADD COLUMN "requestedCents" INTEGER;
UPDATE "PaymentAttempt" AS attempt
SET "requestedCents" = "Order"."totalCents"
FROM "Order"
WHERE attempt."orderId" = "Order"."id";
