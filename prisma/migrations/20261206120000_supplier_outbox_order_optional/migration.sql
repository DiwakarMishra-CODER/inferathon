-- Supplier extension messages (ASK_SUPPLIER) go to the simulated outbox but are not about a customer
-- order, so OutboxMessage.orderId must be nullable. Reminder rows keep their order id unchanged.
ALTER TABLE "OutboxMessage" ALTER COLUMN "orderId" DROP NOT NULL;
