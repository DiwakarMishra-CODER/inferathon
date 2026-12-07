-- Additive only: durable chat-import idempotency marker.
-- ImportedMessage.processedAt records when the inbox agent successfully read a message, so a
-- restart/redeploy between import runs never re-reads it and saves a duplicate proposal.
-- "ImportedMessage" is created by 20261207120000_chat_import_search already including this
-- column in this repo; IF NOT EXISTS keeps this migration a no-op there and a safeguard on
-- any database whose table predates the column. It never drops or rewrites existing data.
ALTER TABLE "ImportedMessage" ADD COLUMN IF NOT EXISTS "processedAt" TIMESTAMP(3);
