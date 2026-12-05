# Strong review guide

## Review objective

Try to falsify Mote's authority, lifecycle, recovery, migration, and provider-neutrality claims.

This is an audit, not an implementation pass. Do not patch code during the first review.

Record the exact commit SHA before reviewing. Use live source and tests at that SHA as evidence. Treat `docs/delos-inheritance-matrix.md` as a map, not as ground truth.

## Release-candidate review gates

Issue #3 is completed; do not treat its historical construction checklist as
current work authority. Review the exact current head and try to falsify the
shipped invariants instead.

For the core RC, attack trusted-turn evidence, automatic Memory/Episode,
Runtime Host autonomy, Journal/Continuity, bounded exact-history recall,
single-owner runtime locking, coordinated backup/restore and public-snapshot
fail-closed behavior.

If Work Learning is present, additionally attack:

- candidate-vs-approved Skill and Taste separation;
- atomic rollback of Skill/Taste approval;
- stale concurrent Agency/Brief revision rejection;
- replay-safe nightly Reflection without a duplicate provider call;
- inclusion of `learning.sqlite` in coordinated backup/restore;
- restore compatibility with pre-learning v5 backups;
- the rule that Work Learning never becomes a second Memory authority.

The current Delos drift anchors remain historical comparison evidence in
`docs/delos-inheritance-matrix.md`, not an instruction to restart parity
archaeology.

For every finding, separate:

- **Observed fact** — directly supported by current source/test/runtime evidence.
- **Inference** — a conclusion drawn from observed facts.
- **Proposal** — a possible change that has not been implemented.

## Start here

Read these files first:

1. `docs/architecture.md`
2. `docs/authority-model.md`
3. `docs/lifecycle.md`
4. `docs/recovery.md`
5. `docs/migration-from-delos.md`
6. `docs/delos-inheritance-matrix.md`

Then inspect implementation rather than relying on the prose.

High-value source entrypoints:

- `core/domain/memory-ledger.ts`
- `core/domain/memory-governance.ts`
- `core/domain/memory-entity-identity.ts`
- `core/domain/current-state.ts`
- `core/domain/interest.ts`
- `core/domain/interest-ledger.ts`
- `core/domain/project.ts`
- `core/domain/episode.ts`
- `core/domain/agent-activity.ts`
- `core/domain/daily-journal.ts`
- `core/services/memory-hybrid-selector.ts`
- `core/services/memory-admission.ts`
- `core/services/episode-projection.ts`
- `core/services/continuity-context.ts`
- `adapters/memory/sqlite/mote-memory-store.ts`
- `adapters/current/sqlite/mote-current-store.ts`
- `adapters/interests/sqlite/mote-interest-store.ts`
- `adapters/projects/sqlite/mote-project-store.ts`
- `adapters/episodes/sqlite/mote-episode-store.ts`
- `adapters/continuity/sqlite/mote-continuity-store.ts`
- `adapters/memory/semantic/sqlite-memory-vector-projection.ts`
- `adapters/discovery/explorer.ts`
- `adapters/discovery/searxng-search.ts`
- `adapters/scheduler/mote-wall-clock-scheduler.ts`
- `adapters/scheduler/openai-compatible-decision.ts`
- `adapters/runtime/mote/local-runtime.ts`
- `adapters/runtime/mote/mcp-server.ts`
- `adapters/migration/delos-memory.ts`
- `adapters/migration/delos-memory-db.ts`
- `adapters/migration/delos-current-db.ts`
- `adapters/migration/delos-agora.ts`
- `adapters/migration/delos-episode-db.ts`
- `adapters/migration/continuity-bundle.ts`
- `adapters/backup/mote-vault.ts`

## Reproduce the candidate gate

From a clean checkout:

```bash
npm ci
npm test
npm run mote:context -- --query "portable context"
npm test
npm run mote:vault -- --help
npm run projects -- --help
npm run timeline -- --help
npm run continuity -- --help
npm run semantic -- --help
npm run scheduler -- --status
npm run mote:migrate-memory-db -- --help
npm run mote:migrate-current -- --help
npm run mote:migrate-agora -- --help
npm run mote:migrate-episodes -- --help
npm run mote:migrate-continuity -- --help
```

Use the CI run attached to the exact review head as the receipt; do not cite an older green run after the head moves.

## Invariants to attack

### 1. User-owned durable authority

Try to find any path where a provider session, model response, prompt cache, remote client, or agent proposal becomes owner authority without an explicit allowed transition.

### 2. Append-only history

Try to find a durable path that mutates or replaces canonical history in place rather than appending an event.

### 3. Candidate vs authorized Memory

Try to make a candidate proposal enter ordinary recall before owner confirmation or valid owner-policy activation.

### 4. Memory vs Current State separation

Try to make temporary state become durable Memory implicitly, or make Current migration land inside Memory authority.

### 5. Owner vs agent Interest origin

Try to make an agent-created Interest appear owner-defined after pause/resume, import, fork, or restart.

### 6. Evidence-bound Reading Notes

Try to persist a note for a run/source/version/window that the runtime did not actually present.

### 7. Bounded and scoped context

Try to exceed Memory/Interest context budgets, smuggle an unknown selected ID, create a partial callable identifier, or make an audit claim a memory was selected when it was later dropped by the budget.

Also try explicit scope-crossing attacks: a Project A memory must not enter Project B or unscoped recall, a domain memory must require the matching active domain, and a governance scope override must take effect before relevance selection. Out-of-scope records must not even be visible to the selector.

### 8. Provider neutrality

Search core for provider session/thread identity or provider-specific transport semantics acting as canonical durable identity.

### 9. Restart equivalence

Compare state before close and after reopen for Memory governance, Current revision/lifecycle, Interest budgets/runs, and migrations.

### 10. Crash atomicity

Exercise failures around transaction boundaries and verify that durable state is either zero transitions or exactly one transition.

### 11. Retry/idempotency

Retry exact committed operations after acknowledgement loss. Then alter the payload under the same identity and verify fail-closed behavior.

### 12. Public dependency closure

Verify that the public manifest and isolated TypeScript build do not escape into inherited private/product-specific source.

### 13. Derived projection safety

Try to make `semantic.sqlite` become durable Memory authority, use a projection built for an older Memory source digest or embedding contract, or make semantic failure erase otherwise valid lexical recall. Verify out-of-scope candidates are removed before either relevance lane sees them.

Try the Episode projection seam separately: a model projection must cite source-span message IDs, must not cross a bound project scope, and must not overwrite an owner-corrected Episode.

### 14. Timeline and Continuity separation

Try to make Episode claims or Daily Journal text silently become owner-approved Memory. Verify Timeline and Continuity respect the same active project/domain scope boundary and that a failed Timeline/Continuity reader does not erase healthy context lanes.

Verify successful MCP context calls append Activity receipts with exact selected Memory/Episode references, while failed context calls do not fabricate successful continuity.

### 15. Project Registry semantics

Try to make registry rename/archive mutate existing scoped authority, or make an unregistered project magically bypass scope admission. The registry should name/manage projects without becoming a second authorization system.

### 16. Durable wall-clock lifecycle

Run two scheduler hosts against one Interest database. Try to:

- claim the same wake concurrently;
- crash after durable wake claim but before model completion;
- crash after a discovery phase commit;
- let a lease expire, then have a second host take over;
- let the stale first host resume after takeover;
- fail the model/provider, schedule retry, then have another host try to reclaim before `nextWakeAt`.

There must be one durable wake identity, one Agora run identity, no second budget charge for recovery, stale-host publishing must fail through the authority fence, and retry backoff must survive host takeover. The scheduler may own wall-clock/lease state, but it must not become a second Interest/run/budget authority.

### 17. Migration provenance and order

For Memory, verify global `memory_events.seq` preservation in the preferred path.

For Current State, verify receipt replay uses SQLite insertion order, preserves intermediate revisions, and proves every before/after/final snapshot.

For Interests, verify archive replay order and payload/evidence qualification. A reading-tangent Interest must not be admitted unless its referenced Reading Note was itself successfully imported and evidence-qualified.

For Episodes, verify only validated published projection state becomes authority. Malformed membership, payload/source identity disagreement and unsupported schema must fail closed or quarantine the individual Episode. Frontier/worker state must not be imported as user history. Verify final owner override becomes owner authority while model output remains projection authority.

For Continuity, verify the source-specific exporter validates old accepted/terminal/visibility/Diary evidence before emitting a generic bundle. On the Mote side, try dangling Memory/Episode/Interest/ReadingNote/paper/carryover references. Verify accepted Activity, terminal execution and owner visibility remain separate lifecycle facts, hidden Activity stays outside ordinary context, and Journal evidence metadata is preserved without becoming Memory.

For every migration path, verify the machine receipt includes the operator-supplied frozen source repository/version and canonical import timestamp in addition to byte-level source hashes/counts.

### 18. Backup consistency

Attempt a write to any durable authority or the trusted Interaction evidence root — Memory, Current, Interests, Projects, Episodes, Continuity, Learning, Evidence — during a whole-vault backup and verify publication aborts. Tamper with a staged file or receipt and verify restore refuses publication. Confirm the disposable semantic projection is not misrepresented as backup authority.

## Known open gaps

Do not mistake these for hidden completed features:

1. **Verifier-bound automatic entity identity** — owner-authored source-bound aliases are implemented; automatic model-authored aliases remain closed until a verifier witness can bind them to evidence.
2. **Semantic calibration workflow** — hybrid recall, vector projection and admission profiles are implemented, but Mote does not ship a universal threshold preset or a complete owner calibration workflow for arbitrary embedding contracts.
3. **Hosted sync** — cross-device hosted synchronization is not part of the current local product. The loopback owner console is now part of the public surface and must remain a thin presentation layer over the existing authorities.

A review may recommend designs for these gaps, but should not claim they already exist.

## Severity guidance

Use:

- **P0** — durable authority can be corrupted, forged, or silently cross user/scope boundaries.
- **P1** — restart/crash/migration can produce an incorrect durable state or unrecoverable ambiguity.
- **P2** — bounded correctness, observability, or maintainability defect without immediate authority corruption.
- **P3** — local cleanup or documentation issue.

A missing optional enhancement is not a P0/P1 unless it contradicts an explicit current invariant.

## Required finding format

For each finding provide:

1. severity;
2. invariant affected;
3. exact file/function/test evidence;
4. reproduction or counterexample;
5. observed fact;
6. inference;
7. minimal proposed fix;
8. tests required to prove the fix.

Also list invariants you actively tried to falsify but could not.

## Final verdict

End with one of:

- **BLOCKED** — unresolved P0/P1 or the candidate gate cannot be reproduced;
- **REVIEWABLE WITH FIXES** — no P0, but material P1/P2 work remains;
- **READY FOR NEXT FEATURE SLICE** — no unresolved P0/P1 and the authority/lifecycle/migration boundary is coherent.

Do not equate test count with correctness. The verdict must be based on attempted falsification of the invariants above.
