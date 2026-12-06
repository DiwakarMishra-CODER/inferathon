-- Real WhatsApp, receive only: phones linked to a copy of the shop, and the messages they send.

-- CreateEnum
CREATE TYPE "WhatsAppMessageKind" AS ENUM ('TEXT', 'VOICE', 'PHOTO', 'OTHER');

-- CreateEnum
CREATE TYPE "WhatsAppMessageStatus" AS ENUM ('READING', 'READ', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "WhatsAppLink" (
    "storeId" TEXT NOT NULL,
    "playsAs" TEXT NOT NULL,
    "code" TEXT,
    "codeAt" TIMESTAMP(3),
    "phoneKey" TEXT,
    "linkedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppLink_pkey" PRIMARY KEY ("storeId")
);

-- CreateTable
CREATE TABLE "WhatsAppMessage" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "kind" "WhatsAppMessageKind" NOT NULL,
    "playsAs" TEXT NOT NULL,
    "status" "WhatsAppMessageStatus" NOT NULL DEFAULT 'READING',
    "text" TEXT,
    "note" TEXT,
    "result" JSONB,
    "changeId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppLink_code_key" ON "WhatsAppLink"("code");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppLink_phoneKey_key" ON "WhatsAppLink"("phoneKey");

-- CreateIndex
CREATE INDEX "WhatsAppMessage_storeId_receivedAt_idx" ON "WhatsAppMessage"("storeId", "receivedAt");

-- AddForeignKey
ALTER TABLE "WhatsAppMessage" ADD CONSTRAINT "WhatsAppMessage_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

