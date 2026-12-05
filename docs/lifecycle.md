# Lifecycle contracts

## Memory

Memory content lifecycle is:

```text
created/revised -> active
active -> superseded
active -> inactive
```

Revision keeps the same conceptual Memory identity and immutable history. Supersession points from an old conceptual record to an independently existing replacement.

Governance lifecycle is independent:

- candidate;
- owner confirmed;
- policy activated;
- sealed / unsealed;
- retrieval enabled / disabled;
- optional expiry;
- semantic-scope evolution;
- entity-identity attachment.

A candidate can exist durably while remaining absent from ordinary recall.

## Current State

Current State keeps three independent concepts:

- replacement relation;
- lifecycle;
- validity interval.

Lifecycle is `active | superseded | inactive`. Revision is a monotonic integer axis.

A future transition is represented as:

1. revise predecessor interval to end at the boundary;
2. create successor with a replacement relation and future `validFrom`;
3. keep both lifecycle records active until their validity windows determine visibility.

An immediate replacement adds an explicit supersession event in the same operation.

Canceling a pending transition restores the predecessor interval and supersedes the pending successor. Replacing a pending transition may contain two predecessor revisions in one legacy operation: restore the old interval, then close it at the new boundary.

Historical records remain revisable for correction without becoming current again.

## Interest

Interest lifecycle is:

```text
active <-> paused
active/paused -> abandoned
```

Abandoned is terminal for legacy reconstruction.

Origin does not change when lifecycle changes.

## Discovery run

Discovery work uses durable phases rather than an in-memory progress flag. The exact phases are defined by the Interest store and include reservation, candidate selection, reading, delivery, and terminal decisions.

Important lifecycle rules:

- NO_ACTION and DEFER are normal terminals, not errors;
- no active Interest means zero model/network work;
- restart does not reset attempt/read budgets;
- an interrupted reading phase remains diagnosable and resumable;
- exact phase-transition replay is idempotent;
- changed retry payload under the same operation identity fails closed.

## Reading windows

Reading progress is derived from durable Reading Notes. There is no second mutable progress authority.

Unread windows are preferred. Once all windows have been read, bounded rereading is allowed.

## Entity identity

Alias identity has its own validity condition: the attached `sourceEventId` must equal the Memory's current content event. A content revision therefore invalidates the prior identity without deleting its history.

## Backup lifecycle

Whole-vault backup follows:

```text
measure authorities -> stage copies -> remeasure -> verify -> publish receipt
```

Any authority change during the window aborts publication.

Restore follows:

```text
read receipt -> stage copies -> verify bytes/schema/integrity/authority digests -> publish
```

A partially verified restore is never published.

## Trusted client bridge

The stdio MCP surface is context-only with respect to trusted evidence: a
model-visible tool cannot claim that a user or assistant said something. A
cooperating local client may instead use the privileged JSONL bridge emitted by
`mote client add`:

```text
begin_turn -> Context Receipt + bounded context envelope
complete_turn -> one source-bound trusted Interaction
revise_turn / withdraw -> explicit source lifecycle
```

The bridge binds `source` to the registered client ID, validates the receipt
and message digests, and reuses the existing evidence adapter. Exact retries
are idempotent; changed bytes under the same turn identity fail closed. A
client created with `--context-only` receives no trusted bridge.

## Product runtime wiring

`mote start` reads the versioned vault config and owns the enabled autonomy
lanes. `memory`, `episode`, `agora`, `generalWake`, and `delivery` can each be
disabled without making the semantic authorities unreadable. Provider routes
are resolved per lane with a shared fallback; the optional SearXNG endpoint is
passed to the existing WorldSearch adapter. The public file DeliveryPort is
user-owned and idempotent, so an output written before a ledger acknowledgement
is reconciled after restart rather than sent twice.

`mote status` reports enabled/configured/available lane state. `mote doctor`
checks semantic and control SQLite lanes, provider readiness without printing
secrets, registered client capabilities, discovery/delivery configuration, and
backup readiness. Older schema-v1/v2 configs are upgraded to schema v3 on the
next product read; schema v3 adds the optional Work Learning provider/autonomy lane.

The canonical product runtime is single-owner per Vault. `mote start` acquires
an atomic runtime lock before workers start, refuses a second live owner, and
conservatively renames a demonstrably stale lock before takeover. `mote stop`
uses the live lock owner rather than trusting a stale pidfile, and shutdown only
removes pid/lock state owned by the current runtime process.

When the Journal and Continuity lanes are enabled, `mote start` owns their
cadence. Journal targets are derived from the configured civil timezone and
previous completed day; the existing `journal-production.sqlite` control lane
deduplicates a target and preserves a persisted decision across restart.
Journal semantic storage versions provenance independently from body text: if
the source manifest changes but regeneration produces identical prose, the new
provenance still becomes the latest authoritative Journal version while exact
same-source replay remains a no-op. Continuity runs stable recent/week/month
targets against the existing `continuity.sqlite` projection authority;
unchanged source fingerprints are exact no-ops, while changed sources create a
new revision or refuse stale generation.

Episode production uses deterministic normalized turn membership, a bounded
generic topic-shift boundary signal, hard-gap fallback, and a max-turn safety
cap. Owner-controlled split/merge overrides live in the Episode production
control lane and can be recorded with `mote:episode override`; they never
become a second Episode authority. The hard max-turn cap remains a safety
boundary: an owner merge that would cross it fails closed with an explicit
override/cap conflict instead of being silently ignored or silently exceeding
the cap.
