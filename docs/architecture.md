# Mote architecture

## Purpose

Mote is a standalone, provider-neutral continuity layer. It keeps durable user-owned state outside any one model session and exposes a bounded context envelope to independent clients.

The design deliberately inherits the generic state, governance, evidence, recovery, and lifecycle semantics proven in the frozen Delos baseline while leaving transport- and persona-specific product surfaces outside the core.

Frozen parity baselines are recorded in `docs/delos-inheritance-matrix.md`.

## Authority layout

```text
Memory event + governance ───┐
Current State event ledger ──┤
Interest / Reading ledger ───┤
Project registry ────────────┤
Episode / Timeline ledger ───┤
Activity / Journal ledger ───┐
Trusted Interaction evidence ─┼─> bounded Mote context ─> CLI / MCP / clients
Work Learning authority ──────┤
Persona + temporary modes ───┤
Disposable semantic index ───┘
```

The durable authorities are intentionally separate.

- **Memory** stores long-lived statements plus independent governance.
- **Current State** stores time-bounded or presently true state.
- **Interests** store user-defined and agent-chosen investigation threads plus evidence-bound Reading Notes.
- **Projects** provide user-manageable names and lifecycle for project scopes without replacing scope authority.
- **Episodes / Timeline** store chronological experience snapshots with source provenance, claims, revisions and owner corrections.
- **Activity / Journal** store cross-client execution continuity and evidence-backed daily synthesis; neither becomes Memory by implication.
- **Trusted Interaction evidence** stores host-qualified completed turns and turn-bound Context Receipts; it is source evidence, not Memory/Episode authority.
- **Work Learning** stores Brief revisions, owner-approved Skill revisions, Taste entries/proposals, Agency revisions, eval cases/results and replay-safe nightly Reflection receipts in a separate `learning.sqlite` authority. It never substitutes for Memory authority.
- **Persona and temporary modes** affect prompt composition, not durable user-owned state.
- **Semantic vectors** are disposable projections derived from Memory state and never become canonical authority.

No provider session, thread, prompt cache, or client process is durable authority.

## Memory architecture

Memory content and governance are append-only streams in one SQLite authority.

Content events cover creation, revision, supersession, and deactivation. Governance events independently cover attributes, semantic scope, confirmation, provenance, seal state, expiry, retrieval permission, owner policy, curation receipts, priors, and source-bound entity identity.

Current state is always fold-derived from event truth.

Important inherited properties:

- stream position is authoritative ordering;
- content and governance can be committed atomically;
- candidate memories stay outside ordinary recall until owner authority or a valid owner policy activates them;
- exact duplicate classification happens under the final SQLite write lock;
- exact operation replay is idempotent;
- same event identity with altered payload fails closed;
- frozen historical state can be reconstructed at an exact global event prefix;
- semantic scope may evolve through governance without rewriting content history;
- source-bound aliases become inactive when the referenced content revision is no longer current.

Recall is a separate read concern. Deterministic lexical retrieval with multilingual segmentation remains the zero-dependency fallback. A calibrated hybrid selector can combine lexical and semantic lanes through deterministic reciprocal-rank fusion plus admission gates inherited from Delos. Semantic search is bound to an exact embedding contract and Memory source digest; stale/mismatched/unavailable projections degrade to lexical recall without changing Memory authority. Scope/governance admission happens before either lane can observe candidates.

Each turn may carry a provider-neutral `RecallPlan`: query, active scopes, optional exact Episode and temporal range, correction hint, recent Activity exposure refs, Memory/Episode lane budgets and one global envelope budget. The plan is applied after both readers so Memory and Episode cannot independently consume the whole turn budget. Caller-supplied qualified Activity refs suppress repeated exposure; explicit recall disables that suppression. Ordinary user-turn reads remain byte-equivalent across clients unless a host explicitly supplies exposure refs. The plan is read-only metadata and does not create an exposure authority.

## Current State architecture

Current State is a separate append-only event ledger.

Its model separates:

- replacement relation (`supersedes`);
- lifecycle (`active | superseded | inactive`);
- revision number;
- validity interval;
- source handles;
- temporal boundary metadata.

A replacement relation does not itself imply immediate invalidation. Immediate replacement uses an explicit lifecycle event. Future transitions therefore remain correct at the exact boundary without compensating state mutations.

Guarded scheduling checks the predecessor revision and conflicting successors inside the SQLite write transaction. Exact replay is checked before the precondition so a lost acknowledgement can be retried safely.

## Projects architecture

Projects are an append-only local registry with create, rename, archive and reopen lifecycle. A project ID is a product-facing handle for project scope; it is not a second authorization layer. Existing scoped records remain governed by their own scope semantics.

MCP clients may be configured with one default project scope. Explicit request scopes are merged with that default and still pass through the same Memory / Episode / Continuity admission rules.

## Episode / Timeline architecture

Episodes represent chronological experience rather than durable factual Memory. Each Episode has deterministic source identity, a time interval, scope, summary, claims, source hash and provenance. Before a `conversation_span` projection is appended, the trusted Interaction evidence root qualifies the conversation, exact message membership/order, source digest and scope, then requalifies the source at the commit fence. Model-produced Episodes remain projection authority; an owner correction upgrades the record to owner authority and later agent revisions cannot overwrite it. A caller-supplied ID or hash without a trusted qualifier is not publishable evidence.

Automatic Episode production groups active trusted turns by source/conversation/scope, closes bounded segments after a provider-neutral hard gap or turn bound, and records only the resulting frontier/job metadata in `episode-production.sqlite`. A dedicated summary lane reads the exact source span, persists its bounded decision, requalifies the span, and calls the existing projection seam. Frontier state is control plane; it is never Timeline authority. Missed notifications are repaired by reconciliation, and a commit acknowledgement loss resumes from the persisted summary without redialing.

Timeline recall is bounded and scope-aware. It can contribute experience context to a turn without silently promoting Episode claims into Memory.

## Activity / Journal architecture

A successful MCP context call automatically records a scoped Agent Activity receipt containing the exact Memory / Episode references used by that turn. Activity identity is deterministic for a client session/turn/job tuple and exact replay is idempotent.

Daily Journal entries are evidence-backed synthesis over explicit Activity references. Their source manifest, coverage, prompt hash, model identity and body hash remain durable. Journals are continuity context, not Memory authority.

## Automatic Memory maintenance

Trusted completed Interactions enter a dedicated Memory-lane control store by identity, source digest, scope and generation. The control store is not a second Memory authority and does not copy raw conversation text. The fast path is provider-free; runtime startup and bounded reconciliation repair a crash or enqueue exception from the durable Evidence root.

The isolated decision lane rereads the active Interaction, validates exact evidence excerpts and body coverage, persists the bounded decision before the semantic commit, rereads the source after generation, and calls the existing guarded Memory store. A missing owner policy leaves a candidate outside ordinary recall. An applicable owner policy may activate explicit or observed evidence; inferred output remains a candidate. Provider failure is retryable, while withdrawal or source revision fails closed.

## Memory curation

Curation is a receipt-bearing operation over the existing Memory/governance event streams. A decision set binds a canonical digest, decision IDs, source hashes, target digests and current state preconditions. `KEEP`, amendments, scope changes, explicit survivor/target consolidation, revoke and episodic-only actions all append through the same Memory authority; no curation database or shadow projection is introduced. Exact decision and batch replay is idempotent, changed payloads conflict, stale preconditions refuse, and owner-confirmed state cannot be mutated by an agent.

## Runtime host

`MoteRuntimeHost` is lifecycle orchestration, not a new semantic authority. It opens the configured vault, runs startup reconciliation, ticks the existing Memory and Episode lanes, optionally runs the existing Agora wall-clock scheduler, reports each lane independently, and performs bounded reverse-order shutdown. Lane-specific SQLite state, retry, leases and publication fences remain owned by their existing adapters. An unavailable optional provider reports an unconfigured/degraded lane without making healthy user-owned authorities unreadable.

## Interest and Reading architecture

Interests have explicit origin and lifecycle. User-defined interests and agent-chosen interests remain distinguishable in durable state.

Discovery work has its own durable phase machine. Source discovery, selected-source grant, fetched-body version, presented windows, and Reading Notes remain separately identifiable.

A Reading Note is admitted only when its run, source version, and windows are supported by evidence that the runtime actually presented. Notes are not silently promoted to owner-approved Memory.

The Reader prefers unread windows, stays within a character budget, and allows rereading only after the available windows are exhausted. Wake planning receives at most the selected Interest's three most recent referenced Reading Notes.

Automatic waking has two hosts over the **same** durable Interest/Agora lifecycle. MCP sampling can drive work while a capable client is attached. The standalone wall-clock scheduler can run without any MCP client: it persists a scheduler cursor and wake identity in the Interest SQLite authority, leases one wake to one host, renews/fences that lease around model/network work, resumes the same wake after crash, and honors durable retry backoff across host takeover. It does not own a second budget or second run state machine.

When no active Interest exists, the contextual genesis seam makes one bounded decision over identifier-level lived context. It may continue an existing Interest, return zero-action, or create at most one materially distinct `agent_chosen` Interest; the genesis attempt/cooldown receipt lives in the existing Interest SQLite authority. Raw transcript quotations are not persisted as rationale, and owner-defined Interests remain distinct.

General Wake is a separate no-user-turn operation. It accepts bounded context, writes an Agent Activity before any outbound consequence, and represents private work/NO_ACTION without delivery. An optional DeliveryPort is transport-neutral; its operational ledger distinguishes accepted content, bytes attempted, bytes delivered and receipt committed. Unknown delivery outcome is reconciled by idempotency key rather than retried as a new send.

Automatic Daily Journal is a derived Continuity operation over a complete evidence census. The producer reads Interaction, Activity, Interest/Reading, Episode and Current lanes, records coverage/omission and input/manifest fingerprints, removes Interaction evidence already covered by an Episode, persists the bounded decision, and appends through the existing Journal store. An unavailable configured lane is not treated as an empty day.

Long-horizon Continuity projections use the same source-manifest discipline for recent/week/month windows. A changed/new/removed source changes the fingerprint; generation is staged, source is recensed before CAS replacement, and revision/precondition identity is checked by the existing Continuity authority. The projection is derived context, never Memory or Journal authority.

## Runtime composition

`MoteLocalRuntime` opens the local authorities and composes one provider-neutral context snapshot. Context-source failures are isolated: one degraded source must not erase healthy sources.

The local owner surface is intentionally stronger than the model surface. Owner commands can make durable mutations. MCP context is read-oriented; explicitly enabled proposal tools can create candidates or agent-originated Interest branches, but they do not acquire owner authority.

## Migration boundary

Migration adapters may understand legacy Delos formats. Core domain modules do not.

Five migration lanes exist:

- Memory: stream-separated compatibility import and preferred unified SQLite global-sequence import;
- Current State: preferred immutable-receipt replay with explicit final-snapshot fallback when receipts do not exist;
- Interests: authoritative archive commit replay in Delos filename order with payload-hash and evidence verification;
- Episodes: read-only import of validated published Delos Episode projections; worker/frontier state is not user history;
- Continuity: source-specific validation/export into a source-neutral bundle, followed by target-side reference validation and import of accepted Activity, terminal execution, owner visibility and Daily Journal evidence.

Legacy source stores are opened read-only. Source-specific private event vocabularies stay in source-side exporters instead of becoming Mote core dependencies.

## Backup boundary

Per-store backups validate SQLite integrity and schema. Whole-vault backup coordinates the six core semantic SQLite authorities, the separate Work Learning authority, and the trusted Interaction evidence root: Memory, Current State, Interests, Projects, Episodes, Continuity, Learning and Evidence. Publication fails if any participating authority digest changes during the multi-file snapshot window.

The semantic vector database is intentionally excluded because it is a rebuildable projection; after restore it may be rebuilt from Memory under the configured embedding contract.

Restore verifies staged bytes, file hashes, SQLite integrity, schema, and authority digests before publication.

## Architectural non-goals

The standalone core does not inherit transport-specific UI, private persona material, provider thread history, or deployment wiring.

Verifier-bound automatic entity-identity proposals remain intentionally outside the verified parity claim: owner-authored source-bound identity is implemented, but automatic model-authored alias authority stays closed until it has an evidence verifier.

Hybrid recall is implemented as an adapter-level projection and is intentionally outside durable authority. A first-class owner calibration workflow for arbitrary embedding contracts and hosted/cross-device sync remain product work rather than authority prerequisites. The local loopback owner console is a presentation layer over the same authorities; it is not an additional persistence or authorization system.


## Work Learning architecture

Work Learning is an optional product layer over the established continuity
spine. Its durable state lives in `learning.sqlite`, separate from Memory,
Current, Interest, Episode and Continuity authorities.

Owner approval transitions for Skills and Taste are single SQLite
transactions. Agency is append-only by revision, and stale concurrent writers
fail the next-revision check instead of overwriting one another. Briefs keep
immutable revisions plus a guarded current pointer.

The canonical Runtime Host may run evidence-bound Reflection only when
`autonomy.learning` is explicitly enabled. A Reflection decision is persisted
under the target date plus deterministic evidence digest before proposal
publication. Restart therefore resumes the same decision and idempotently
publishes candidates without a second model call. Skill, Taste and Memory
suggestions remain candidates until their existing owner-authority paths accept
them.

`learning.sqlite` participates in coordinated vault backup/restore and its
authority digest is fenced across the backup window.
