// "Modified" detection (Req 11.2, P1; task 46.1). Plain TypeScript, no React.
//
// When the user accepts a note Suggestion, the panel tells this tracker which notes it inserted. The ids live
// here only (UI state, never in the Project). When the project is saved, or after 60 seconds without an edit,
// the tracker compares those notes with the Project and, if the user changed them, marks the decision as
// "modified" on the server with a short summary: notes added, notes removed, average pitch shift.
//
// Rules:
// * Only note layers are tracked. Drum steps are not notes.
// * Nothing is sent until the decision itself is stored (`markReady`), so the PATCH never races the POST.
// * A summary is sent again only when it changed since the last one.
// * Removing every inserted note and adding nothing (for example undoing the accept) is not "modified":
//   the user threw the idea away rather than editing it, so nothing is sent.
// * The server says the decision is gone (404, memory cleared) or not accepted (409): the entry is dropped.
//   A network problem keeps the entry for the next check.
// * Entries of a project that is no longer open are dropped. Nothing survives a page reload.
import type { EditSummary, Note, NoteDraft, ProjectDocument, ProjectMeta } from '../../domain/types';

export const IDLE_CHECK_MS = 60_000;

export interface AcceptedNotes {
  decisionId: string;
  projectId: string;
  trackId: string;
  /** The inserted notes by id, as they were right after the accept. */
  inserted: ReadonlyMap<string, NoteDraft>;
  /** Ids of the notes that were on the Track before the accept. They are not the user's edits. */
  before: ReadonlySet<string>;
}

/**
 * What the user changed, or null when the inserted notes are exactly as they were (or were all thrown away).
 * Pure, so it is easy to test.
 */
export function editSummary(entry: AcceptedNotes, doc: ProjectDocument): EditSummary | null {
  const track = doc.tracks.find((t) => t.id === entry.trackId);
  const current: readonly Note[] = track?.notes ?? [];
  const byId = new Map(current.map((n) => [n.id, n]));

  let removed = 0;
  let changed = false;
  let shiftTotal = 0;
  let shiftCount = 0;
  for (const [id, original] of entry.inserted) {
    const now = byId.get(id);
    if (!now) {
      removed++;
      continue;
    }
    shiftTotal += now.pitch - original.pitch;
    shiftCount++;
    if (
      now.pitch !== original.pitch ||
      now.startTick !== original.startTick ||
      now.durationTick !== original.durationTick ||
      now.velocity !== original.velocity
    ) {
      changed = true;
    }
  }
  const added = current.filter((n) => !entry.inserted.has(n.id) && !entry.before.has(n.id)).length;

  if (removed === 0 && added === 0 && !changed) return null;
  if (shiftCount === 0 && added === 0) return null; // everything inserted was removed: thrown away, not edited
  const avg = shiftCount === 0 ? 0 : Math.round((shiftTotal / shiftCount) * 100) / 100;
  return { notesAdded: added, notesRemoved: removed, avgPitchShift: avg };
}

/** The notes `after` holds that `beforeIds` did not: the notes an accept inserted. */
export function insertedNotes(beforeIds: ReadonlySet<string>, after: readonly Note[]): Map<string, NoteDraft> {
  const out = new Map<string, NoteDraft>();
  for (const n of after) {
    if (!beforeIds.has(n.id)) out.set(n.id, { pitch: n.pitch, startTick: n.startTick, durationTick: n.durationTick, velocity: n.velocity });
  }
  return out;
}

/** Errors the tracker understands. Anything else counts as "try again next time". */
export type SendOutcome = 'sent' | 'gone' | 'retry';

interface StoreLike {
  getState(): { doc: ProjectDocument; meta: ProjectMeta };
  subscribe(listener: (state: { doc: ProjectDocument; meta: ProjectMeta }) => void): () => void;
}

export interface TrackerOptions {
  store: StoreLike;
  /** Sends one summary. Resolves to what happened. */
  send(projectId: string, decisionId: string, summary: EditSummary): Promise<SendOutcome>;
  idleMs?: number;
}

export interface ModifiedTracker {
  /** Starts tracking the notes of an accepted decision. */
  track(entry: AcceptedNotes): void;
  /** The decision is stored on the server, so it may be patched now. */
  markReady(decisionId: string): void;
  /** Compares and sends now. Used on save and after the idle wait, and by tests. */
  check(): Promise<void>;
  /** How many decisions are being tracked (for tests). */
  size(): number;
  stop(): void;
}

interface Entry extends AcceptedNotes {
  ready: boolean;
  lastSent: string | null;
}

export function createModifiedTracker({ store, send, idleMs = IDLE_CHECK_MS }: TrackerOptions): ModifiedTracker {
  const entries = new Map<string, Entry>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking = false;
  let { version: lastVersion, savedVersion: lastSaved, projectId: lastProject } = store.getState().meta;

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const armIdle = () => {
    clearTimer();
    if (entries.size === 0) return;
    timer = setTimeout(() => {
      timer = null;
      void check();
    }, idleMs);
  };
  const dropOtherProjects = (projectId: string | null) => {
    for (const [id, e] of entries) if (e.projectId !== projectId) entries.delete(id);
  };

  async function check(): Promise<void> {
    if (checking) return;
    checking = true;
    try {
      const { doc, meta } = store.getState();
      dropOtherProjects(meta.projectId);
      for (const entry of [...entries.values()]) {
        if (!entry.ready) continue;
        const summary = editSummary(entry, doc);
        if (summary === null) continue;
        const key = JSON.stringify(summary);
        if (key === entry.lastSent) continue;
        let outcome: SendOutcome;
        try {
          outcome = await send(entry.projectId, entry.decisionId, summary);
        } catch {
          outcome = 'retry';
        }
        if (outcome === 'gone') entries.delete(entry.decisionId);
        else if (outcome === 'sent') entry.lastSent = key;
      }
    } finally {
      checking = false;
    }
  }

  const unsubscribe = store.subscribe((state) => {
    const { version, savedVersion, projectId } = state.meta;
    if (projectId !== lastProject) {
      lastProject = projectId;
      dropOtherProjects(projectId);
    }
    const saved = savedVersion !== lastSaved && savedVersion === version;
    const edited = version !== lastVersion;
    lastVersion = version;
    lastSaved = savedVersion;
    if (saved) {
      clearTimer();
      void check();
    } else if (edited) {
      armIdle(); // 60 seconds after the last edit
    }
  });

  return {
    track(entry) {
      if (entry.inserted.size === 0) return;
      entries.set(entry.decisionId, { ...entry, ready: false, lastSent: null });
      armIdle();
    },
    markReady(decisionId) {
      const e = entries.get(decisionId);
      if (e) e.ready = true;
    },
    check,
    size: () => entries.size,
    stop() {
      clearTimer();
      unsubscribe();
      entries.clear();
    },
  };
}
