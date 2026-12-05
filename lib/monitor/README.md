# lib/monitor

Autonomous monitoring infrastructure for tmrw.

## Purpose

Runs scheduled and event-triggered checks over a store's promises and records each
run as a `MonitorRun` row with a lease, so two workers can never run the same
sweep twice.

## Public API

- `claimLease(storeId, demoRunId, runType, eventId)` - atomically claim a lease. Returns a lease token, or `null` if another worker holds an active lease or the run is already done.
- `renewLease(leaseToken)` - extend the lease expiry.
- `releaseLease(leaseToken)` - mark the run DONE.
- `failRun(leaseToken, error)` - mark the run FAILED.
- `sweepStore(storeId, today)` - verify every promise for the store.
- `verifyPromise(promiseId, storeId, today)` - if a promise is overdue and no payment has been found, transition it to `NOT_SEEN_YET`.

Each function also has a `...With(db, ...)` variant for tests and injected clients.

## Lease semantics

Lease claim is a compare-and-swap on `leaseToken`: a worker may take over only when
the existing lease is null or expired. An expired worker's token no longer matches
any row, so `renewLease`, `releaseLease` and `failRun` return `false` and commit nothing.

## Deduplication

- Event-triggered runs dedup by `(storeId, eventId)`.
- Scheduled runs dedup by `(storeId, demoRunId, date)` (recent runs within 23 hours).
