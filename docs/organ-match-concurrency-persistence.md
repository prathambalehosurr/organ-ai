# Organ matching event concurrency and persistence design

**Status:** design only. No tables, workers, routes, rules, real-record readers, or notification delivery are added or enabled by this document. The synthetic harness remains in-memory and disconnected.

## Existing boundaries inspected

- The active application database helper is MariaDB/MySQL through `server/db.js` and `mysql2/promise`. `withTransaction()` pins one connection, begins/commits or rolls back, and runs `afterCommit` callbacks only after commit. The project uses InnoDB tables.
- Current organ matching routes persist logistics evaluations and audit rows, but the synthetic clinical shadow evaluator has no route, worker, reader, or persistence caller.
- Existing `notify()` inserts a `notifications` row and defers realtime publish/email wake-up until commit when called inside `withTransaction()`.
- Existing email delivery state is stored on notification rows and survives restart, but the dispatcher has only a process-local `running` guard and scans pending rows without a cross-process claim/lease. SMTP success followed by a process crash before marking `sent` can cause a resend. This is not a durable, exactly-once notification guarantee for future matching events.

## Proposed persistence model

Use the current MariaDB backend only if a separately reviewed future implementation is approved. Keep the following records append-only where possible; status fields are controlled transitions, while attempts and audit history are immutable.

| Record | Key constraints and contents | Purpose |
|---|---|---|
| Event receipt | `idempotency_key` unique; also unique `(event_type, aggregate_type, aggregate_id, aggregate_revision)`; source type/id/revision, accepted timestamp and event status | One durable receipt for one committed source revision. Never store a full patient/donor object in the event row. |
| Aggregate revision | Unique `(aggregate_type, aggregate_id)` row with monotonically increasing revision, incremented under lock with the source update | Orders changes and lets the worker detect that an event was superseded by a newer revision. |
| Evaluation attempt | Unique `(event_id, attempt_number)` and unique deterministic `evaluation_id`; lease/worker ID, pinned input revision references, policy ID/version/digest, start/end, status and safe error code | Makes claims, retries, evaluator build and version provenance inspectable after restart. |
| Immutable policy version | Unique `(policy_id, version)` plus catalogue digest, source document hashes, approval reference, effective interval and lifecycle; activation pointer is separately controlled | A run references the exact approved immutable version; edits create a new version, never update a version in place. Until approval this table remains empty/inactive. |
| Evaluation result/run | Unique `evaluation_id`; event and attempt references; outcome, coded criteria/missing fields, policy digest, input revision reference, evaluator build, result digest and timestamps | Persists a result only after the evaluation boundary has returned. Avoid raw input values and direct identity fields in ordinary result/audit rows. |
| Audit history | Append-only event/run/action/actor or worker principal, timestamp, correlation ID and safe reason code; no clinical payload | Records receipt, claim, retry, completion, block, supersession and reviewer action without duplicating sensitive detail. |
| Notification outbox | Unique idempotency key; run/candidate and consent/subscription references, authorized target, channel/template, minimized payload, status/attempt count/lease/next time | Separates committed notification intent from delivery. One logical notice can be queued once despite evaluation retries. |
| Delivery attempts | Unique `(outbox_id, attempt_number)`; provider status/reference, safe error code and timestamps | Distinguishes submitted from delivered and preserves retry history. |

Do not persist raw input snapshots in a generally accessible event table. A future evaluation must read an approved, immutable source revision or a privacy-reviewed encrypted/minimized snapshot reference. Whether such snapshots may be retained, for how long, and which columns can be read remains a clinical/privacy/legal decision. No recipient, donor, consent or hospital relationship may be inferred from existing identifiers without an approved linkage model.

### Uniqueness and state

- Event idempotency key is a stable digest of event type, aggregate type, aggregate ID and revision. A second insertion of the same tuple returns the existing receipt; a different payload under the same tuple is an integrity conflict, not a silent update.
- Keep newer revisions distinct. A worker checks the current aggregate revision before evaluation; older queued receipts are marked `superseded` (or terminally blocked with a coded reason) and cannot publish candidates or notices.
- Event states: `queued -> processing -> completed | blocked | retry | failed | superseded`. Processing rows require a lease expiration and claim token. Retry rows require a bounded attempt count and `available_at` backoff.
- Attempt rows have a deterministic ID derived from event key and attempt number. Unique constraints prevent duplicate attempt records. The policy and input revision references are copied into each attempt at claim time and never retargeted after a new version appears.
- Notification identity is unique per logical event/run, recipient or organization, channel, and template/purpose. If the existing `notifications` table is used, add an approved nullable unique idempotency key before the dispatcher relies on it; do not rely on a pre-insert existence check.

### Transaction boundaries and recovery

1. **Source change + event receipt:** write the organ/request/recipient change, increment its revision, and insert its matching event receipt in the same InnoDB transaction. If any step fails, roll back both the source change and event. A uniqueness conflict is handled as a duplicate receipt, never by overwriting the original.
2. **Claim:** in a short transaction, atomically claim one due event and increment attempt number. Use a row lock/skip-locked strategy only after confirming the deployed MariaDB version supports it; otherwise use a conditional compare-and-set update on eligible status and expired/null lease, then verify exactly one affected row. Commit the lease before evaluating so long evaluation work does not hold row locks.
3. **Evaluate:** run only the approved, version-pinned evaluator outside the transaction against the exact authorized input revision. This step is at-least-once: a worker can crash after evaluation and before saving. It must have no allocation, source-write, or delivery capability.
4. **Persist result + terminal event state + candidates + outbox + audit:** in one transaction, insert the unique evaluation result, update the attempt and event state, create/supersede candidate rows if approved policy permits, add notification outbox rows, and append safe audit records. Any failure rolls back the entire set. A retry sees the same event/attempt identity and cannot duplicate result or outbox rows.
5. **Dispatch:** claim outbox rows with a separate lease/CAS, record each delivery attempt, and write any internal `notifications` row plus outbox `submitted` state atomically. Trigger realtime/email only after that commit. A queue state or provider acceptance must never be labeled delivered.
6. **Crash recovery:** expired processing leases become claimable again. The retry creates a new attempt number but keeps the event key and pinned policy/input versions. A crash after the final persistence transaction leaves a terminal event and no rerun. A crash after external provider acceptance but before delivery status is committed is ambiguous; use provider idempotency/reconciliation if available, otherwise disclose at-least-once delivery and possible duplicates.

This design provides durable idempotent *records* when implemented with the constraints and atomic transactions; it cannot make an external email/SMS provider exactly-once without provider support. A database unique key alone does not serialize two workers claiming the same queued row.

## Safe synthetic coverage now

The in-memory tests can safely establish only process-local behavior:

- concurrent scheduled duplicate enqueue calls in one Node process produce one in-memory receipt;
- distinct revisions remain separate, while same-revision payload conflicts are rejected;
- retry exhaustion is bounded within one harness instance;
- a changed policy registry during evaluation does not alter the pinned immutable policy reference;
- reconstructing the harness loses all receipts and retries, demonstrating that restart recovery is unavailable.

These tests do **not** simulate multiple Node processes, database locks, transaction rollback, durable recovery, or a provider. No guarantee of cross-process idempotency, durable retries, atomic outbox delivery, or crash safety is claimed.

## Required future isolated integration tests

Run only against a newly created, disposable MariaDB test database with a dedicated test principal. Never target `obbs` or `obbs_demo`. The integration job must fail closed unless its database name and host are explicitly allowlisted as disposable; no migration or destructive test is part of this task.

1. **Two-worker claim race:** release two worker connections at a barrier against one queued event. Assert exactly one claim token/attempt lease succeeds; the other sees no claim. Repeat at lease expiry and confirm only one new attempt is created.
2. **Duplicate source transaction:** race two source writes/event inserts for the same event tuple. Assert the aggregate revision is incremented according to the source transaction contract, one receipt exists, and a conflicting payload is rejected/audited without replacing accepted data.
3. **Transaction rollback:** inject failures after source update, revision update, event insert, result insert, candidate insert and outbox insert. Assert each transaction leaves either all intended rows or none; no after-commit notification/realtime callback fires on rollback.
4. **Crash between evaluation and persistence:** let a worker finish evaluation, terminate before the result transaction, expire the lease, and retry. Assert no partial candidate/outbox exists, the attempt trail records the interruption, and only one final result/candidate/outbox identity is committed.
5. **Crash after persistence:** terminate after the result/outbox transaction commits but before acknowledging the worker. Redelivery must find a terminal event or existing unique result and create no duplicate candidate, audit action, or notice.
6. **Retry after restart:** stop the worker with a retryable event, recreate the worker process, and verify persisted attempt count, `available_at`, lease recovery, pinned rule/input version and maximum-attempt dead-letter behavior.
7. **Policy change race:** change the active policy pointer while a worker claims/evaluates. The attempt must use the immutable version/digest pinned at claim; new events may use the newly approved version, but the existing attempt must not silently switch.
8. **Duplicate notification prevention:** race dispatchers on the same outbox row; assert one claim and one internal notification row under the unique idempotency key. Inject provider timeout both before and after provider acceptance; verify retry/reconciliation behavior and ensure `submitted` is never presented as `delivered`.
9. **Isolation and authorization:** use fail-on-call allocation/notification doubles during evaluator tests, verify no evaluator dependency edge to operational services, and assert only authorized participating targets/outbox payload allowlists are persisted. Include privacy/access-log and retention checks after qualified approval.

## Blockers and gates

- No persistence adapter, schema changes, worker or integration database was created or run here.
- Real-record shadow evaluation remains disabled pending verified Karnataka sources, approved versioned policies, consent/identity linkage, least-privilege views, privacy and retention decisions, and qualified authorization.
- A production concurrency claim requires the isolated MariaDB tests above against the exact deployed server version. External delivery semantics require the selected provider's idempotency and reconciliation guarantees.
