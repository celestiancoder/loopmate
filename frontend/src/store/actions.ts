// Named store actions. Every Project change goes through `act` (design.md, "Store design").
// Rejected actions return { ok: false, error } and leave the state untouched (Req 14.6).
import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { MAX_TRACKS, validateDocument, validateProjectName } from '../domain/validation';
import type {
  ActionResult,
  DrumLane,
  NoteDraft,
  PitchClass,
  ProjectDocument,
  ScaleId,
  StoredProject,
  Suggestion,
  Track,
  TrackType,
  ValidationError,
} from '../domain/types';
import { checkSuggestion } from '../domain/suggestionChecks';
import { resolveTargetTrack } from './selectors';
import { clearHistory, moveRedoToUndo, moveUndoToRedo, peekRedo, peekUndo, pushHistory } from './history';
import {
  DEFAULT_PROJECT_NAME,
  commit,
  createDefaultDocument,
  createInitialMeta,
  createTrack,
  getState,
  newId,
} from './projectStore';

enablePatches();

const DRUM_LANES: readonly DrumLane[] = ['kick', 'snare', 'closed_hat', 'open_hat'];
const TRACK_TYPES: readonly TrackType[] = ['drums', 'bass', 'chords', 'melody', 'lead'];
const SCALES: readonly ScaleId[] = ['major', 'natural_minor'];
export const LOOP_BARS_MIN = 1;
export const LOOP_BARS_MAX = 8;

/** Thrown inside a recipe to reject an action with a typed error. */
class ActionError extends Error {
  constructor(readonly error: ValidationError) {
    super(error.message);
  }
}
const fail = (code: string, message: string, field?: string): never => {
  throw new ActionError(field === undefined ? { code, message } : { code, message, field });
};

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function findTrack(doc: ProjectDocument, trackId: string): Track {
  const track = doc.tracks.find((t) => t.id === trackId);
  return track ?? fail('not_found', `Track "${trackId}" does not exist.`, 'trackId');
}

function findNotes(track: Track, noteIds: readonly string[]) {
  return noteIds.map((id) => {
    const note = track.notes.find((n) => n.id === id);
    return note ?? fail('not_found', `Note "${id}" does not exist in this track.`, 'noteIds');
  });
}

type Recipe<A extends unknown[]> = (draft: ProjectDocument, ...args: A) => void;

/** Wraps a recipe: Immer patches, validate the next document, bump version, record history. */
function act<A extends unknown[]>(name: string, recipe: Recipe<A>) {
  return (...args: A): ActionResult => {
    const { doc, meta } = getState();
    let result: readonly [ProjectDocument, Patch[], Patch[]];
    try {
      result = produceWithPatches(doc, (draft) => {
        recipe(draft, ...args);
      });
    } catch (e) {
      if (e instanceof ActionError) return { ok: false, error: e.error };
      throw e;
    }
    const [next, patches, inverse] = result;
    const error = validateDocument(next);
    if (error) return { ok: false, error };
    commit(next, { ...meta, version: meta.version + 1, saveStatus: 'dirty' });
    // An action that changed nothing (for example the same BPM again) is not an undo step.
    if (patches.length > 0) pushHistory({ name, patches, inverse });
    return { ok: true };
  };
}

// ---- Project settings ----

export const setBpm = act('setBpm', (d, bpm: number) => {
  d.settings.bpm = bpm; // range is checked by validateDocument
});

export const setKey = act('setKey', (d, key: PitchClass) => {
  if (!isInt(key) || key < 0 || key > 11) fail('out_of_range', 'Key must be 0 to 11.', 'settings.key');
  d.settings.key = key;
});

export const setScale = act('setScale', (d, scale: ScaleId) => {
  if (!SCALES.includes(scale)) fail('invalid_value', 'Scale must be major or natural minor.', 'settings.scale');
  d.settings.scale = scale;
});

export const setLoopBars = act('setLoopBars', (d, bars: number) => {
  if (!isInt(bars) || bars < LOOP_BARS_MIN || bars > LOOP_BARS_MAX) {
    fail('out_of_range', `Loop length must be a whole number from ${LOOP_BARS_MIN} to ${LOOP_BARS_MAX} bars.`, 'settings.loop.bars');
  }
  d.settings.loop.bars = bars;
});

// ---- Tracks ----

export const addTrack = act('addTrack', (d, type: TrackType, name?: string) => {
  if (!TRACK_TYPES.includes(type)) fail('invalid_value', `Unknown track type "${String(type)}".`, 'type');
  if (d.tracks.length >= MAX_TRACKS) {
    fail('track_limit', `A project can have at most ${MAX_TRACKS} tracks.`, 'tracks');
  }
  d.tracks.push(createTrack(type, name));
});

export const renameTrack = act('renameTrack', (d, trackId: string, name: string) => {
  findTrack(d, trackId).name = name; // length is checked by validateDocument
});

export const deleteTrack = act('deleteTrack', (d, trackId: string) => {
  const index = d.tracks.findIndex((t) => t.id === trackId);
  if (index < 0) fail('not_found', `Track "${trackId}" does not exist.`, 'trackId');
  d.tracks.splice(index, 1); // minimum of 1 track is checked by validateDocument
});

// ---- Mixer ----

export const setVolume = act('setVolume', (d, trackId: string, volume: number) => {
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) {
    fail('out_of_range', 'Volume must be a number from 0 to 1.', 'mixer.volume');
  }
  findTrack(d, trackId).mixer.volume = volume;
});

export const setMute = act('setMute', (d, trackId: string, mute: boolean) => {
  findTrack(d, trackId).mixer.mute = mute;
});

export const setSolo = act('setSolo', (d, trackId: string, solo: boolean) => {
  findTrack(d, trackId).mixer.solo = solo;
});

// ---- Notes ----

export const addNote = act('addNote', (d, trackId: string, note: NoteDraft) => {
  const track = findTrack(d, trackId);
  if (track.type === 'drums') fail('invalid_track', 'Drum tracks use steps, not notes.', 'trackId');
  track.notes.push({
    id: newId('note'),
    pitch: note.pitch,
    startTick: note.startTick,
    durationTick: note.durationTick,
    velocity: note.velocity,
  });
});

/**
 * Inserts generated notes into a non-drum Track as ONE action (one undo step, Req 6.5).
 * `replace` removes the Track's existing notes first. The whole document is validated,
 * so one bad note rejects everything and leaves the Project unchanged.
 */
export const insertGenerated = act(
  'insertGenerated',
  (d, trackId: string, notes: readonly NoteDraft[], mode: 'replace' | 'add') => {
    const track = findTrack(d, trackId);
    if (track.type === 'drums') fail('invalid_track', 'Drum tracks use steps, not notes.', 'trackId');
    if (mode !== 'replace' && mode !== 'add') fail('invalid_value', 'Mode must be replace or add.', 'mode');
    if (mode === 'replace') track.notes = [];
    for (const note of notes) {
      track.notes.push({
        id: newId('note'),
        pitch: note.pitch,
        startTick: note.startTick,
        durationTick: note.durationTick,
        velocity: note.velocity,
      });
    }
  },
);

/** Moves notes by a tick and pitch offset. Rejects the whole move if any note leaves its valid range. */
export const moveNotes = act(
  'moveNotes',
  (d, trackId: string, noteIds: readonly string[], deltaTicks: number, deltaPitch: number) => {
    if (!isInt(deltaTicks) || !isInt(deltaPitch)) {
      fail('invalid_value', 'Move amounts must be whole numbers.', 'delta');
    }
    for (const note of findNotes(findTrack(d, trackId), noteIds)) {
      note.startTick += deltaTicks;
      note.pitch += deltaPitch;
    }
  },
);

export const resizeNote = act('resizeNote', (d, trackId: string, noteId: string, durationTick: number) => {
  findNotes(findTrack(d, trackId), [noteId])[0]!.durationTick = durationTick;
});

export const setVelocity = act(
  'setVelocity',
  (d, trackId: string, noteIds: readonly string[], velocity: number) => {
    for (const note of findNotes(findTrack(d, trackId), noteIds)) note.velocity = velocity;
  },
);

export const deleteNotes = act('deleteNotes', (d, trackId: string, noteIds: readonly string[]) => {
  const track = findTrack(d, trackId);
  findNotes(track, noteIds); // all ids must exist
  const doomed = new Set(noteIds);
  track.notes = track.notes.filter((n) => !doomed.has(n.id));
});

// ---- Drum steps ----

export const toggleStep = act('toggleStep', (d, trackId: string, lane: DrumLane, step: number) => {
  const pattern = findTrack(d, trackId).drumPattern;
  if (!pattern) fail('invalid_track', 'This track has no drum pattern.', 'trackId');
  if (!DRUM_LANES.includes(lane)) fail('invalid_value', `Unknown drum lane "${String(lane)}".`, 'lane');
  if (!isInt(step) || step < 0 || step >= pattern!.stepCount) {
    fail('out_of_range', `Step must be a whole number from 0 to ${pattern!.stepCount - 1}.`, 'step');
  }
  pattern!.steps[lane][step] = !pattern!.steps[lane][step];
});

// ---- Accepting a Suggestion ----

/**
 * Inserts the candidate into the first Track of the Suggestion's layer. ONE act() call, so one
 * accept is one history entry (Req 9.7). Notes are added to the Track's existing notes. Drum steps
 * are switched on in the Track's pattern (the pattern is rebuilt when the step count differs).
 * Rejects (Project unchanged) on a failed structural check, a missing target Track or an invalid result.
 */
const applyCandidateAction = act('applyCandidate', (d, suggestion: Suggestion) => {
  const reasons = checkSuggestion(suggestion, d.settings.loop.bars);
  if (reasons.length > 0) fail('invalid_suggestion', `Suggestion failed checks: ${reasons.join(', ')}.`, 'suggestion');
  const track = resolveTargetTrack(d, suggestion.layer);
  if (!track) fail('no_target_track', `There is no ${suggestion.layer} track to add this to.`, 'layer');
  const target = track!;
  const pattern = suggestion.pattern;
  if (pattern.kind === 'notes') {
    if (target.type === 'drums') fail('invalid_track', 'Drum tracks use steps, not notes.', 'layer');
    for (const note of pattern.notes) {
      target.notes.push({
        id: newId('note'),
        pitch: note.pitch,
        startTick: note.startTick,
        durationTick: note.durationTick,
        velocity: note.velocity,
      });
    }
  } else {
    if (target.type !== 'drums' || !target.drumPattern) {
      fail('invalid_track', 'Drum steps need a drums track.', 'layer');
    }
    const existing = target.drumPattern!;
    if (existing.stepCount !== pattern.stepCount) {
      existing.stepCount = pattern.stepCount;
      for (const lane of DRUM_LANES) existing.steps[lane] = new Array<boolean>(pattern.stepCount).fill(false);
    }
    for (const lane of DRUM_LANES) {
      for (const i of pattern.steps[lane]) existing.steps[lane][i] = true;
    }
  }
});

export type ApplyCandidateResult = { ok: true; trackId: string } | { ok: false; error: ValidationError };

export function applyCandidate(suggestion: Suggestion): ApplyCandidateResult {
  const trackId = resolveTargetTrack(getState().doc, suggestion.layer)?.id;
  const result = applyCandidateAction(suggestion);
  if (!result.ok) return result;
  return { ok: true, trackId: trackId! };
}

// ---- Undo and redo (Req 3.11) ----

/** Applies one side of a history entry. The result is validated like any other change. */
function replay(patches: Patch[]): ActionResult {
  const { doc, meta } = getState();
  const next = applyPatches(doc, patches);
  const error = validateDocument(next);
  if (error) return { ok: false, error };
  commit(next, { ...meta, version: meta.version + 1, saveStatus: 'dirty' });
  return { ok: true };
}

/** Reverses the most recent action (a whole gesture, generation or accepted Suggestion). */
export function undo(): ActionResult {
  const entry = peekUndo();
  if (!entry) return { ok: false, error: { code: 'nothing_to_undo', message: 'There is nothing to undo.' } };
  const result = replay(entry.inverse);
  if (result.ok) moveUndoToRedo();
  return result;
}

/** Re-applies the action that was most recently undone. */
export function redo(): ActionResult {
  const entry = peekRedo();
  if (!entry) return { ok: false, error: { code: 'nothing_to_redo', message: 'There is nothing to redo.' } };
  const result = replay(entry.patches);
  if (result.ok) moveRedoToUndo();
  return result;
}

// ---- Whole-project actions (not undoable, reset history) ----

/** Replaces the Project with the defaults: BPM 120, key C, major, four empty Tracks. */
export function newProject(name: string = DEFAULT_PROJECT_NAME): ActionResult {
  const error = validateProjectName(name);
  if (error) return { ok: false, error };
  const doc = createDefaultDocument();
  const docError = validateDocument(doc);
  if (docError) return { ok: false, error: docError };
  clearHistory();
  commit(doc, createInitialMeta(name));
  return { ok: true };
}

/**
 * Opens a project read from a file (Req 12.15). It is not stored on the server yet, so it has no id and counts
 * as unsaved: the next Save creates it. The document is validated first, and an invalid one changes nothing.
 * Like `loadProject`, this replaces the whole Project and clears the undo history.
 */
export function importProject(name: string, document: ProjectDocument): ActionResult {
  const error = validateProjectName(name) ?? validateDocument(document);
  if (error) return { ok: false, error };
  clearHistory();
  commit(document, { ...createInitialMeta(name), version: 1, saveStatus: 'dirty' });
  return { ok: true };
}

/** Renames the Project (1 to 100 characters). Not a document change, so it is not undoable. */
export function renameProject(name: string): ActionResult {
  const error = validateProjectName(name);
  if (error) return { ok: false, error };
  const { doc, meta } = getState();
  commit(doc, { ...meta, name, version: meta.version + 1, saveStatus: 'dirty' });
  return { ok: true };
}

/** Loads a stored Project after validating it. Invalid documents change nothing. */
export function loadProject(project: StoredProject): ActionResult {
  const error = validateProjectName(project.name) ?? validateDocument(project.document);
  if (error) return { ok: false, error };
  clearHistory();
  commit(project.document, {
    projectId: project.id,
    name: project.name,
    revision: project.revision,
    version: 0,
    savedVersion: 0,
    saveStatus: 'saved',
  });
  return { ok: true };
}

/** Records a successful save of `savedVersion` (the version that was sent). Not a document change. */
export function markSaved(savedVersion: number, revision: number): void {
  const { doc, meta } = getState();
  commit(doc, {
    ...meta,
    savedVersion,
    revision,
    saveStatus: savedVersion === meta.version ? 'saved' : 'dirty',
  });
}
