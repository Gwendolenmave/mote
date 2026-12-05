# Work Learning Plane

Mote's Work Learning Plane turns lived work into portable, testable,
owner-controlled operating knowledge without replacing the existing Memory,
Current, Project, Episode, Interest or Continuity authorities.

The product model is:

~~~text
trusted Interactions / Activity / Journal
                  |
                  v
           Nightly Reflection
          /        |        \
         /         |         \
 Memory suggestion Skill     Taste
      |            proposal   proposal
      |               |          |
 existing Memory      |      owner approval
 owner-review path     |          |
                      owner        v
                     approval    Taste
                        |
                        v
                      Skill
                        |
            +-----------+-----------+
            |                       |
           Eval                  Brief reuse
            |                       |
      measured change         repeated Brief
            |                 -> Skill proposal
            v
      better Skill candidate

Brief + Taste + Agency + Skills + Evals + bounded context
                         |
                         v
                 portable brain export
~~~

## Briefs: task contracts

A Brief is a saved task contract, not Memory. It records:

- goal;
- context references;
- what done looks like;
- what to avoid, especially previously failed approaches;
- checks to run before calling the task finished;
- final result and result references;
- failed attempts;
- decisions and the reason for each decision.

Briefs have a small lifecycle: `draft -> active -> completed|cancelled`.
Completed Briefs remain available as work history. Repeated work can be
reflected into a Skill proposal rather than forcing every task into Memory.

## Skills: reusable procedures

A Skill records:

- when to use it;
- the ordered procedure;
- done criteria;
- known mistakes;
- examples.

Reflection and eval optimization can only create **candidate** Skill revisions.
A candidate does not become active until explicit owner approval.

Approved Skill revisions are immutable inside the transactional
`learning.sqlite` Work Learning authority. A guarded current-revision row
selects the active revision in the same SQLite transaction as the approval
receipt. Approval replay is idempotent, transaction rollback cannot leave a
half-approved Skill, and a stale approval cannot downgrade a newer active
revision.

## Evals: measure instead of guessing

An eval case can record:

- real input;
- an example of a great result;
- notes about why the example is useful;
- difficulty (`normal` or `hard`);
- PASS/FAIL rubric questions;
- deterministic required / forbidden content;
- whether the case is held out.

The suite runner supports:

- three repetitions per normal case by default;
- per-case pass rate and instability detection;
- independent model judge;
- deterministic checks plus judge checks;
- total measured/estimated cost when provider usage pricing is supplied;
- average latency;
- three worst cases.

`eval-optimize` implements a bounded Skill-only improvement loop:

1. run the training cases;
2. inspect the worst failures;
3. ask the optimizer for one small Skill change;
4. rerun;
5. keep the change only when pass rate strictly increases;
6. repeat up to 20 iterations or stop at the target pass rate;
7. run held-out cases once at the end.

Cases and graders are never edited by the optimizer. The final optimized Skill
still becomes a proposal and requires owner approval, so eval automation cannot
silently rewrite the active Skill authority.

## Taste: the quality bar

Taste is separate from persona style. It records concrete quality judgments:

- work the owner loves and why;
- work the owner hates and why;
- always rules;
- never rules;
- the bar for work worth shipping.

Owner-authored Taste entries are authority immediately. Patterns inferred from
rejections or approvals remain evidence-backed candidates until explicitly
approved.

The Taste reviewer returns only `ship`, `fix`, or `start_over`, with the
specific excerpt and Taste rule each problem violates. It does not rewrite the
work.

## Agency: what an agent may decide

Agency is an owner-authored, revisioned policy with two lists:

- `mayDecideAlone`;
- `askFirst`.

Agency revisions are append-only rows in `learning.sqlite`; concurrent stale
writers fail the expected next-revision check instead of overwriting each
other. This is portable operating policy for clients and agents. It
complements, but does not replace, hard runtime capability and authority
boundaries.

## Nightly Reflection

The reflection lane reads recent **trusted Interaction evidence** as well as
bounded Activity / Journal evidence. It reports:

- corrections;
- things the owner had to request repeatedly;
- repeated jobs;
- Skill proposals;
- Taste proposals;
- Memory suggestions.

All proposed changes cite exact evidence IDs.

The three outputs remain separate:

- Memory suggestions must be explicitly submitted into the existing Mote
  Memory owner-review path;
- Skill proposals enter the Skill proposal store;
- Taste proposals enter the Taste proposal store.

Reflection never directly promotes any of them. The reflection decision is
persisted before proposal publication under a deterministic evidence digest.
If the process dies after the model call, restart replays that persisted
decision and idempotently finishes proposal publication instead of spending a
second model call.

## Portable brain

`mote:learn export` creates a provider-neutral, derived bundle for clients
that cannot connect to Mote directly.

Typical output:

~~~text
README.md
AGENTS.md
persona.md
agency.md
taste.md
memory.md
current.md
interests.md
recent-handoff.md
handoff.md
decisions.md
briefs/<brief-id>.md
skills/<skill-id>/SKILL.md
evals/<skill-id>/grader.md
evals/<skill-id>/cases/<case-id>/input.md
evals/<skill-id>/cases/<case-id>/great.md
evals/<skill-id>/cases/<case-id>/notes.md
manifest.json
~~~

`recent-handoff.md` remains the bounded Continuity view.
`handoff.md` is the work handoff derived from saved Briefs: decisions and
reasons, finished work, work left, important references, and failed attempts.
`decisions.md` is derived only from decisions actually recorded in Briefs;
the exporter does not guess which arbitrary Memory entries are decisions.

Every generated file is hashed in `manifest.json`. The bundle is not a second
authority store.

`learning.sqlite` is included in coordinated whole-vault backup/restore with
its authority digest and the same before/after change fence as the core
authorities, so Skills, Briefs, Taste, Agency, evals and reflection receipts are
not silently dropped during restore.

The default export is query-bounded. `--full` is an explicit owner action that
exports current durable state suitable for model migration: approved/shared/
active/unsealed/retrievable/non-session Memory, active Current, active Interests,
Projects, active Episodes and up to one year of Journals, plus the complete work
learning assets above. Candidate, sealed, expired, retrieval-disabled,
session-scoped and agent-private Memory is intentionally excluded.

Nightly Reflection is hosted by the canonical `mote start`
runtime rather than a second scheduler. Enable `autonomy.learning` and
configure the `providers.learning` route in `mote.config.json`. After the
daily Journal is published (or exact-replayed), the Runtime Host runs the same
evidence-bound Reflection lane.

The lane is opt-in by default. `npm run mote:learn -- reflect ...` remains a
manual entrypoint for the exact same durable decision/proposal path; it is not
a separate authority or recovery model.

## What stays outside Mote core

Mote owns portable continuity and learned work assets. It intentionally does
not become a code-agent orchestrator.

Separate execution systems may:

- start several agents in parallel;
- create git worktrees;
- assign Briefs;
- use another model as reviewer;
- connect email, calendar, browsers or other tools.

Those agents can all read the same Mote Briefs, Skills, Evals, Taste, Agency and
context. Existing Mote scheduler / lifecycle facilities remain the substrate
for scheduled Mote work; this feature does not introduce a second universal
jobs database.

## CLI

~~~sh
# nightly reflection
MOTE_LEARNING_API_KEY=... npm run mote:learn -- reflect \
  --endpoint https://model.example/v1/chat/completions --model review-model

# owner approvals
npm run mote:learn -- approve SKILL_PROPOSAL_ID
npm run mote:learn -- taste-approve TASTE_PROPOSAL_ID
npm run mote:learn -- memory-approve MEMORY_SUGGESTION_ID

# Briefs and Taste
npm run mote:learn -- brief-add --file brief.json
npm run mote:learn -- brief-activate BRIEF_ID
npm run mote:learn -- brief-complete BRIEF_ID --file result.json
npm run mote:learn -- taste-add --file taste-entry.json

# full eval with independent judge
MOTE_EVAL_API_KEY=... MOTE_EVAL_JUDGE_API_KEY=... \
npm run mote:learn -- eval-run --skill weekly-update \
  --endpoint https://worker.example/v1/chat/completions --model worker-model \
  --judge-endpoint https://judge.example/v1/chat/completions --judge-model judge-model \
  --repetitions 3

# bounded optimization: final result is still only a Skill proposal
MOTE_EVAL_API_KEY=... MOTE_EVAL_JUDGE_API_KEY=... \
MOTE_EVAL_OPTIMIZER_API_KEY=... \
npm run mote:learn -- eval-optimize --skill weekly-update \
  --endpoint https://worker.example/v1/chat/completions --model worker-model \
  --judge-endpoint https://judge.example/v1/chat/completions --judge-model judge-model \
  --optimizer-endpoint https://optimizer.example/v1/chat/completions \
  --optimizer-model optimizer-model

# bounded fallback for one handoff
npm run mote:learn -- export --out ../mote-portable

# explicit owner-requested full portability export
npm run mote:learn -- export --full --out ../mote-full-brain
~~~
