-- One lease row per (storeId, eventId): backs the atomic claim in
-- lib/monitor (concurrent claims for the same event must yield one token).
-- Scheduled runs have eventId NULL and are unaffected (partial index).
-- First drop any duplicate rows the old racy create could have produced,
-- keeping the best row per (storeId, eventId): a DONE row beats any other
-- status (that event completed; re-running its sweep would be wasted work),
-- then the earliest start, then the smallest id. MonitorRun rows are
-- ephemeral run logs, so this loses no financial data.
DELETE FROM "MonitorRun" a
USING "MonitorRun" b
WHERE a."storeId" = b."storeId"
  AND a."eventId" = b."eventId"
  AND a."eventId" IS NOT NULL
  AND (
    (b.status = 'DONE' AND a.status <> 'DONE')
    OR ((b.status = 'DONE') = (a.status = 'DONE') AND b."startedAt" < a."startedAt")
    OR ((b.status = 'DONE') = (a.status = 'DONE') AND b."startedAt" = a."startedAt" AND b.id < a.id)
  );

CREATE UNIQUE INDEX IF NOT EXISTS "MonitorRun_storeId_eventId_unique"
  ON "MonitorRun"("storeId", "eventId")
  WHERE "eventId" IS NOT NULL;
