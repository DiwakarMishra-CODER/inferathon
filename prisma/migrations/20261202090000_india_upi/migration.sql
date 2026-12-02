-- tmrw for Indian shops: simulated UPI payments replace PayPal, and money is in rupees.
-- Renames only: no rows are added or removed, and existing values are mapped to their UPI meaning.

-- Rupees and India time by default.
ALTER TABLE "Store" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "Store" ALTER COLUMN "timezone" SET DEFAULT 'Asia/Kolkata';

-- Suppliers are paid over UPI.
ALTER TYPE "SupplierPaymentMethod" RENAME VALUE 'PAYPAL_PAYOUTS' TO 'UPI';
ALTER TABLE "Store" ALTER COLUMN "supplierPaymentMethod" SET DEFAULT 'UPI';

-- An order is "paid", not "captured".
ALTER TYPE "OrderStatus" RENAME VALUE 'CAPTURED' TO 'PAID';

-- Payment references: the UPI request id and the bank's UTR number.
ALTER TABLE "Order" RENAME COLUMN "paypalOrderId" TO "upiRequestId";
ALTER TABLE "Order" RENAME COLUMN "paypalCaptureId" TO "utr";
ALTER TABLE "LedgerEntry" RENAME COLUMN "paypalRef" TO "paymentRef";
ALTER TABLE "Payee" RENAME COLUMN "paypalEmail" TO "upiId";
ALTER TABLE "Receipt" RENAME COLUMN "paypalIdsChecked" TO "paymentIdsChecked";
ALTER TABLE "ReceiptEvent" RENAME COLUMN "paypalIds" TO "paymentIds";
ALTER TABLE "OutboxMessage" RENAME COLUMN "paypalOrderId" TO "upiRequestId";
ALTER TABLE "PaymentAttempt" RENAME COLUMN "paypalOrderId" TO "upiRequestId";
ALTER TABLE "PaymentAttempt" RENAME COLUMN "paypalCaptureId" TO "utr";
ALTER INDEX "PaymentAttempt_paypalOrderId_key" RENAME TO "PaymentAttempt_upiRequestId_key";
ALTER INDEX "PaymentAttempt_paypalCaptureId_idx" RENAME TO "PaymentAttempt_utr_idx";

-- UPI has no separate "approve" step: a request is paid, fails, or is declined.
ALTER TYPE "PaymentAttemptStatus" RENAME TO "PaymentAttemptStatus_old";
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('CREATED', 'PAID', 'FAILED', 'DECLINED', 'REFUNDED');
ALTER TABLE "PaymentAttempt" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "PaymentAttempt" ALTER COLUMN "status" TYPE "PaymentAttemptStatus" USING (
  CASE "status"::text
    WHEN 'APPROVED' THEN 'CREATED'
    WHEN 'CAPTURED' THEN 'PAID'
    WHEN 'DENIED' THEN 'FAILED'
    WHEN 'CANCELLED' THEN 'DECLINED'
    ELSE "status"::text
  END
)::"PaymentAttemptStatus";
ALTER TABLE "PaymentAttempt" ALTER COLUMN "status" SET DEFAULT 'CREATED';
DROP TYPE "PaymentAttemptStatus_old";
