import { createHash } from "node:crypto";

export interface MotePromptBlock {
  readonly id: string;
  readonly content: string;
}

export interface MotePromptSet {
  readonly base: readonly MotePromptBlock[];
  readonly modes: Readonly<Record<string, MotePromptBlock>>;
}

export interface CompiledMotePrompt {
  readonly blockIds: readonly string[];
  readonly text: string;
  readonly sha256: string;
}

const BLOCK_ID = /^[a-z0-9][a-z0-9._:-]{0,127}$/u;

function validateBlock(block: MotePromptBlock): MotePromptBlock {
  if (!BLOCK_ID.test(block.id)) throw new Error("mote_prompt_block_id_invalid");
  if (block.content.trim().length === 0) throw new Error("mote_prompt_block_empty");
  return { id: block.id, content: block.content };
}

function compile(blocks: readonly MotePromptBlock[]): CompiledMotePrompt {
  const validated = blocks.map(validateBlock);
  const seen = new Set<string>();
  for (const block of validated) {
    if (seen.has(block.id)) throw new Error("mote_prompt_duplicate_block");
    seen.add(block.id);
  }
  const text = validated
    .map((block) => `=== MOTE PROMPT BLOCK: ${block.id} ===\n${block.content.trim()}\n=== END MOTE PROMPT BLOCK: ${block.id} ===`)
    .join("\n\n");
  return {
    blockIds: validated.map((block) => block.id),
    text,
    sha256: createHash("sha256").update(text, "utf8").digest("hex"),
  };
}

export function compileMotePrompt(
  set: MotePromptSet,
  activeModes: readonly string[] = [],
): CompiledMotePrompt {
  const modeIds = [...activeModes];
  if (new Set(modeIds).size !== modeIds.length) {
    throw new Error("mote_prompt_duplicate_mode");
  }

  const unknown = modeIds.find((id) => !Object.hasOwn(set.modes, id));
  if (unknown !== undefined) {
    throw new Error(`mote_prompt_unknown_mode:${unknown}`);
  }

  const modeOrder = Object.keys(set.modes).filter((id) => modeIds.includes(id));
  const blocks = [
    ...set.base,
    ...modeOrder.map((id) => set.modes[id]!),
  ];
  return compile(blocks);
}
