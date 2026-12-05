# Authority model

## Rule zero

Durable state is accepted because of explicit authority and evidence, never because a model said something confidently.

The system keeps four questions separate:

1. **What happened?** — append-only event history.
2. **Who may authorize this change?** — actor and policy rules.
3. **What evidence supports it?** — provenance and source references.
4. **May it be retrieved now?** — lifecycle, visibility, seal, expiry, scope, and retrieval policy.

Collapsing these axes into one mutable status field is a design error.

## Memory authority

### Content authority

Memory content is an append-only event stream. A revision does not erase the old content. Supersession and deactivation are also events.

Evidence types distinguish owner statements, owner confirmations, agent inference/dialogue, and imported records. Grounding and visibility remain orthogonal.

### Governance authority

Governance is a separate append-only stream.

Owner-only actions include confirmation, seal/unseal, retrieval overrides, and prior approval. Owner policy may authorize a system activation path without pretending that the owner individually confirmed that memory.

Agent proposals are candidates. Candidate memories are excluded from ordinary recall until valid authority exists.

### Scope admission

Memory scope is an admission boundary, not display metadata.

- global Memory may enter recall in every context;
- project Memory enters recall only when the caller explicitly supplies the matching active project scope;
- domain Memory enters recall only when the caller explicitly supplies the matching active domain scope;
- session-scoped durable Memory is excluded from ordinary recall.

The effective scope includes owner governance overrides. A memory reclassified from global to project/domain/session immediately follows the new scope for retrieval eligibility without rewriting its content history.

Scope filtering happens before relevance selection, so lexical, semantic, vector, or future selectors cannot observe out-of-scope candidates.

### Entity identity

Entity aliases are source-event bound. An owner-authored identity names two or more aliases and records the exact content event that supports that identity. A later content revision invalidates the old alias bridge automatically.

Alias association is scope-bounded and ambiguity-safe. A query alias expands only when its ownership is unambiguous in the same semantic scope.

Automatic alias proposals are not enabled until a verifier-bound evidence witness exists.

### Exact duplicate authority

Exact duplicate classification lives at the final SQLite write boundary, after acquiring the write lock and rereading event truth.

An existing current authorized exact match can resolve the operation without a new write. Candidate, sealed, or retrieval-disabled exact matches fail closed to review. Expired ordinary authority does not block a fresh memory; explicit owner safety gates remain vetoes.

## Current State authority

Current State is not Memory.

It owns temporary and time-bounded truth using a separate ledger. A record has identity, revision, validity interval, source, temporal metadata, replacement relation, and lifecycle.

The replacement relation and lifecycle are separate. A future successor can name its predecessor while both remain semantically valid in their own time windows.

Guarded schedule operations check the expected predecessor revision inside the write transaction. A stale client cannot silently win.

## Interest authority

Interest origin is durable.

- `owner_defined` means the owner created the Interest.
- `agent_chosen` means an agent created it from an allowed origin such as a Reading Note.
- imported origins remain visibly imported.

An agent-chosen Interest never masquerades as an owner preference.

Interest lifecycle is explicit. Abandoned is terminal in the inherited migration contract; later legacy snapshots cannot revive it.

## Reading authority

A Reading Note is not accepted merely because a model emits a plausible citation.

The durable run records selected source identity, selected candidate version, fetched source version, and delivered windows. Note admission verifies that the referenced evidence was actually presented in that run.

External article text is data, not instruction authority.

## Owner surface vs model surface

The local owner CLI may confirm, revise, retire, seal, unseal, label entity aliases, and manage Interests.

Model-callable mutation is narrower. Proposal tools can be disabled entirely. When enabled, Memory proposals remain candidates and agent-created Interests retain agent origin.

No model tool can manufacture owner confirmation.

## Import authority

Import does not upgrade authority.

Legacy owner facts remain owner facts. Agent/private state does not become shared owner state. Unsafe legacy governance is quarantined rather than rewritten into stronger authority.

Migration receipts state their ordering and history guarantees explicitly. A final-snapshot fallback never claims the same historical fidelity as receipt or unified-ledger replay.


## Work Learning authority

Work Learning is a separate durable authority, not an extension of Memory
authority.

- Skill proposals are candidates. Owner approval atomically creates an
  immutable Skill revision, approval receipt and active-revision pointer.
- Taste proposals remain candidates until owner approval atomically records the
  Taste entry and receipt.
- Agency is owner-authored and append-only by revision. A stale concurrent
  revision fails closed.
- Brief history is revisioned; the current Brief pointer advances under the
  same SQLite transaction as its new revision.
- Eval cases/results are work-quality evidence, not Memory.
- Nightly Reflection may create only candidate Skill/Taste/Memory suggestions.

The authority is stored in `learning.sqlite`. A model response alone never
becomes approved Skill, Taste, Agency or Memory state.
