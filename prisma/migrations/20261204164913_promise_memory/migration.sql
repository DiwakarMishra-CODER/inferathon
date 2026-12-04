/*
  Warnings:

  - Added the required column `demoDate` to the `Store` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "PromiseStatus" AS ENUM ('OPEN', 'PARTIALLY_FULFILLED', 'FULFILLED', 'NOT_SEEN_YET', 'BROKEN', 'CANCELLED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "PromiseRevisionType" AS ENUM ('ORIGINAL', 'DATE_REVISION', 'AMOUNT_REVISION', 'SPLIT', 'CANCELLATION', 'PARTIAL_FULFILLMENT', 'MISSED_DEADLINE', 'LATE_SETTLEMENT', 'OWNER_CONFIRMATION', 'EVIDENCE_LINKED');

-- CreateEnum
CREATE TYPE "SettlementMethod" AS ENUM ('UPI', 'CASH', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "AdjustmentType" AS ENUM ('DISCOUNT', 'CREDIT_NOTE', 'DAMAGE_DEDUCTION', 'ACCEPTED_DEDUCTION');

-- AlterTable
ALTER TABLE "Store" ADD COLUMN     "demoDate" TEXT NOT NULL DEFAULT '2026-12-03';

-- CreateTable
CREATE TABLE "Promise" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "counterpartyId" TEXT,
    "counterpartyName" TEXT NOT NULL,
    "counterpartyType" TEXT NOT NULL,
    "obligationId" TEXT,
    "obligationType" TEXT,
    "promisedAmountCents" INTEGER NOT NULL,
    "promisedDate" TEXT NOT NULL,
    "status" "PromiseStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "sourceEvidence" TEXT,
    "sourceType" TEXT NOT NULL DEFAULT 'INBOX',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Promise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromiseHistory" (
    "id" TEXT NOT NULL,
    "promiseId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "revisionType" "PromiseRevisionType" NOT NULL,
    "previousAmountCents" INTEGER,
    "newAmountCents" INTEGER,
    "previousDate" TEXT,
    "newDate" TEXT,
    "reason" TEXT,
    "evidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromiseHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settlement" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" "SettlementMethod" NOT NULL,
    "transactionRef" TEXT,
    "sourceType" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "evidence" TEXT,
    "occurredOn" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Settlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SettlementAllocation" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "promiseId" TEXT,
    "obligationId" TEXT,
    "obligationType" TEXT,
    "amountCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettlementAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialAdjustment" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "type" "AdjustmentType" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "obligationId" TEXT,
    "obligationType" TEXT,
    "reason" TEXT NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinancialAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Promise_storeId_status_idx" ON "Promise"("storeId", "status");

-- CreateIndex
CREATE INDEX "Promise_storeId_counterpartyId_idx" ON "Promise"("storeId", "counterpartyId");

-- CreateIndex
CREATE INDEX "Promise_storeId_obligationId_idx" ON "Promise"("storeId", "obligationId");

-- CreateIndex
CREATE INDEX "Promise_storeId_promisedDate_idx" ON "Promise"("storeId", "promisedDate");

-- CreateIndex
CREATE INDEX "PromiseHistory_promiseId_createdAt_idx" ON "PromiseHistory"("promiseId", "createdAt");

-- CreateIndex
CREATE INDEX "PromiseHistory_storeId_idx" ON "PromiseHistory"("storeId");

-- CreateIndex
CREATE INDEX "Settlement_storeId_occurredOn_idx" ON "Settlement"("storeId", "occurredOn");

-- CreateIndex
CREATE INDEX "Settlement_storeId_verified_idx" ON "Settlement"("storeId", "verified");

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_storeId_transactionRef_key" ON "Settlement"("storeId", "transactionRef");

-- CreateIndex
CREATE INDEX "SettlementAllocation_storeId_settlementId_idx" ON "SettlementAllocation"("storeId", "settlementId");

-- CreateIndex
CREATE INDEX "SettlementAllocation_storeId_promiseId_idx" ON "SettlementAllocation"("storeId", "promiseId");

-- CreateIndex
CREATE INDEX "SettlementAllocation_storeId_obligationId_idx" ON "SettlementAllocation"("storeId", "obligationId");

-- CreateIndex
CREATE INDEX "FinancialAdjustment_storeId_obligationId_idx" ON "FinancialAdjustment"("storeId", "obligationId");

-- CreateIndex
CREATE INDEX "FinancialAdjustment_storeId_type_idx" ON "FinancialAdjustment"("storeId", "type");

-- AddForeignKey
ALTER TABLE "Promise" ADD CONSTRAINT "Promise_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromiseHistory" ADD CONSTRAINT "PromiseHistory_promiseId_fkey" FOREIGN KEY ("promiseId") REFERENCES "Promise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromiseHistory" ADD CONSTRAINT "PromiseHistory_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementAllocation" ADD CONSTRAINT "SettlementAllocation_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementAllocation" ADD CONSTRAINT "SettlementAllocation_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SettlementAllocation" ADD CONSTRAINT "SettlementAllocation_promiseId_fkey" FOREIGN KEY ("promiseId") REFERENCES "Promise"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinancialAdjustment" ADD CONSTRAINT "FinancialAdjustment_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
