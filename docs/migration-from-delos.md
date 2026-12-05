# Migration from Delos

## Scope

Migration adapters understand frozen Delos storage formats. Mote core domain modules do not.

The source estate is always treated as evidence. Import never upgrades authority, rewrites uncertain history into certainty, or makes a source store writable.

## Preferred migration order

For an empty target vault:

1. import Memory;
2. import Current State;
3. import Interests / Reading archive;
4. import validated Episode published projections;
5. export validated Activity / Journal continuity from the source system using the prior Episode/Agora migration receipts;
6. import that source-neutral Continuity bundle into Mote;
7. run Mote tests or integrity checks appropriate to the environment;
8. create a whole-vault backup receipt.

The six core semantic authorities and the trusted Interaction evidence root remain separate after migration. Work Learning is a separate Mote-local authority and starts empty unless the user builds work assets after migration. Semantic vectors are rebuilt projections, not migrated authority.

## Memory

### Preferred path: unified SQLite ledger

Use the full-fidelity database path when the Delos `memory_events` database is available.

```bash
npm run mote:migrate-memory-db -- --help
```

The importer:

- opens the source database read-only;
- verifies SQLite integrity and required schema;
- reads `memory_events ORDER BY seq`;
- preserves the original cross-stream global order;
- preserves original event identities where safe;
- maps content and governance without importing private product names into core semantics;
- preserves governance-level scope history;
- preserves owner-authored source-bound entity identity;
- quarantines unsafe governance rather than granting stronger authority;
- emits a receipt marked `ordering: global_seq`.

A second exact import is idempotent.

### Compatibility path: stream-separated JSON

```bash
npm run mote:migrate-memory -- --help
```

This path exists for exports that contain Memory and governance as separate arrays. Its receipt is explicitly marked `ordering: stream_separated`.

It cannot prove the original cross-stream historical prefix order and must not be described as equivalent to unified-ledger migration.

## Current State

```bash
npm run mote:migrate-current -- --help
```

The preferred path reads the Delos SQLite store read-only.

When immutable operation receipts exist, migration is **receipt-first**:

- receipts are replayed in SQLite insertion order;
- request identity in the receipt must match the receipt table;
- every receipt `before` snapshot must equal the reconstructed Mote state before applying the operation;
- same-record revisions are replayed explicitly;
- future transitions preserve validity-boundary semantics;
- `replace_pending` preserves its intermediate predecessor revision through `schedulePrior`;
- lifecycle changes are explicit;
- every receipt `after` snapshot must equal reconstructed Mote state;
- the final reconstructed state must equal the Delos final table.

The migration receipt is marked `historyMode: receipt_replay`.

If no immutable receipts exist, Mote can import the final rows as seeds. That fallback is marked `historyMode: final_snapshot` and does not claim full historical reconstruction.

Source message/turn handles, revision numbers, validity intervals, replacement relations, stored lifecycle, and temporal metadata are preserved.

## Interests and Reading archive

```bash
npm run mote:migrate-agora -- --help
```

The importer reads authoritative legacy `commits/*.json` files in the same lexicographic filename order used by Delos archive replay. Derived indexes are ignored.

The importer:

- verifies commit payload hashes;
- reconstructs Interest create/status transitions;
- preserves owner-defined vs agent-origin distinctions;
- admits a reading-tangent Interest only when its source Reading Note has itself been evidence-qualified and imported; dangling tangent provenance is quarantined;
- keeps abandoned terminal;
- validates Reading Note evidence against retained world items and presented windows;
- keeps source/version/window provenance;
- uses deterministic imported event identities;
- supports exact replay.

The legacy archive directory is not created, repaired, or mutated by Mote.

## Episodes / Timeline

```bash
npm run mote:migrate-episodes -- --help
```

The Episode importer opens the frozen Delos `episodes.db` projection read-only and accepts only validated **published** Episode state.

It verifies:

- SQLite integrity and exact supported projection schema;
- Episode/message membership order, count, first/last message identity and conversation identity;
- `pl-v1` published payload shape;
- source SHA-256, realm/AU/domain agreement;
- model vs owner-override provenance;
- claim evidence membership;
- Shanghai provenance timestamp rules.

Model-published state becomes Mote **projection authority**. A final Delos owner override becomes Mote **owner authority**. Pending rows, malformed membership, unsupported payloads and identity disagreement are quarantined in the receipt rather than guessed.

The importer deliberately does **not** migrate Episode frontier/worker queues as user history. Those are rebuild/control-plane state. The receipt reports legacy history/override counts as source evidence and records `historyMode: published_snapshot`.

Exact replay is idempotent. Changed Episode bytes under the same frozen repository/version and legacy Episode identity conflict rather than silently creating a second Episode.

## Activity / Daily Journal Continuity

Continuity migration is intentionally two-stage because the frozen Delos transcript contains private source-specific event types, while public Mote must remain source-neutral.

### Source-side validated export

The Delos source checkout validates its own canonical transcript JSONL using the original Activity / Daily Diary validators and emits a generic Mote Continuity bundle.

For the frozen Delos migration tool:

```bash
npm run migrate:mote:continuity-export -- --help
```

The exporter:

- uses the strict transcript reader and rejects damaged completed lines;
- verifies accepted Activity payload hashes with Delos's own validator;
- preserves immutable terminal execution facts separately from reversible owner visibility;
- preserves Card/Memory, Episode, Agora/ReadingNote, transcript and paper references;
- rewrites Episode and Agora IDs using their prior Mote migration receipts;
- preserves structured operation receipts;
- preserves carryover links between Activities;
- preserves Daily Diary source manifest, coverage intervals, source-read completeness, input/manifest fingerprints, prompt hash and model identity;
- reports orphan lifecycle events rather than inventing placeholder Activities.

### Target-side Mote import

```bash
npm run mote:migrate-continuity -- --help
```

Mote accepts only the source-neutral bundle. Before writing Continuity it opens the target Memory / Episode / Interest stores and verifies every cross-layer reference actually exists. Source Activity IDs are deterministically re-bound to Mote Activity IDs, including paper references and carryover links.

Continuity import preserves three separate facts:

1. accepted Activity content;
2. terminal execution lifecycle (`completed | no_action | interrupted | failed`);
3. reversible owner visibility.

Hidden imported Activity stays outside normal Continuity context while remaining auditable. Daily Journal remains evidence-backed Continuity and never becomes Memory authority.

Each append is exact-replay idempotent, so a restart after a partial import can resume without duplicating committed records.

## Authority preservation

Migration must preserve these distinctions:

- owner statement vs agent inference;
- shared vs agent-private visibility;
- candidate vs owner-confirmed/policy-activated Memory;
- Memory vs Current State;
- owner-defined vs agent-chosen Interest;
- Reading Note vs owner-approved Memory;
- Episode projection authority vs owner-corrected Episode authority;
- accepted Activity vs terminal execution fact vs owner visibility;
- Daily Journal vs owner-approved Memory;
- explicit owner safety gates vs ordinary expiry.

Unsupported or ambiguous legacy state should be quarantined or rejected, not guessed.

## Receipts

Every migration path returns a machine-readable receipt containing enough information to identify the source material and the claimed ordering/history mode.

All import commands require the caller to name the frozen source repository and source version. The receipt records:

- `sourceRepository`;
- `sourceVersion`;
- canonical `importedAt`;
- content/database hashes appropriate to the migration path;
- counts and ordering/history mode;
- skipped/quarantined records and reasons where applicable.

The source repository/version are audit identity supplied by the operator; hashes remain the byte-level evidence. A receipt is evidence of what was imported. It is not a second mutable state authority.

## Post-migration checks

After import:

- verify exact replay is a no-op success;
- inspect quarantine/skipped items;
- verify representative historical Memory prefixes;
- verify Current time-boundary behavior;
- verify Interest lifecycle and Reading Note provenance;
- verify representative migrated Episodes preserve source/provenance and owner authority;
- verify hidden/terminal Activity lifecycle and Daily Journal evidence metadata;
- create and verify the eight-file whole-vault backup: six core semantic authorities, trusted Interaction evidence, and the Work Learning authority.

Do not delete or mutate the legacy source estate merely because import succeeded.
