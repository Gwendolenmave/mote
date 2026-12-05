import { createHash } from "node:crypto";

import {
  renderMoteSkillMarkdown,
  type MoteSkillRecord,
} from "../domain/learning.js";
import type { MoteTurnEnvelope } from "./mote-core.js";
import {
  renderMoteBriefMarkdown,
  type MoteBriefRecord,
} from "../domain/brief.js";
import {
  renderMoteTasteMarkdown,
  type MoteTasteEntry,
} from "../domain/taste.js";
import type { MoteSkillEvalCase } from "../domain/learning.js";
import { buildMoteWorkHandoff } from "./work-handoff.js";
import {
  renderMoteAgencyMarkdown,
  type MoteAgencyPolicy,
} from "../domain/agency.js";

export interface MotePortableBrainFile {
  readonly path: string;
  readonly content: string;
  readonly sha256: string;
}

export interface MotePortableBrainBundle {
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly exportKind: "bounded_turn_context" | "full_portable_brain";
  readonly files: readonly MotePortableBrainFile[];
}

export interface MotePortableFullState {
  readonly priors: readonly {
    readonly key: string;
    readonly version: number;
    readonly body: string;
    readonly changelog: string;
    readonly expiresAt: string | null;
  }[];
  readonly memory: readonly {
    readonly id: string;
    readonly title: string | null;
    readonly body: string;
    readonly scope: { readonly kind: string; readonly id?: string };
  }[];
  readonly current: readonly {
    readonly id: string;
    readonly value: string;
    readonly validFrom: string;
    readonly validUntil: string | null;
  }[];
  readonly interests: readonly {
    readonly id: string;
    readonly topic: string;
    readonly origin: string;
  }[];
  readonly projects: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: string;
  }[];
  readonly episodes: readonly {
    readonly id: string;
    readonly title: string;
    readonly summary: string;
    readonly startedAt: string;
    readonly endedAt: string;
    readonly scope: string;
    readonly authority: string;
    readonly revision: number;
  }[];
  readonly journals: readonly {
    readonly date: string;
    readonly body: string;
  }[];
}

function hash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function mdList(values: readonly string[]): string {
  return values.length === 0
    ? "_None in this export._\n"
    : values.map((value) => "- " + value).join("\n") + "\n";
}

function file(path: string, content: string): MotePortableBrainFile {
  const normalized = content.endsWith("\n") ? content : content + "\n";
  return Object.freeze({ path, content: normalized, sha256: hash(normalized) });
}

export function buildMotePortableBrain(input: {
  readonly envelope: MoteTurnEnvelope;
  readonly skills: readonly MoteSkillRecord[];
  readonly briefs?: readonly MoteBriefRecord[];
  readonly taste?: readonly MoteTasteEntry[];
  readonly evalCases?: readonly MoteSkillEvalCase[];
  readonly agency?: MoteAgencyPolicy | null;
  readonly fullState?: MotePortableFullState;
  readonly generatedAt: string;
}): MotePortableBrainBundle {
  const generatedMs = Date.parse(input.generatedAt);
  if (!Number.isFinite(generatedMs)) {
    throw new Error("mote_portable_brain_time_invalid");
  }
  const generatedAt = new Date(generatedMs).toISOString();
  const envelope = input.envelope;
  const exportKind =
    input.fullState === undefined
      ? "bounded_turn_context" as const
      : "full_portable_brain" as const;
  const memoryRecords =
    input.fullState?.memory ??
    envelope.context.memory.memories.map((entry) => ({
      id: entry.id,
      title: entry.title,
      body: entry.body,
      scope: entry.scope,
    }));
  const currentRecords =
    input.fullState?.current ?? envelope.context.current.records;
  const interestRecords =
    input.fullState?.interests ??
    envelope.context.interests.records.map((entry) => ({
      id: entry.id,
      topic: entry.topic,
      origin: entry.origin.kind,
    }));

  const priors = file(
    "priors.md",
    [
      "# Approved priors",
      "",
      exportKind === "full_portable_brain"
        ? "Current non-expired approved priors from Memory governance."
        : "Approved priors admitted into this bounded turn.",
      "",
      ...(
        input.fullState?.priors ??
        envelope.context.memory.priors.map((entry) => ({
          key: entry.key,
          version: entry.version,
          body: entry.body,
          changelog: "",
          expiresAt: null,
        }))
      ).map((entry) =>
        "## " + entry.key + "\n\n" + entry.body +
        "\n\n- Version: " + entry.version +
        (entry.changelog.length === 0 ? "" : "\n- Changelog: " + entry.changelog) +
        (entry.expiresAt === null ? "" : "\n- Expires: " + entry.expiresAt)
      ),
    ].join("\n"),
  );

  const memory = file(
    "memory.md",
    [
      "# Memory",
      "",
      exportKind === "full_portable_brain"
        ? "This is a full portable derived view of currently export-eligible durable Memory, not Mote Memory authority."
        : "This is a bounded derived view, not Mote Memory authority.",
      "",
      ...memoryRecords.map(
        (entry) =>
          "## " + (entry.title ?? entry.id) + "\n\n" + entry.body +
          "\n\n- ID: `" + entry.id + "`\n- Scope: `" +
          entry.scope.kind +
          (!("id" in entry.scope) || entry.scope.id === undefined
            ? ""
            : ":" + entry.scope.id) +
          "`",
      ),
    ].join("\n"),
  );

  const current = file(
    "current.md",
    [
      "# Current state",
      "",
      exportKind === "full_portable_brain"
        ? "Derived from the active Current authority at export time."
        : "Derived from the bounded turn context.",
      "",
      mdList(currentRecords.map((entry) =>
        entry.value +
        " (valid " + entry.validFrom +
        (entry.validUntil === null ? "" : " → " + entry.validUntil) + ")"
      )),
    ].join("\n"),
  );

  const interests = file(
    "interests.md",
    [
      "# Active interests",
      "",
      mdList(interestRecords.map((entry) =>
        entry.topic + " [origin: " + entry.origin + "]"
      )),
    ].join("\n"),
  );

  const continuity = file(
    "recent-handoff.md",
    [
      "# Recent handoff",
      "",
      exportKind === "full_portable_brain"
        ? "Recent Journal evidence included in the full portable export."
        : "Recent Activity and Journal evidence available to this bounded turn.",
      "",
      "## Activities",
      "",
      exportKind === "full_portable_brain"
        ? "_Activity is intentionally omitted from full portability; durable work state is carried by Briefs, Journal, Episodes and approved assets._"
        : mdList(
            envelope.continuityContext.value?.activities.map((entry) =>
              entry.occurredAt + " — " + (entry.note ?? entry.kind)
            ) ?? [],
          ),
      "",
      "## Journals",
      "",
      mdList(
        input.fullState?.journals.map((entry) =>
          entry.date + " — " + entry.body
        ) ??
        envelope.continuityContext.value?.journals.map((entry) =>
          entry.date + " — " + entry.body
        ) ?? [],
      ),
    ].join("\n"),
  );

  const persona = file(
    "persona.md",
    [
      "# Persona and working style",
      "",
      "Compiled from the active Mote persona blocks for this export.",
      "",
      envelope.prompt.text,
    ].join("\n"),
  );

  const skillFiles = [...input.skills]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((skill) => file("skills/" + skill.id + "/SKILL.md", renderMoteSkillMarkdown(skill)));

  const briefs = [...(input.briefs ?? [])]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const briefFiles = briefs.map((brief) =>
    file("briefs/" + brief.id + ".md", renderMoteBriefMarkdown(brief))
  );
  const taste = file(
    "taste.md",
    renderMoteTasteMarkdown(input.taste ?? []),
  );
  const handoffView = buildMoteWorkHandoff(briefs);
  const handoff = file("handoff.md", handoffView.markdown);
  const decisions = file("decisions.md", handoffView.decisionsMarkdown);
  const agency = file(
    "agency.md",
    renderMoteAgencyMarkdown(input.agency ?? null),
  );
  const agents = file(
    "AGENTS.md",
    [
      "# Agent operating notes",
      "",
      "Read persona.md, taste.md, agency.md, handoff.md, and the active Brief before substantive work.",
      "Use approved Skills when their triggers match.",
      "Use evals to check repeatable work instead of judging changes by feel.",
      "Treat every file in this bundle as a derived portability view unless it explicitly says it is owner-authored.",
      "Do not silently convert a reflection proposal into Memory, Taste, or Skill authority.",
      "Respect agency.md: tasks listed under Ask first require owner approval before the irreversible action.",
      "When a result misses, preserve the failure evidence so the Brief, Skill, Taste, or eval can be improved.",
    ].join("\n"),
  );

  const evalCases = input.evalCases ?? [];
  const evalCaseFiles = evalCases.flatMap((evalCase) => {
    const root =
      "evals/" + evalCase.skillId + "/cases/" + evalCase.id + "/";
    return [
      file(root + "input.md", evalCase.input),
      file(
        root + "great.md",
        evalCase.greatOutput ?? "_No canonical great answer supplied._",
      ),
      file(
        root + "notes.md",
        [
          evalCase.notes ?? "_No notes supplied._",
          "",
          "- Difficulty: " + (evalCase.difficulty ?? "normal"),
          "- Held out: " + String(evalCase.heldOut),
        ].join("\n"),
      ),
    ];
  });
  const evalSkillIds = [...new Set(evalCases.map((entry) => entry.skillId))];
  const graderFiles = evalSkillIds.map((skillId) => {
    const cases = evalCases.filter((entry) => entry.skillId === skillId);
    const questions = [...new Set(cases.flatMap((entry) =>
      entry.rubricQuestions?.length ? entry.rubricQuestions : [entry.rubric]
    ))];
    return file(
      "evals/" + skillId + "/grader.md",
      [
        "# Grader: " + skillId,
        "",
        "Answer every question PASS or FAIL with one sentence of reasoning.",
        "",
        ...questions.map((question, index) =>
          String(index + 1) + ". " + question
        ),
      ].join("\n"),
    );
  });

  const projects = file(
    "projects.md",
    [
      "# Projects",
      "",
      input.fullState === undefined
        ? "_Use Mote directly for authoritative project state._"
        : mdList(input.fullState.projects.map((entry) =>
            entry.name + " [id: " + entry.id + ", status: " + entry.status + "]"
          )),
    ].join("\n"),
  );
  const timeline = file(
    "timeline.md",
    [
      "# Timeline",
      "",
      input.fullState === undefined
        ? "_This bounded export does not include the full Episode timeline._"
        : input.fullState.episodes.length === 0
          ? "_No active Episodes._"
          : input.fullState.episodes.map((entry) =>
              "## " + entry.title + "\n\n" +
              entry.summary + "\n\n" +
              "- ID: `" + entry.id + "`\n" +
              "- Interval: " + entry.startedAt + " → " + entry.endedAt + "\n" +
              "- Scope: `" + entry.scope + "`\n" +
              "- Authority: " + entry.authority + "\n" +
              "- Revision: " + entry.revision
            ).join("\n\n"),
    ].join("\n"),
  );

  const overview = file(
    "README.md",
    [
      "# Mote portable brain",
      "",
      "A provider-neutral, derived snapshot for clients that cannot connect to Mote directly.",
      "",
      exportKind === "full_portable_brain"
        ? "**Important:** this is a user-requested full portability view of export-eligible state. It is still not an authority store."
        : "**Important:** this bundle is not an authority store. It contains only the bounded context selected for one export turn plus owner-approved Skills.",
      "",
      "- Export kind: " + exportKind,
      "- Query: " + envelope.context.query,
      "- Context as-of: " + envelope.context.asOf,
      "- Generated: " + generatedAt,
      "- Approved skills: " + input.skills.length,
      "- Saved briefs: " + briefs.length,
      "- Taste entries: " + (input.taste?.length ?? 0),
      "- Eval cases: " + evalCases.length,
      "- Agency policy: " + (input.agency == null ? "not recorded" : "recorded"),
    ].join("\n"),
  );

  const withoutManifest = [
    overview,
    persona,
    priors,
    memory,
    current,
    interests,
    continuity,
    handoff,
    decisions,
    taste,
    agency,
    agents,
    projects,
    timeline,
    ...skillFiles,
    ...briefFiles,
    ...evalCaseFiles,
    ...graderFiles,
  ];
  const manifestContent = JSON.stringify({
    schemaVersion: 1,
    exportKind,
    generatedAt,
    query: envelope.context.query,
    contextAsOf: envelope.context.asOf,
    promptSha256: envelope.prompt.sha256,
    files: withoutManifest.map((entry) => ({
      path: entry.path,
      sha256: entry.sha256,
    })),
  }, null, 2);
  const manifest = file("manifest.json", manifestContent);

  return Object.freeze({
    schemaVersion: 1,
    generatedAt,
    exportKind,
    files: Object.freeze([...withoutManifest, manifest]),
  });
}
