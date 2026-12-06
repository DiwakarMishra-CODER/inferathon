-- A supplier's promise to take money off their next bill, checked when that bill arrives.
ALTER TYPE "PlanChangeKind" ADD VALUE 'ADD_CREDIT';

-- CreateEnum
CREATE TYPE "SupplierCreditStatus" AS ENUM ('PROMISED', 'SHOWN', 'CANCELLED');

-- CreateTable
CREATE TABLE "SupplierCredit" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "payeeName" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "promisedOn" TEXT NOT NULL,
    "status" "SupplierCreditStatus" NOT NULL DEFAULT 'PROMISED',
    "shownOnDueId" TEXT,
    "shownOn" TEXT,
    "sourceEvidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupplierCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierCredit_storeId_payeeId_status_idx" ON "SupplierCredit"("storeId", "payeeId", "status");

-- AddForeignKey
ALTER TABLE "SupplierCredit" ADD CONSTRAINT "SupplierCredit_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
