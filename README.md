<p align="center">
  <img src="./web/assets/wordmarks/mote-wordmark-classical.svg" alt="Mote" width="420" />
</p>

<p align="center"><strong>All AIs are my AIs.</strong></p>
<p align="center"><em>Your AI changes. You remain.</em></p>
<p align="center">A local-first, user-owned continuity layer for AI that should not forget you every time the model changes.</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a>
  ·
  <a href="https://gwendolenmave.github.io/mote/">Showcase</a>
  ·
  <a href="./docs/architecture.md">Architecture</a>
  ·
  <a href="./docs/authority-model.md">Authority model</a>
</p>

<p align="center">
  <a href="https://github.com/Gwendolenmave/mote/actions/workflows/mote-ci.yml"><img alt="CI" src="https://github.com/Gwendolenmave/mote/actions/workflows/mote-ci.yml/badge.svg" /></a>
  <img alt="Node.js 22.22.1" src="https://img.shields.io/badge/Node.js-22.22.1-2F2922?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-user--owned-7E8467?style=flat-square" />
  <img alt="License" src="https://img.shields.io/badge/license-PolyForm%20NC%201.0.0-B8744F?style=flat-square" />
</p>

---

Most AI products keep continuity inside the product that created it. Change the model, change the app, or start a fresh client, and the person has to explain themselves again.

**Mote moves that continuity out of the model.**

It keeps memory, current context, projects, interests, episodes, continuity, and learned ways of working in a local user-owned vault. Different AI clients can read the same bounded context without owning the underlying state.

Mote is not another chatbot. It is the layer that lets chatbots change without making *you* start over.

## Meet U

<img align="right" src="./web/assets/mascot/mote-curious.svg" alt="Curious Mote mascot" width="112" />

The flagship showcase tells the product through one small life instead of a feature list. Here is that same day, from migration to bedtime.

At **Day 1 · 22:00**, U moves from Assistant A into Mote with an exported JSON bundle. Confirmed preferences, projects, interests, and weekly/monthly digests can land in the local vault. Assistant A also guessed that U might be preparing for graduate-school exams.

Mote does **not** quietly promote that guess into truth.

> **Confirmed:** U likes Steam indie games, follows AI/open-source news, has scoped OS/C/diet projects, avoids mango and seafood, and prefers an unsweetened iced americano.  
> **Candidate:** “U may be preparing for grad school.”  
> **Authority:** the candidate stays out of ordinary recall until U approves it.

### The same day as the flagship demo

| Time | What happens | What Mote carries forward |
| --- | --- | --- |
| **Day 1 · 22:00** | **Old AI JSON import.** U brings over 3 confirmed facts, 3 projects, 3 interests, and week/month digests. | Confirmed material lands locally; the grad-school guess is held behind the candidate gate. |
| **Day 2 · 08:30** | **Lifecycle self-wake.** A nearby café has a discount on an unsweetened iced americano. | Mote recalls the coffee preference and the mango-allergy guard, so the seasonal mango latte is automatically excluded. |
| **Day 2 · 10:00** | **Project-isolated OS class.** Client B works inside `project:os-lab`. | Only POSIX-thread constraints and yesterday's deadlock episode are loaded; unrelated C homework, Steam notes, and diet context stay out. |
| **Day 2 · 12:15** | **Campus lunch.** U asks what is safe at Canteen #2. | `Memory` supplies the permanent seafood/mango allergy rule while `Current` adds this week's expiring Vitamin-C focus. |
| **Day 2 · 15:30** | **Lifecycle + Agora.** Mote discovers a nearby Local-First AI hackathon. | The match comes from U's AI/open-source interest and SQLite continuity work; the deadline is stored as an evidence-bound Reading Note rather than durable Memory. |
| **Day 2 · 20:30** | **News × recall.** Tonight's brief contains an embedded-SQLite lock-splitting post and a Steam indie demo. | Timeline recall connects the SQLite article to yesterday's `os-lab` mutex/deadlock episode instead of treating the news as an isolated recommendation. |
| **Day 2 · 23:30** | **Daily Journal + vault integrity.** U is done for the day. | The five-lane census becomes tonight's Journal, the unapproved grad-school guess remains isolated, and the local user-owned SQLite authorities are verified alongside a sibling backup. |

<img align="right" src="./web/assets/mascot/mote-idea.svg" alt="Mote with an idea" width="110" />

The point is not that Mote accumulates more trivia about U.

The point is that **experience has somewhere durable, scoped, and user-owned to land** — and the next AI can continue from it without inheriting authority it never earned.

```mermaid
flowchart LR
    I[Import] --> M[Memory / Current / Projects]
    M --> R[Bounded recall]
    R --> L[Lifecycle]
    L --> G[Agora / exploration]
    G --> E[Episodes / evidence]
    E --> J[Journal / continuity]
    J --> M
```

That is the loop behind the showcase:

**bring your past → recall only what belongs here → wake when useful → explore with evidence → connect new experience to old context → turn today into tomorrow's continuity**

---

## What Mote actually owns

Mote deliberately does **not** put everything in one giant “memory” table.

Different kinds of truth have different authority and lifecycle rules.

| Layer | Durable authority | What it means |
| --- | --- | --- |
| Memory | `memory.sqlite` | Durable facts/preferences with provenance, lifecycle, visibility, owner/policy authority and recall governance. |
| Current | `current.sqlite` | Time-bounded “what is true now” state with explicit replacement and scheduling. |
| Projects | `projects.sqlite` | Ongoing things with append-only rename/archive/reopen history. |
| Interests | `interests.sqlite` | What the user cares about, plus evidence-bound reading and exploration history. |
| Episodes | `episodes.sqlite` | Bounded slices of experience, with model projection kept distinct from owner correction. |
| Continuity | `continuity.sqlite` | Activity, Daily Journal, and recent/week/month continuity projections. |
| Evidence | `evidence.sqlite` | Trusted completed turns and Context Receipts — source evidence, not semantic truth. |
| Work Learning | `learning.sqlite` | Briefs, approved Skills, Taste, Agency, evals, and replay-safe Reflection receipts. |

Control-plane databases for schedulers, delivery, Memory maintenance, Episode production, and Journal production remain separate from these user-owned semantic/evidence authorities.

### AI proposes. Authority decides.

A model response does not become durable truth merely because the model sounded confident.

- automatic Memory remains a **candidate** unless durable owner policy authorizes activation;
- model Episode summaries remain **projection authority** and cannot overwrite owner correction;
- Reflection can propose Skill, Taste, or Memory changes, but cannot approve itself;
- exact source evidence is requalified before semantic publication;
- crash/retry paths are designed around durable receipts rather than “hope the model says the same thing twice.”

That distinction is the heart of Mote.

---

## The same person, across different AIs

```mermaid
flowchart TB
    U[User] --> V[(Local Mote vault)]

    V --> MEM[Memory]
    V --> CUR[Current]
    V --> PROJ[Projects]
    V --> INT[Interests]
    V --> EP[Episodes]
    V --> CON[Continuity]
    V --> EV[Trusted Evidence]
    V --> LEARN[Work Learning]

    MEM --> R[Bounded recall / Context Receipt]
    CUR --> R
    PROJ --> R
    INT --> R
    EP --> R
    CON --> R

    R --> A[AI client A]
    R --> B[AI client B]
    R --> C[AI client C]

    A -. replaceable .-> B
    B -. replaceable .-> C
```

The clients are replaceable. The vault is not.

Mote exposes bounded context through CLI/MCP and keeps trusted write paths separate from ordinary model tools. The included owner console binds to loopback only and reads the same local authorities.

---

## What it can do

<img align="right" src="./web/assets/mascot/mote-thinking.svg" alt="Thinking Mote mascot" width="106" />

### Continuity across models

Two independent clients can consume byte-equivalent user-owned context from the same vault. Temporary persona modes change prompt composition, not the underlying memories or projects.

### Memory with provenance, not vibes

Memory has explicit evidence, grounding, scope, visibility, lifecycle, owner confirmation, policy activation, duplicate handling, curation receipts, and optional calibrated hybrid semantic recall.

### Projects that survive the chat window

Projects are durable entities, not conversation titles. A project can be renamed, archived, reopened, scoped into recall, and carried into a different AI client without starting from page one.

### Interest exploration / Agora

Mote can maintain user interests, read bounded public evidence, remember what it already explored, and wake later to look for something relevant. Optional SearXNG support provides provider-neutral web discovery.

### Lifecycle without a user turn

The Runtime Host can schedule Memory maintenance, Episode production, Interest exploration, General Wake, durable Delivery, Daily Journal, long Continuity, and optional Work Learning. Each lane has its own recovery semantics; there is no magic universal “agent loop” database.

### Daily Journal and long continuity

A day can be reconstructed from qualified Activity, Episodes, Interactions, Interests, and other configured lanes. Journal and week/month continuity remain derived views with source manifests — they do not silently promote themselves into Memory.

### Work Learning

Mote can also remember *how you like work done*:

- **Briefs** preserve task goals, finish lines, failed attempts, results, and decisions.
- **Skills** are reusable procedures that stay inactive until explicit owner approval.
- **Taste** stores concrete examples and owner-approved “always / never / the bar” rules.
- **Agency** records what an agent may decide alone and what must come back for approval.
- **Evals** measure repeatability, quality, latency, cost, and independent-judge evidence.
- **Reflection** proposes updates from trusted evidence, then waits for the proper authority path.

---

## Try it

### Requirements

- Node.js **22.22.1** (see `.nvmrc`)
- npm
- SQLite support provided by Node's built-in `node:sqlite`

### 1. Install and verify

```bash
git clone https://github.com/Gwendolenmave/mote.git
cd mote
npm ci
npm test
```

### 2. Create a local vault

```bash
npm run mote -- init --vault ./.mote
npm run mote -- doctor --vault ./.mote
```

### 3. Open the owner console

```bash
npm run mote:web -- --vault ./.mote
```

Mote prints a loopback URL such as `http://127.0.0.1:3210/`. The console can inspect Memory, Current, Projects, Interests, Timeline, Continuity, Learning state, and backups without creating a second authority layer.

The same `web/` directory also works as the static flagship showcase. When no live local API is present it falls back to the approved demo story instead of pretending to be connected.

### 4. Connect an AI client

The provider-neutral MCP surface can expose bounded context from the same vault:

```bash
npm run mote:mcp -- --project personal-ai
```

Or ask the product CLI to generate a client configuration / trusted-turn bridge:

```bash
npm run mote -- client add my-agent --vault ./.mote
```

Use `--context-only` when a client should receive context but no trusted completion bridge.

### 5. Turn on autonomous lanes when you are ready

`mote init` creates a versioned `mote.config.json`. Provider routes and autonomy switches are lane-specific. After configuration:

```bash
npm run mote -- start --vault ./.mote
npm run mote -- status --vault ./.mote
```

The runtime enforces a single live owner per vault and recovers stale locks conservatively.

---

## Portability and recovery

A continuity layer is only useful if it survives failure.

Mote's coordinated vault backup includes the core semantic authorities, trusted Interaction evidence, and Work Learning authority. The backup is rejected if a participating authority changes during the snapshot window; restore verifies bytes, SQLite integrity, schema, and authority digests before publication.

```bash
npm run mote -- backup --to ../mote-backup --vault ./.mote
npm run mote -- restore --from ../mote-backup --to ../restored-mote
```

For clients that cannot connect directly, Work Learning can also export a hashed portable brain containing bounded context and approved work assets. That bundle is a derived portability view, not a new authority.

Mote also ships read-only migration paths for earlier Delos Memory, Current, Interests/Agora, Episodes, and Continuity stores. Migration preserves provenance and quarantines uncertainty instead of upgrading it into truth.

---

## Design philosophy

<p align="center">
  <img src="./web/assets/mascot/mote-sleepy.svg" alt="Sleepy Mote mascot" width="96" />
  &nbsp;&nbsp;&nbsp;
  <img src="./web/assets/mascot/mote-bloom.svg" alt="Blooming Mote mascot" width="96" />
</p>

Mote is intentionally boring about the dangerous parts:

- **local-first** rather than hosted-by-default;
- **user-owned durable state** rather than provider thread history;
- **evidence and inference kept distinct**;
- **owner authority kept distinct from model suggestion**;
- **bounded context** rather than dumping a life into every prompt;
- **restart and ACK-loss recovery** treated as product behavior;
- **provider-neutral boundaries** wherever the underlying capability allows it.

And it is intentionally a little less boring on the surface: warm paper, clay, laurel, a small dust-mote mascot, and just enough Greek material memory to make the system feel like a place rather than a dashboard.

---

## Repository map

| Path | Start here for… |
| --- | --- |
| `core/domain/` | durable schemas and authority vocabulary |
| `core/services/` | recall, Memory maintenance, Episodes, Journal, Continuity, Work Learning |
| `adapters/` | SQLite stores, provider adapters, runtime, migrations |
| `personas/arti/` | replaceable example persona + manual modes |
| `web/` | flagship showcase and local owner console frontend |
| `docs/architecture.md` | system boundaries |
| `docs/authority-model.md` | who is allowed to make what durable |
| `docs/lifecycle.md` | autonomous lanes and recovery |
| `docs/learning-loop.md` | Brief / Skill / Taste / Agency / eval design |
| `docs/recovery.md` | crash, retry, backup and restore invariants |
| `docs/migration-from-delos.md` | read-only legacy migration |
| `docs/release.md` | clean public-snapshot release gate |

For a hostile review checklist rather than a tour, read [`docs/review-guide.md`](./docs/review-guide.md).

---

## Scope

Mote v0.1 is a local product, not a hosted sync service.

Not shipped as universal magic:

- hosted/cross-device synchronization;
- verifier-bound automatic entity-identity proposals;
- one universal semantic threshold preset for every embedding model.

Those boundaries are explicit rather than quietly simulated.

---

## License

Mote is **source-available** under [PolyForm Noncommercial 1.0.0](./LICENSE.md). It is not presented as OSI open source.

Visual assets in `web/assets/` are documented in [asset provenance](./web/assets/PROVENANCE.md).

---

## Credits

<p align="center">
  <img src="./web/assets/mascot/mote-happy.svg" alt="Happy Mote mascot" width="92" />
</p>

<p align="center"><strong>Created by Gwendolen with AmeliaGPT and AmeliaGemini</strong></p>
