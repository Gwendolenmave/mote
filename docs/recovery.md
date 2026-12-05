# Recovery and idempotency

## Recovery principle

A retry must never require the caller to guess whether a durable write committed.

Every durable authority therefore distinguishes:

- exact replay of an already committed operation;
- conflicting reuse of an existing identity with changed payload;
- a genuinely new operation.

Exact replay is a success-class outcome. Changed payload under the same durable identity fails closed.

## Memory recovery

Memory and governance share one SQLite event container.

### Joint writes

Content and governance can be validated and appended in one transaction. A crash cannot intentionally publish content without the governance events supplied in the same operation.

### Lost acknowledgement

If COMMIT succeeds and the client loses the acknowledgement, repeating the exact event set returns `already_appended`. The retry does not become a semantic duplicate proposal.

A mixed set containing some already committed events and some new events is rejected rather than partially extended.

### Concurrent exact duplicates

Guarded memory creation acquires the SQLite write lock, rereads event truth, and only then classifies exact duplicates. Real independent-writer tests require one durable create and one typed duplicate/review result, with no contention crash.

### Historical state

Frozen Memory state can be reconstructed at an exact global event prefix. Content hash and full governed-state hash are separate, so a governance-only change alters state identity without pretending that content changed.

## Current State recovery

### Exact event replay

Current events use the same exact-replay rule: same identity and same payload is idempotent; altered payload fails closed.

### Commit acknowledgement loss

Tests inject a failure after COMMIT. Reopening the store and retrying the exact operation resolves to `already_appended`, while the authoritative record exists exactly once.

### Guarded scheduling

A scheduled transition can carry an expected predecessor revision. The store checks that revision and conflicting pending successors inside the same SQLite write transaction used for the append.

Exact replay is checked before the stale-revision precondition, so a caller that lost the first acknowledgement can retry the original operation safely.

### Lifecycle history

Replacement relation, revision, validity interval, and lifecycle are separate. This prevents restart/replay from deriving lifecycle from wall-clock guesses or relation fields.

## Interest and discovery recovery

Discovery run phase is durable.

An interrupted `reading` phase can be diagnosed after restart and resumed against the already selected source rather than rediscovering a different source.

Run transition identities are idempotent. A changed retry receipt under the same transition identity fails closed.

Attempt/read budget derives from durable history, so restart does not reset rate limits.

`doctor()` reports durable run integrity and resumable work.

## SQLite contention

Stores use WAL and narrow bounded contention handling. Retry is applied only where the authority requires it; Mote does not install a repository-wide policy that silently turns arbitrary SQLite errors into retries.

Automatic Memory has its own bounded control-plane ledger at `memory-maintenance.sqlite`. It stores Interaction identity/source digest, decision/generation identity, attempts and receipts; raw conversation remains in the trusted Evidence root. Startup reconciliation recreates a missing ingress receipt without a provider call. A processing row is returned to deferred on restart, a persisted decision can resume after a Memory commit acknowledgement loss, and final Memory writes still pass through `memory.sqlite`'s guarded duplicate authority. Provider errors remain retryable; a withdrawn or changed source is terminally refused.

Automatic Episode uses the same pattern in `episode-production.sqlite`: frontier watermarks and summary jobs are content-free control state, while exact message membership/source qualification remains in `evidence.sqlite` and final Episode state remains in `episodes.sqlite`. Reconciliation can recreate a missed closed-span job, processing rows return to deferred after restart, a persisted summary survives a lost publication acknowledgement, and the S3 qualifier refuses stale source publication.

The Runtime Host does not flatten those recovery contracts. Startup opens each authority and reconciles each lane; shutdown first cancels lane timers/scheduler leases, waits for bounded worker settlement, then closes the host-owned runtime resources in reverse order. A provider outage leaves the corresponding lane retryable or unconfigured while Memory/Episode/Interest authorities remain readable.

Contextual Interest genesis uses the same `interests.sqlite` authority: a reserved genesis attempt and its cooldown survive process restart, while an exact agent-originated Interest event is idempotent. A zero-action outcome never creates a placeholder Interest and cannot spin on every host tick.

General Wake accepts Activity before DeliveryPort work. `delivery.sqlite` is operational control state only: an accepted SEND is marked attempted before transport, then delivered and receipt-committed separately. After a crash with unknown transport outcome, restart reconciles the same delivery idempotency key and never starts a second outbound send merely because the acknowledgement was lost.

Daily Journal production uses `journal-production.sqlite` only for bounded decision/retry receipts; the existing Continuity Journal table remains final authority. A crash before append retries from the persisted decision, a commit before ACK loss replays the same target/body identity, and an incomplete evidence census refuses publication rather than manufacturing an empty day.

Long-horizon Continuity replacement uses source-manifest fingerprint + revision CAS in the existing Continuity store. Generation never replaces a projection if the required source census changed during the call; stale writers receive a precondition refusal and a later incremental rebuild can retry from the new manifest.

Work Learning uses `learning.sqlite` with WAL and `BEGIN IMMEDIATE`
transactions. Multi-record semantic transitions such as Skill approval and
Taste approval commit atomically; an injected failure before the approval
receipt rolls the entire transition back. Agency and Brief revision updates
serialize through the same write lock and reject stale revisions.

Nightly Reflection persists its bounded model decision under a deterministic
evidence digest before applying any proposals. If the process dies after the
provider call, restart reuses that decision, idempotently finishes Skill/Taste/
Memory candidate publication, then commits the completion receipt. Exact replay
does not call the provider twice.

## Migration recovery

Migration event identities are deterministic.

Re-running the same source import against the same target is an exact replay. If source content changes under the same durable identity, import fails closed instead of rewriting history.

Legacy source stores are read-only during import.

## Backup and restore

Per-authority backups validate SQLite integrity and schema.

Whole-vault backup additionally verifies that authority digests and event counts are unchanged across the copy window. A concurrent write aborts publication.

The vault receipt records the files and authority digests required for restore. Restore stages and verifies all files before publishing them to the target vault.

Backup schema v6 includes `learning.sqlite` and fences its authority digest
with the other durable stores. Pre-learning schema-v5 backups remain accepted:
their original seven stores are verified, and restore initializes a new empty
Learning authority rather than invalidating an older backup.

## Failure classes a reviewer should exercise

- failure before BEGIN;
- failure after validation but before insert;
- failure after insert but before COMMIT;
- durable COMMIT followed by lost acknowledgement;
- two independent writers racing the same fact or transition;
- restart during an Interest reading run;
- stale expected Current revision;
- exact retry after restart;
- changed payload under reused identity;
- source database or backup integrity failure.

For every case, the acceptable durable result is zero transitions or exactly one transition, never an ambiguous half-state.
