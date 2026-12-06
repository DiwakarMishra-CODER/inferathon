-- A WhatsApp order the inbox agent read becomes a proposal the owner keeps or discards; kept, it becomes a real order.
ALTER TYPE "PlanChangeKind" ADD VALUE 'ADD_ORDER';
ALTER TABLE "PlanChange" ADD COLUMN "details" JSONB;
