import type {
  MoteInterestEntry,
  MoteReadingNote,
} from "../domain/interest.js";

export interface MoteReadingWindow {
  readonly id: string;
  readonly text: string;
}

/**
 * Delos Reader parity: prefer unread windows within one reader context.
 * Once every window has been read, rereading is allowed. The first selected
 * window is never split merely to fit the budget; later windows are admitted
 * only while the cumulative character budget remains bounded.
 */
export function pickMoteReadingWindows<T extends MoteReadingWindow>(
  windows: readonly T[],
  maxChars = 48_000,
  readWindowIds: ReadonlySet<string> = new Set(),
): T[] {
  if (!Number.isSafeInteger(maxChars) || maxChars < 1) {
    throw new Error("mote_reading_window_budget_invalid");
  }

  const unread = windows.filter((window) => !readWindowIds.has(window.id));
  const source = unread.length > 0 ? unread : windows;
  const picked: T[] = [];
  let chars = 0;

  for (const window of source) {
    if (picked.length > 0 && chars + window.text.length > maxChars) break;
    picked.push(window);
    chars += window.text.length;
  }

  return picked;
}


/**
 * Delos Agora parity: prior notes are selected from the Interest's own
 * append-only noteRefs, newest-first slice semantics but returned in the same
 * chronological reference order. Missing references are skipped; no second
 * progress store exists.
 */
export function priorMoteNotesForInterest(
  interest: MoteInterestEntry,
  notes: readonly MoteReadingNote[],
  maxNotes = 3,
): readonly MoteReadingNote[] {
  if (!Number.isSafeInteger(maxNotes) || maxNotes < 0 || maxNotes > 32) {
    throw new Error("mote_prior_notes_limit_invalid");
  }
  if (maxNotes === 0) return [];

  const byId = new Map(notes.map((note) => [note.id, note]));
  return interest.noteRefs
    .slice(-maxNotes)
    .flatMap((noteId) => {
      const note = byId.get(noteId);
      return note === undefined ? [] : [note];
    });
}
