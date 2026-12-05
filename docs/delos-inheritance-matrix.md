# Historical Delos inheritance audit (frozen reference)

This file is a frozen historical parity audit from the Delos-to-Mote generalization work. It records what was inherited, partial, or missing at the captured baselines; it is not a current implementation checklist or release gate.

## Frozen baselines

- Delos source: `private Delos source@b4d80c1325276580a703a3b1e5b7170b24a8308b`
- Mote source: `mote@423ef1b4d80e4991ce5854e8eb94eb2c868352a1`

Historical tickets and prior extraction branches are supporting evidence only. The source and tests at those SHAs are authoritative for this matrix.

Status vocabulary:

- **inherited**: Mote already preserves the generic Delos behavior.
- **partial**: the core idea exists, but one or more Delos invariants are absent.
- **missing**: no equivalent behavior is present yet.
- **N/A by architecture**: Delos needs the mechanism because of a disposable projection or product-specific surface that Mote does not have; Mote must preserve the underlying invariant without copying the mechanism literally.

## Historical Issue #3 live-source drift annex

This annex records the source observation that was used during Issue #3 against Delos
`frozen private Delos baseline@dc2a1696deb40e64d4998d0a81ab5822998fa8ad`. The frozen
baseline above remains the parity comparison point; this table records drift
that Issue #3 classified during the now-completed parity closure.

| Lane | Current Delos entrypoint / caller | Semantic authority | Control-plane / recovery owner | Live tests | Mote current surface | Status / next action |
| --- | --- | --- | --- | --- | --- | --- |
| Memory D0 ingress | `adapters/telegram/d0-ingress-authority.ts`, `d0-ingress-reconciler.ts`, `adapters/telegram/decision-worker.ts` | Mnemosyne / Memory event + governance authority | D0 ingress authority, decision backlog and worker receipts | `tests/d0-ingress-authority.test.ts`, `d0-ingress-reconciliation.test.ts`, `d0-continuous-completion.test.ts` | Trusted Interaction Evidence, provider-free `MoteMemoryMaintenance` ingress/reconciler, lane-specific `memory-maintenance.sqlite`, guarded Memory write | **S4 active**; raw source stays in Evidence, candidate/policy activation stays in existing Memory governance; curation/maintenance beyond ingress remains later work |
| Agent Activity | `core/services/activity-commit.ts`, `core/services/activity-context.ts`, Telegram/Heartbeat callers | Delos Activity ledger | Activity commit/recovery and source qualification | `tests/activity-commit-recovery.test.ts`, `activity-open-carryover.test.ts`, `activity-context-reuse.test.ts` | `agent-activity.ts`, `SqliteMoteContinuityStore`, automatic MCP receipt in `mcp-server.ts` | **active for S1/S2**; generic MCP restart identity and trusted turn evidence are implemented; automatic D0/Activity producer parity remains later work |
| Episode production | `core/services/episode-pass1*.ts`, `core/services/episode-generation-batch.ts`, `adapters/runtime/telegram/episode-summary-worker.ts` | Published Episode authority / owner override | Pass1 boundary/frontier, summary worker and terminal recovery | `tests/episode-pass1-engine.test.ts`, `episode-production-retry.test.ts`, `episode-historical-qualification.test.ts`, `episode-projection-lifecycle-adversarial.test.ts` | trusted `evidence.sqlite` qualifier, provider-neutral bounded frontier, `episode-production.sqlite` jobs, `SqliteMoteEpisodeStore`, `mote:episode` lane | **S5 active**; exact closed spans, restart reconciliation and summary publication use the S3 seam; deeper boundary/curation semantics remain later work |
| Daily Journal | `core/services/daily-diary-policy.ts`, `daily-diary-context.ts`, `adapters/activity/diary-read-host.ts` | Existing Daily Diary authority | Heartbeat admission, Diary read host and accepted-entry ledger | `tests/daily-diary-runtime.test.ts`, `daily-diary-reader.test.ts`, `daily-diary-tool.test.ts` | Journal domain/store and validated migration | **partial**; authority/import parity exists, automatic evidence-complete producer is S11 |
| Agora wake/reading | `core/services/agora-autonomous-wake.ts`, Telegram reading caller and `adapters/telegram/proactive-reading-job.ts` | Agora Interest/Reading authority | Existing recurring wake, durable job/operation state and recovery | `tests/agora-autonomous-wake.test.ts`, `agora-opportunity.test.ts`, `w08-proactive-reading-job.test.ts` | Mote Interest ledger, Reader, SearXNG lane and standalone wall-clock scheduler | **inherited for #3**; reuse it, do not rebuild a universal scheduler |
| Runtime Host | Delos composition/runtime host and lane-specific supervisors | No semantic authority; opens existing Mote stores and delegates lane recovery | Host lifecycle, independent lane status, bounded shutdown | Existing Mote lane recovery tests plus `mote-runtime-host.test.ts` | `MoteRuntimeHost`; Memory/Episode lane ticks; optional existing Agora scheduler reuse | **S7 active**; host orchestration does not replace lane authorities or Agora leases |
| Release / public snapshot qualification | Delos/public handoff boundary and publication hygiene | `scripts/release-mote.mjs`; full-tree allowlist, private metadata scan and sanitized snapshot report | Release qualification is control/reporting only; it does not change repository visibility/history | product lifecycle release audit/snapshot test | **S14 qualification active**; current private repository is correctly refused, sanitized snapshot path is available; publication requires explicit owner decision |
| Contextual Interest genesis | Delos bounded context-born Interest path | `MoteExplorer.genesisWake`; durable genesis receipt in `interests.sqlite`; `agent_chosen` origin | Existing Interest/Agora authority and recurring scheduler remain final | `mote-agora-genesis.test.ts` plus Interest schema/restart tests | **S9 active**; zero-action/cooldown, one distinct agent Interest, no raw transcript rationale |
| General Wake / DeliveryPort | Delos generic Heartbeat + Activity/delivery lifecycle | `MoteGeneralWake`; existing Activity lifecycle; transport-neutral `MoteDeliveryPort` and `delivery.sqlite` control ledger | Activity is semantic continuity; delivery ledger is operational and idempotency-key fenced | `mote-general-wake.test.ts`, `mote-durable-delivery.test.ts` | **S10 active**; no-user-turn NO_ACTION/SEND separation and ACK-loss reconciliation are implemented |
| Evidence-complete Daily Journal | Delos Daily Journal evidence census/read host | `core/services/journal-production.ts`; existing `DailyJournalEntry` + `SqliteMoteContinuityStore`; `journal-production.sqlite` control receipt | Existing Journal authority | `mote-journal-production.test.ts` | **S11 active**; five-lane census, overlap omission, fingerprints and incomplete-source refusal |
| Long-horizon Continuity projection | Delos recent/week/month summary mechanics | `core/services/continuity-projection.ts`; `mote_continuity_projections` revision/CAS table | Existing Continuity authority | `mote-continuity-projection.test.ts` | **S12 active**; source fingerprint, staged generation and changed-source refusal; derived only |

---

## Memory / governed long-term state

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Append-only memory events: create / revise / supersede / deactivate | `core/domain/memory.ts` | `core/domain/memory-ledger.ts`; `tests/memory-ledger.test.ts` | inherited | Keep event order authoritative; do not add mutable lifecycle columns as truth. |
| Grounding and visibility are orthogonal | `core/domain/memory.ts:isUserGrounded,isVisibleTo` | `memory-ledger.ts:isOwnerGroundedMemoryEvidence,isMoteMemoryVisibleToAgent` | inherited | Keep owner grounding independent from shared/private visibility. |
| Governance axes: attributes, confirmation, provenance, seal, expiry, retrieval | `core/domain/mnemosyne.ts` | `core/domain/memory-governance.ts`; `tests/mote-memory-governance.test.ts` | inherited | Preserve owner-only authority on confirmation, seal/unseal and retrieval override. |
| Owner policy, policy activation, curation receipts, priors | `core/domain/mnemosyne.ts` | `core/domain/memory-governance.ts`; `core/services/memory-curation.ts` | **S6 active** | Decision-set/decision/batch receipts, precondition fences, explicit survivor/target direction and owner authority remain in existing Memory event streams; no parallel curation truth store. |
| Entity identity attached to governed cards | `core/domain/mnemosyne.ts:EntityIdentity,entityIdentityDigest`; `adapters/memory/sqlite/mnemosyne-entity-identity.ts` | `core/domain/memory-entity-identity.ts`; owner CLI roundtrip; `tests/delos-memory-entity-identity.test.ts`; `tests/mote-owner-identity.test.ts` | inherited for owner authority | Aliases are source-event bound, revision-invalidated, ambiguity-safe and scope-bounded. Automatic model-authored identity remains closed until a verifier-bound proof surface exists. |
| Atomic content + governance append | `adapters/memory/sqlite/mnemosyne-store.ts:appendJoint` | `adapters/memory/sqlite/mote-memory-store.ts:appendJoint`; `tests/mote-memory-store.test.ts` | inherited | Keep full-stream validation before commit. |
| Duplicate event IDs across streams rejected | Mnemosyne shared event container | `tests/mote-memory-store.test.ts` | inherited | Preserve global event-id uniqueness. |
| Candidate memory stays out of ordinary recall until authority exists | `core/services/anamnesis.ts`; Delos governance approval state | `core/services/memory-view.ts`; `tests/memory-view.test.ts` | inherited | Keep model proposals as candidate even when confidence is high. |
| Seal / expiry / retrieval disable remove memory from recall | `core/services/anamnesis.ts` | `core/services/memory-view.ts`; `tests/memory-view.test.ts` | inherited | Preserve explicit exclusion reasons. |
| Project/domain scope is a hard recall boundary | Delos governed scope / Anamnesis eligibility | `memory-view.ts`; `memory-context-reader.ts`; MCP `activeScopes`; cross-project/domain fixtures | inherited | Global is ambient; project/domain require explicit matching active scope; governance scope overrides apply before selector admission. |
| Same-title conflict fails closed instead of latest-wins | `tests/anamnesis.test.ts` | `tests/memory-view.test.ts` | inherited | Keep equal-trust conflict as review-required. |
| Directive-like persisted text is quarantined before prompt composition | `tests/anamnesis.test.ts` | `memory-view.ts`; `tests/memory-view.test.ts` | inherited | Keep this separate from source trust. |
| Bounded deterministic context packet | `core/services/anamnesis.ts`; `tests/anamnesis.test.ts` | `memory-context-reader.ts`; `MoteMemoryContext.audit`; `tests/memory-context-reader.test.ts` | inherited for standalone context | Final budget, selected/excluded audit, score/reason/scope/source pointer and deterministic ordering are explicit at the context boundary. |
| Two-character Chinese / mixed-language lexical retrieval | `tests/anamnesis.test.ts`; Delos uses `Intl.Segmenter` in Mnemosyne FTS | `memory-context-reader.ts`; full-stack Chinese and mixed-language fixtures in `tests/memory-context-reader.test.ts` | inherited | Governed recall is deterministic for the inherited multilingual lexical cases. |
| Search audit: why / scope / score / source pointer | `tests/anamnesis.test.ts` | `MoteMemoryContext.audit.selected`; `tests/memory-context-reader.test.ts` | inherited | Audit records only memories that survive the final context budget, with score/reason/scope/source pointer. |
| Unified cross-source RecallPlan / exposure budget | Delos recent exposure/context controls and bounded Anamnesis packet | `core/services/recall-plan.ts`; `mote-core.ts`; Timeline/Continuity refs | **S8 active** | One turn-level Memory+Episode budget, exact Episode/temporal options, caller-supplied Activity-ref suppression and explicit-recall override; no new exposure authority. |
| Exact canonical-body duplicate defense at final write authority | `core/services/canonical-body.ts`; `mnemosyne-store.ts:appendPolicyProposalGuarded`; real race evidence in `tests/d0-exact-dedup-atomic-race.test.ts` | `core/services/memory-exact-duplicate.ts`; `SqliteMoteMemoryStore.appendNewMemoryGuarded`; owner and agent-proposal paths use the same guard | inherited | Classification is re-read under `BEGIN IMMEDIATE`; candidate/seal/retrieval gates fail closed. |
| Cross-process / cross-worker duplicate race: exactly one durable create | `tests/d0-exact-dedup-atomic-race.test.ts` | `tests/delos-memory-guarded-race.test.ts` with two independent worker connections | inherited | One writer appends; the other re-reads under the lock and returns the durable winner. |
| Historical full-card state anchor and digest | `core/services/card-state-digest.ts`; `MnemosyneStore.latestCardStateAnchor,historicalCardState`; `tests/d0-frozen-card-state.test.ts` | `core/services/memory-state-digest.ts`; `historicalMemoryState`; `latestMemoryStateAnchor`; `tests/delos-memory-state-anchor.test.ts` | inherited | Full governed state is reconstructed from the global event prefix, never a mutable projection. |
| Projection freshness watermark and crash recovery | `MnemosyneStore.projectionFreshness,recoverProjectionIfNeeded`; semantic shadow projection | Memory authority remains event truth; optional `semantic.sqlite` is bound to Memory source digest + embedding contract and fails stale | inherited invariant with simpler projection | Semantic projection is disposable and never replaces Memory authority; stale/mismatched projection degrades to lexical recall. |
| Projection read/write TOCTOU safety | `ProjectionLockedMnemosyneStore` | hybrid selector checks exact source digest + contract before vector use; candidate admission is re-bounded to current governed candidate IDs | inherited at read boundary | Projection is non-authoritative; a stale source digest cannot silently contribute semantic candidates. |
| Vector/hybrid shadow recall | Delos embedding contract, vector projection, RRF/admission stack | `embedding.ts`; `memory-hybrid.ts`; `memory-admission.ts`; `memory-hybrid-selector.ts`; SQLite vector projection; semantic config/runtime; hybrid tests | inherited generic hybrid path | Deterministic lexical remains fallback; calibrated semantic lane is contract/source-digest bound and fail-degrades. Rerank remains optional future adapter, not an authority requirement. |
| Authority-preserving Delos Memory import | frozen Delos Memory + Mnemosyne event schemas + SQLite authority | `adapters/migration/delos-memory.ts`; `adapters/migration/delos-memory-db.ts`; migration tests; `mote:migrate-memory`; `mote:migrate-memory-db` | inherited for Memory estate | Direct-DB and export paths preserve global order, event identity, timestamps, provenance and scope history; unsafe legacy owner-like governance is quarantined; exact re-import is idempotent; receipt records source repository/version/import time. |
| Backup / integrity / schema-too-new behavior | Mnemosyne SQLite + recovery tests | per-store validated backup; ACK-loss replay; coordinated `mote:vault` receipt/restore tests | inherited for standalone vault | Per-store integrity/schema checks are retained; whole-vault publication requires stable before/after authority digests and verified staged bytes. |

### Memory priority gaps

1. verifier-bound automatic identity proposals (owner-authored identity is inherited now);
2. production calibration workflow for new embedding contracts; hybrid runtime exists, but Mote deliberately has no universal threshold preset;
3. optional rerank adapter only if independent review shows measurable value;
4. independent review of remaining rare legacy import edge cases.

---

## Current / temporal state

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Valid-from / valid-until projection | `core/services/current-situation.ts`; `tests/current-situation.test.ts` | `core/domain/current-state.ts`; `tests/mote-current-state.test.ts` | inherited | Keep active-at-time deterministic. |
| Supersession and explicit deactivation | Delos Current Situation lifecycle | Mote current-state event ledger | inherited | Preserve history instead of overwriting the row. |
| Persistence and reopen | `tests/current-situation.test.ts` | `SqliteMoteCurrentStore`; `tests/mote-current-store.test.ts` | inherited | Keep separate from durable Memory. |
| Temporary state never silently becomes durable memory | Delos separates Current Situation from Mnemosyne | Mote uses separate authorities | inherited | Add a cross-store negative test to keep this boundary explicit. |
| Legacy migration / receipt history / fail-closed drift | `tests/current-situation.test.ts` P4 migration + immutable receipts | `adapters/migration/delos-current-db.ts`; receipt-first replay tests; `mote:migrate-current` | inherited | Reads source DB read-only, replays receipts in SQLite commit order, preserves source handles/revisions/temporal metadata, verifies final-table agreement, and supports explicit final-snapshot fallback when receipts are absent. |
| Receipt-first replay and process-loss recovery | `tests/current-situation.test.ts` P4 crash points | immutable event ID is the operation identity; exact replay returns `already_appended`; `tests/delos-current-recovery.test.ts` | inherited by event-ledger architecture | Mote does not need a separate mutable-row receipt table because the committed event is itself the durable receipt. |
| Two actual SQLite connections racing an expected revision | `tests/current-situation.test.ts` | `SqliteMoteCurrentStore.scheduleTransitionGuarded`; worker race fixture | inherited by guarded operation boundary | One transaction closes the predecessor interval and creates the successor under expected revision; one client wins, the stale client receives a typed precondition conflict, and the predecessor remains semantically active only until the exact boundary. |
| Calendar date / offset / DST edge semantics | `tests/current-situation.test.ts` | `MoteCurrentTemporalMetadata`; calendar-boundary validation; schedule lifecycle + migration fixtures | inherited | Calendar-day metadata, timezone/offset agreement, missing/ambiguous midnight rejection and exact boundary behavior are domain-level contracts and survive Delos migration. |
| Backup/restore preserving receipts and pending cancellation | `tests/current-situation.test.ts` | receipt-first Delos replay + coordinated whole-vault backup/restore | inherited for Mote event authority | Current history is immutable event truth; whole-vault receipt verifies exact Current authority digest and staged SQLite integrity before publication/restore. |
| COMMIT succeeded but acknowledgement failed | `tests/current-situation.test.ts` | fault-injected `after_commit` + exact event replay in `tests/delos-current-recovery.test.ts` | inherited | Restart retry resolves to `already_appended`; payload mismatch on the same event ID fails closed. |

---

## Projects / scoped product identity

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Human-manageable project lifecycle | Delos project/scope concepts are distributed across product surfaces | `core/domain/project.ts`; `SqliteMoteProjectStore`; `npm run projects` | inherited/generalized product layer | Registry create/rename/archive/reopen is append-only. It names scopes; it does not become a second authorization authority. |
| Client default project | Delos transport/runtime carries active context implicitly | `client-config --project`; MCP default active scope merge | inherited/generalized | A client can default to one project while explicit scopes still pass the same admission boundary. |
| Project durability / backup | Delos scope state lives with wider product state | `projects.sqlite`; whole-vault v5 receipt | inherited | Project metadata moves with the semantic-authority + trusted-evidence snapshot and participates in consistency. |

---

## Timeline / Episodes

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Chronological experience distinct from Memory | Delos Episode pipeline / published Episode projection | `core/domain/episode.ts`; `SqliteMoteEpisodeStore`; `episode-context.ts` | inherited/generalized | Episode remains a separate experience authority and never silently promotes claims into Memory. |
| Source/provenance-bound identity | Delos conversation spans, source hash, model/version provenance; current source qualification in `core/services/episode-historical-qualification.ts` and Episode workers | deterministic `deriveMoteEpisodeId`; conversation/import/manual sources; trusted Interaction-derived source SHA-256/revision/qualification digest; projection/owner/import provenance | inherited/generalized | Conversation-span projection now requires trusted active Interaction membership/order/scope qualification and a pre-append freshness check; automatic Episode production remains S5. |
| Owner correction outranks model projection | Delos owner summary override authority | `episode_owner_corrected`; owner override protection tests | inherited | Once owner authority exists, later agent projection cannot overwrite it. |
| Scoped Episode recall | Delos domain/scope-aware experience retrieval | `createMoteEpisodeContextReader`; project/domain negative fixtures | inherited | Out-of-scope Episodes never enter Timeline context. |
| Evidence-bound model Episode projection | Delos production Episode summarization over qualified transcript evidence | opt-in `mote_record_episode`; `episode-projection.ts`; `SqliteMoteEvidenceStore`; adversarial projection tests | inherited/generalized seam | Trusted source qualification rejects fake/missing/reordered/cross-project spans and withdrawal/change between qualification and append; automatic production remains S5. |
| Frozen Delos Episode migration | Delos `episodes.db` schema v2: published projection + membership + history/override evidence | `adapters/migration/delos-episode-db.ts`; `mote:migrate-episodes`; migration fixtures | inherited for published authority | Reads source DB read-only; validates membership, `pl-v1`, source hash, realm/AU/domain, claim evidence and source basis. Model final state becomes projection authority; owner override becomes owner authority. Frontier/worker queues remain intentionally non-authoritative and are not migrated. |

---

## Continuity / Activity / Daily Journal

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Durable per-turn agent activity | Delos Agent Activity continuity layer | `agent-activity.ts`; `SqliteMoteContinuityStore`; automatic `mote_context` Activity receipt | partial → S1 repair | Successful context calls persist exact scoped context references without becoming Memory; generic MCP now needs a session-unique external turn key so restart cannot collide with the prior payload. |
| Evidence-backed Daily Journal | Delos Daily Journal | `daily-journal.ts`; `continuity-main.ts`; Journal evidence/scope/migration tests | partial | Authority/format/import and evidence checks exist; automatic evidence-complete closeout producer remains S11. |
| Scoped cross-client continuation | Delos continuation and context refs | `continuity-context.ts`; project scope negative tests | inherited | Global + matching project/domain continuity may enter context; other scopes do not. |
| Continuity durability / backup | Delos durable activity/journal state | `continuity.sqlite`; whole-vault v4 receipt | inherited | Continuity participates in coordinated backup/restore. |
| Frozen Delos Activity / Journal migration | canonical transcript JSONL + Delos Activity/Diary validators | source-side validated Continuity exporter + public `continuity-bundle.ts` / `mote:migrate-continuity` | inherited via two-stage adapter | Source-side validation preserves accepted payload hashes, terminal facts, owner visibility, structured operation receipts, paper/carryover refs and Diary evidence. Target import rewrites Activity IDs and fails closed on missing Memory/Episode/Interest/ReadingNote references. |

---

## Interests / Agora

| Capability | Delos evidence | Mote evidence | Status | Gap / next action |
| --- | --- | --- | --- | --- |
| Interest lifecycle active / paused / abandoned | Agora standalone domain + archive replay | `core/domain/interest.ts`; `interest-ledger.ts` | inherited | Keep abandoned terminal. |
| Owner-defined vs agent-chosen provenance | Agora domain / seeds / external origins | Mote explicit origin union incl. agent + source note | inherited | Never present agent-chosen as owner preference. |
| Reading Note evidence binding | Agora Reader/archive contracts | `validateMoteReadingNote`; `MoteExplorer.note` | inherited | Expand to multi-window reading parity. |
| Durable Interest state across restart | Delos `FileArchive.replay` | `SqliteMoteInterestStore` | inherited | Keep event ledger as authority. |
| READ / DEFER / NO_ACTION | `core/services/agora-opportunity.ts` | `interest-discovery-policy.ts`; `MoteExplorer.wake` | inherited | Keep honest NO_ACTION terminal. |
| Minimum interval + recurring budget survives restart | `evaluateAgoraOpportunityBudget`; `tests/agora-opportunity.test.ts` | rolling durable-start policy + `tests/delos-agora-budget-restart.test.ts` | inherited | Every opportunity start counts, including NO_ACTION/failure; cap is rolling 24h and restart-safe. |
| Multiple-interest fairness / latest-interest snapshot rules | `listCurrentInterestSnapshots,listActiveInterests` | least-recently-attempted selection + restart fixture in `tests/delos-agora-budget-restart.test.ts` | inherited for standalone scheduler | Unattempted interests go first deterministically; after all have attempts, the oldest attempt is selected. |
| Bounded prior notes | `priorNotesForInterest` | `priorMoteNotesForInterest`; `MoteExplorer.wake`; `tests/delos-agora-prior-notes.test.ts` | inherited | Wake planning receives only the selected Interest's last three referenced notes in stable reference order. |
| Prefer unread windows; reread only when exhausted; bounded multi-window read | `pickReadingWindows`; `tests/agora-opportunity.test.ts` | `core/services/interest-reading.ts`; stable body windows; multi-window delivery/note tests | inherited | Reader prefers note-derived unread windows, caps one context at 48k, and only rereads once exhausted. |
| File-archive operation-id idempotency and payload-hash conflict | `adapters/agora/standalone/src/archive.ts:FileArchive.commit` | durable discovery `runId` identity + idempotent reserve/transition retry; `tests/delos-agora-idempotency.test.ts` | inherited for discovery operations | Exact retry is a no-op success; same operation ID with changed identity/payload fails closed. |
| Staging residue / derived-index doctor | `FileArchive.doctor` | `SqliteMoteInterestStore.doctor`; `tests/delos-agora-doctor.test.ts` | inherited by SQLite/event-ledger architecture | Reports SQLite/event-stream corruption separately from resumable `reserved/candidates/reading` runs and validates persisted run receipts. |
| Cache-hit commit and restart recovery by durable URL | `tests/agora-opportunity.test.ts` | selected source is persisted before fetch; `tests/delos-agora-recovery.test.ts` | inherited | A stranded `reading` phase re-fetches the same durable selected URL after restart; delivered receipt is replay-idempotent. |
| Source grant binds exact source/version | `assertSourceGrant` | durable reading item + `selectedSourceVersionId` + fetched `sourceVersionId`; post-fetch source grant check | inherited | Discovery candidate identity and fetched-body evidence version remain distinct receipts. |
| Safe public fetch | Delos shared-search/reader path | `adapters/discovery/safe-http.ts` | inherited/improved | Keep DNS pinning, private-range blocks, redirect revalidation and byte/time limits. |
| Generic WorldSearch discovery lane | Delos `WorldSearchPort` / generic discovery orchestration | `core/ports/world-search.ts`; `SearxngMoteWorldSearch`; `MoteExplorer.searchDiscover`; `tests/mote-world-search.test.ts` | inherited generic mechanism | RSS/Atom stays zero-config; configured search feeds the same durable candidate→reading→note lifecycle rather than creating a second discovery authority. |
| No active interest => zero model/network work | `tests/agora-opportunity.test.ts` | `MoteExplorer.wake` | inherited | Keep explicit zero-work test. |
| Auto wake lifecycle | Delos recurring opportunity / outer runtime tick + durable job authority | MCP sampling path plus standalone `MoteWallClockScheduler`; scheduler cursor/wake identity/lease in Interest SQLite; crash/retry/fencing tests | inherited | Attached-client sampling and independent wall-clock hosts drive the same durable Agora run/budget state. Wake takeover resumes the same wake; lease fencing blocks stale publishers; retry backoff survives process takeover. |
| Agent fork from a reading tangent | Delos reading-tangent origin | Mote `fromNoteId` provenance | inherited | Owner must remain able to pause it independently. |
| Authority-preserving Delos Agora archive import | Agora `FileArchive` commit snapshots + payload hashes | `adapters/migration/delos-agora.ts`; archive CLI/process fixtures | inherited | Reconstructs Mote create/note/status events in authoritative commit order; verifies payload hash and retained sourceVersion/windows; reading-tangent origin requires an imported evidence-qualified source note; terminal abandoned state cannot be revived; exact re-import is idempotent; receipt records source repository/version/import time. |

### Agora remaining gap

No lifecycle parity gap remains for wall-clock waking. The standalone scheduler is provider-neutral at its decision port and shares the existing durable Agora authority. Product deployment still has to decide how the long-running process is supervised on each platform.

---

## Cross-domain lifecycle / recovery

| Capability | Delos evidence | Mote status | Next action |
| --- | --- | --- | --- |
| Immutable event history as authority | Memory + Agora archives + Current Situation receipts | inherited | Keep domain-specific event vocabularies. |
| Domain-specific lifecycles, not one flattened enum | Delos separate state machines | inherited | Do not introduce a generic lifecycle enum. |
| Crash before commit => zero durable transition | mature Delos transaction tests | partial | Add crash hooks to Mote stores. |
| Commit durable but reply lost => retry resolves to exactly one transition | Current Situation P4 tests; Agora operation IDs | inherited for Current State + discovery runs | Exact event/run identity replays are idempotent; changed payload/identity conflicts. |
| Close/reopen equivalence | multiple Delos suites | partial/inherited | Extend to all discovery phases and duplicate races. |
| Concurrent writers | Mnemosyne race + Current Situation race | inherited for Memory + Current State | Worker-thread tests use independent SQLite connections and prove exactly one causal winner. |
| Schema migration ledger | Mote durable SQLite authorities | inherited across Memory / Current / Interests / Projects / Episodes / Continuity | Keep tampered/partial schema fail-closed tests consistent as stores evolve. |
| Backup integrity | Mote per-store backups + coordinated vault receipt | inherited | `mote:vault` rejects a snapshot if any authority changes during the multi-file window; staged backup and restore copies must independently pass file hash, SQLite integrity, schema and authority-digest verification before atomic publication. |
| Failure isolation between context lanes | Delos runtime composes independent sources | Memory / Current / Interests snapshot isolation plus independent Timeline and Continuity statuses in `mote-core.ts` | inherited at composition boundary | One failed lane must not erase healthy Memory, Current, Interest, Timeline or Continuity context. |
| Coordinated whole-vault snapshot consistency | mature Delos backup/recovery discipline | `adapters/backup/mote-vault.ts`; `tests/mote-vault-backup.test.ts`; `mote:vault` | inherited/generalized | A snapshot publishes only if all six semantic authority digests plus the trusted Interaction evidence root are unchanged across the window; semantic.sqlite is excluded as rebuildable projection. |

---

## Delos-only surfaces intentionally not inherited

The following are not targets of this epic unless they contain a generic mechanism needed by one of the rows above:

- private persona wording and role names;
- Telegram transport and UX;
- Pocket/voice presentation surfaces;
- provider-specific conversation/session state as durable authority;
- Delos deployment/release wiring;
- stale experiments no longer on the frozen live path.

---

## Phase gates

### P0 — capability map
- [x] Frozen Delos and Mote SHAs recorded.
- [x] Memory live source and regression evidence mapped.
- [x] Current State live regression evidence mapped.
- [x] Agora live source and regression evidence mapped.
- [x] First missing/partial gaps classified.
- [ ] Independent reviewer checks this matrix against both frozen SHAs.

### P1 — Memory parity
- [x] Exact duplicate authority inside SQLite transaction.
- [x] Two-writer race proof.
- [x] Full governed-card state anchor/digest.
- [x] Multilingual lexical parity fixture.
- [x] Selection audit parity fixture.
- [x] Memory close/reopen + unknown-ack retry matrix.
- [x] Owner-authorized entity identity / alias provenance parity.
- [ ] Verifier-bound automatic identity proposal parity.

### P2 — Current State parity
- [x] Event-ID operation identity / retry receipt semantics.
- [x] Commit-ack crash/retry fixture.
- [x] Two-connection supersede race.
- [x] Delos Current State import migration fixture with receipt-first history replay.
- [x] Calendar/DST semantics and migration preservation.

### P3 — Interest / Agora parity
- [x] Durable interrupted-run recovery.
- [x] Multi-window unread-first Reader.
- [x] Operation idempotency receipts.
- [x] Rolling-start budget parity and restart-stable multi-interest fairness.
- [x] Doctor/integrity report with resumable-vs-corrupt classification.
- [x] Delos Agora archive import with payload-hash verification, evidence-bound ReadingNote reconstruction, terminal abandoned state, and exact-replay idempotency.
- [x] Durable wall-clock wake scheduler independent of MCP/client process lifetime, with durable wake identity, lease fencing, retry backoff and crash recovery.

### P4+ — composition, migration, review and cleanup
- [x] Memory Delos import/export + direct-DB migration paths.
- [x] Current State direct-DB receipt-first migration.
- [x] Agora authoritative archive migration.
- [x] Project Registry + default client project binding.
- [x] Calibrated hybrid Memory projection with lexical fail-degrade.
- [x] Generic WorldSearch lane feeding the inherited Agora lifecycle.
- [x] Episode / Timeline authority, scoped recall and opt-in evidence-bound model projection.
- [x] S3 trusted source qualification for Episode projection, including withdrawal/change TOCTOU rejection.
- [x] S4 provider-free automatic Memory ingress/reconciliation with isolated decision lane and guarded final write.
- [x] S5 automatic Episode frontier/summary production with source requalification and crash/retry recovery.
- [x] S6 curation decision-set receipts, replay/conflict and precondition/owner-authority gates.
- [x] S7 Runtime Host lifecycle, independent lane status and bounded reverse-order shutdown.
- [x] S8 unified RecallPlan, cross-source budget and Activity-based exposure suppression.
- [x] S9 contextual Agora genesis with bounded agent-originated Interest creation.
- [x] S10 General Wake Activity/DeliveryPort separation and ACK-loss delivery control.
- [x] S11 automatic evidence-complete Daily Journal producer with overlap and crash/replay guards.
- [x] S12 long-horizon Continuity source-manifest/CAS projection without Memory promotion.
- [x] S13 canonical product lifecycle CLI and default external Vault path.
- [x] S14 release audit/full-tree allowlist and sanitized public snapshot tooling; direct private-repo visibility flip remains explicitly blocked.
- [x] Continuity Activity / Daily Journal authority with automatic MCP Activity receipts.
- [x] Coordinated semantic-authority + trusted-evidence whole-vault backup / verify / restore receipt.
- [x] Context-source failure isolation at composition boundary.
- [x] Architecture / authority / lifecycle / recovery / migration / review documentation package.
- [x] Frozen-Delos Episode migration from validated published projection + owner override authority.
- [x] Frozen-Delos Continuity migration via source-validated generic bundle, preserving terminal/visibility/Diary evidence.
- [x] Independent strong-model parity review was completed during the historical parity-closure work.
- [x] Post-review RC closure was completed; this checklist is archival and is not reused as a live release gate.

Historical issues #1/#3 are closed. Current review and publication gates live in `docs/review-guide.md` and `docs/release.md`.


---

## Archived checkpoint note

During this audit, checkpoint `e82360eb38acaf30d3c52aa77c45083c54bdc6a3` passed `mote-ci` #724 with **160 public files** and **195/195 tests PASS**, plus the standalone context smoke. Later work continued beyond that checkpoint and eventually closed the parity program.

The numbers and “partial / missing” states above describe the frozen comparison moment, not the current Mote release. This matrix is deliberately no longer updated as a product-status document; use the current source, test suite, `docs/review-guide.md`, and `docs/release.md` for present-day status.
