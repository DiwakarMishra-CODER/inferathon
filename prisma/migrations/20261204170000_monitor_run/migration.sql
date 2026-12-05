-- CreateEnum
CREATE TYPE "MonitorRunType" AS ENUM ('SCHEDULED', 'EVENT');

-- CreateEnum
CREATE TYPE "MonitorRunStatus" AS ENUM ('STARTED', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "MonitorRun" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "demoRunId" TEXT NOT NULL,
    "runType" "MonitorRunType" NOT NULL,
    "eventId" TEXT,
    "status" "MonitorRunStatus" NOT NULL DEFAULT 'STARTED',
    "leaseToken" TEXT,
    "leaseExpiry" TIMESTAMP(3),
    "workerId" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "MonitorRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MonitorRun_storeId_eventId_idx" ON "MonitorRun"("storeId", "eventId");

-- CreateIndex
CREATE INDEX "MonitorRun_storeId_demoRunId_idx" ON "MonitorRun"("storeId", "demoRunId");

-- AddForeignKey
ALTER TABLE "MonitorRun" ADD CONSTRAINT "MonitorRun_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Extend ActionType enum for supplier asks (used by recovery)
ALTER TYPE "ActionType" ADD VALUE IF NOT EXISTS 'ASK_SUPPLIER';
