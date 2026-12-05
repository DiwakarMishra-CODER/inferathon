-- CreateTable
CREATE TABLE "MessageEmbedding" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "demoRunId" TEXT,
    "sourceKind" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "counterpartyId" TEXT,
    "counterpartyKind" TEXT,
    "text" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[] NOT NULL,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MessageEmbedding_storeId_idx" ON "MessageEmbedding"("storeId");

-- CreateIndex
CREATE INDEX "MessageEmbedding_storeId_sourceKind_idx" ON "MessageEmbedding"("storeId", "sourceKind");

-- CreateIndex
CREATE INDEX "MessageEmbedding_storeId_sourceId_idx" ON "MessageEmbedding"("storeId", "sourceId");

-- AddForeignKey
ALTER TABLE "MessageEmbedding" ADD CONSTRAINT "MessageEmbedding_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
