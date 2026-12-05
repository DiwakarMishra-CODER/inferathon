-- CreateEnum
CREATE TYPE "RecoveryActionStatus" AS ENUM ('PROPOSED', 'APPROVED', 'WAITING', 'ACCEPTED', 'REFUSED', 'EXPIRED', 'DONE');

-- CreateTable
CREATE TABLE "RecoveryAction" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "demoRunId" TEXT,
    "kind" TEXT NOT NULL,
    "status" "RecoveryActionStatus" NOT NULL DEFAULT 'PROPOSED',
    "targetKind" TEXT,
    "targetId" TEXT,
    "payeeId" TEXT,
    "orderId" TEXT,
    "dueId" TEXT,
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "supplierResponse" TEXT,
    "respondedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecoveryAction_storeId_status_idx" ON "RecoveryAction"("storeId", "status");
CREATE INDEX "RecoveryAction_storeId_targetId_idx" ON "RecoveryAction"("storeId", "targetId");

-- AddForeignKey
ALTER TABLE "RecoveryAction" ADD CONSTRAINT "RecoveryAction_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
