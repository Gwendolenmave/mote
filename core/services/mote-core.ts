import type { MoteReadingNote } from "../domain/interest.js";
import type {
  MoteEpisodeContext,
  MoteEpisodeContextReader,
} from "./episode-context.js";
import type {
  MoteContinuityContext,
  MoteContinuityContextReader,
} from "./continuity-context.js";
import type { MoteMemoryActiveScope } from "../domain/memory-ledger.js";
import {
  buildMoteInterestContext,
  type MoteInterestContext,
} from "./interest-context.js";
import {
  readMoteContext,
  type MoteContextSnapshot,
  type MoteContextSources,
  type MoteInterestEntry,
} from "./mote-context-snapshot.js";
import {
  compileMotePrompt,
  type CompiledMotePrompt,
  type MotePromptSet,
} from "./mote-prompt.js";
import {
  applyMoteRecallPlan,
  buildMoteRecallPlan,
  type MoteRecallPlan,
} from "./recall-plan.js";

export interface MoteReadingContextReader {
  read(): readonly MoteReadingNote[];
}

export interface MoteCoreDeps {
  readonly prompts: MotePromptSet;
  readonly context: MoteContextSources;
  readonly readings?: MoteReadingContextReader;
  readonly timeline?: MoteEpisodeContextReader;
  readonly continuity?: MoteContinuityContextReader;
}

export interface BuildMoteTurnInput {
  readonly query: string;
  readonly nowIso: string;
  readonly activeScopes?: readonly MoteMemoryActiveScope[];
  readonly activeModes?: readonly string[];
  readonly recallPlan?: MoteRecallPlan;
}

export interface MoteTurnEnvelope {
  readonly schemaVersion: 1;
  readonly prompt: CompiledMotePrompt;
  readonly context: MoteContextSnapshot;
  readonly interestContext: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly value: MoteInterestContext | null;
  };
  readonly timelineContext: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly value: MoteEpisodeContext | null;
  };
  readonly continuityContext: {
    readonly status: "ok" | "unavailable" | "degraded";
    readonly value: MoteContinuityContext | null;
  };
  readonly recallPlan: MoteRecallPlan;
}

export async function buildMoteTurnEnvelope(
  input: BuildMoteTurnInput,
  deps: MoteCoreDeps,
): Promise<MoteTurnEnvelope> {
  const prompt = compileMotePrompt(deps.prompts, input.activeModes ?? []);
  const recallPlan = input.recallPlan ?? buildMoteRecallPlan({
    query: input.query,
    activeScopes: input.activeScopes ?? [],
  });
  const retrievalQuery = recallPlan.correctionHint === null
    ? recallPlan.query
    : recallPlan.query + "\n" + recallPlan.correctionHint;

  let capturedInterests: readonly MoteInterestEntry[] | null = null;
  let interestReadFailed = false;

  if (deps.context.interests !== undefined) {
    try {
      capturedInterests = deps.context.interests.read();
    } catch {
      interestReadFailed = true;
      capturedInterests = [];
    }
  }

  const context = await readMoteContext(
    {
      query: retrievalQuery,
      nowIso: input.nowIso,
      activeScopes: recallPlan.activeScopes,
    },
    {
      ...deps.context,
      ...(deps.context.interests === undefined
        ? {}
        : {
            interests: {
              read(): readonly MoteInterestEntry[] {
                return capturedInterests ?? [];
              },
            },
          }),
    },
  );

  let timelineContext:
    MoteTurnEnvelope["timelineContext"] = {
      status: "unavailable",
      value: null,
    };
  if (deps.timeline !== undefined) {
    try {
      timelineContext = {
        status: "ok",
        value: await deps.timeline.read({
          query: retrievalQuery,
          nowIso: input.nowIso,
          activeScopes: recallPlan.activeScopes,
          exactEpisodeId: recallPlan.exactEpisodeId,
          temporalRange: recallPlan.temporalRange,
        }),
      };
    } catch {
      timelineContext = {
        status: "degraded",
        value: null,
      };
    }
  }

  let continuityContext:
    MoteTurnEnvelope["continuityContext"] = {
      status: "unavailable",
      value: null,
    };
  if (deps.continuity !== undefined) {
    try {
      continuityContext = {
        status: "ok",
        value: await deps.continuity.read({
          nowIso: input.nowIso,
          activeScopes: recallPlan.activeScopes,
        }),
      };
    } catch {
      continuityContext = {
        status: "degraded",
        value: null,
      };
    }
  }

  // Ordinary user-turn reads stay byte-equivalent across clients. A host that
  // wants repetition suppression supplies qualified Activity refs explicitly
  // in the RecallPlan; this avoids silently making the last reader's local
  // Activity ledger change another client's ordinary recall.
  const effectiveRecallPlan: MoteRecallPlan = recallPlan;
  const bounded = applyMoteRecallPlan({
    memory: context.memory,
    episodes: timelineContext.value,
    plan: effectiveRecallPlan,
  });
  const boundedContext: MoteContextSnapshot = { ...context, memory: bounded.memory };
  const boundedTimelineContext: MoteTurnEnvelope["timelineContext"] = {
    ...timelineContext,
    value: bounded.episodes,
  };

  const finish = (interestContext: MoteTurnEnvelope["interestContext"]): MoteTurnEnvelope => ({
    schemaVersion: 1,
    prompt,
    context: interestReadFailed
      ? { ...boundedContext, interests: { status: "degraded", records: [] } }
      : boundedContext,
    interestContext,
    timelineContext: boundedTimelineContext,
    continuityContext,
    recallPlan: effectiveRecallPlan,
  });

  if (interestReadFailed) {
    return finish({
      status: "degraded",
      value: null,
    });
  }

  if (deps.context.interests === undefined || deps.readings === undefined) {
    return finish({
      status: "unavailable",
      value: null,
    });
  }

  try {
    const notes = deps.readings.read();
    return finish({
      status: "ok",
      value: buildMoteInterestContext({
        interests: capturedInterests ?? [],
        notes,
        nowIso: input.nowIso,
      }),
    });
  } catch {
    return finish({
      status: "degraded",
      value: null,
    });
  }
}
