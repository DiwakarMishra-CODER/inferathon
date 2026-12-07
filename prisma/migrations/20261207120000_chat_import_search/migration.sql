-- Additive only: search needs when a message was sent (not indexed), and chat import needs its own evidence rows.
ALTER TABLE "MessageEmbedding" ADD COLUMN "occurredAt" TIMESTAMP(3);

CREATE TABLE "ImportedMessage" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "counterpartyId" TEXT,
    "demoRunId" TEXT,
    "processedAt" TIMESTAMP(3),
    "source" TEXT NOT NULL DEFAULT 'whatsapp-export',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportedMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ImportedMessage_storeId_fingerprint_key" ON "ImportedMessage"("storeId", "fingerprint");
CREATE INDEX "ImportedMessage_storeId_at_idx" ON "ImportedMessage"("storeId", "at");
ALTER TABLE "ImportedMessage" ADD CONSTRAINT "ImportedMessage_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
