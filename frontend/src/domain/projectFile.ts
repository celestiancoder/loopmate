// Project file export and import (Req 12.15, 12.16, P1). Pure: no UI, store, audio or network code.
// The file is the app's own JSON format. It holds the whole Project document, so nothing is lost
// (unlike a MIDI file). Import rebuilds the document field by field, so unknown or extra fields in a file
// never reach the store or the server, and every value is checked before anything is used.
import { safeFileStem } from './fileName';
import type { DrumLane, ProjectDocument, ScaleId, Track, TrackType } from './types';
import { validateDocument } from './validation';

/** Marks a file as a Loopmate project. */
export const PROJECT_FILE_APP = 'loopmate';
/** Version of the file wrapper. */
export const PROJECT_FILE_VERSION = 1;
/** Newest document schema this build can read. A test keeps it equal to the store's SCHEMA_VERSION. */
export const SUPPORTED_DOCUMENT_VERSION = 1;
/** Files larger than this are refused before they are parsed. */
export const MAX_PROJECT_FILE_BYTES = 5 * 1024 * 1024;

export interface ProjectFile {
  app: typeof PROJECT_FILE_APP;
  fileVersion: number;
  exportedAt: string;
  name: string;
  document: ProjectDocument;
}

export type ParseResult =
  | { ok: true; name: string; document: ProjectDocument }
  | { ok: false; message: string; field?: string };

/** The JSON text for a project file. */
export function serializeProject(name: string, document: ProjectDocument, now: Date = new Date()): string {
  const file: ProjectFile = {
    app: PROJECT_FILE_APP,
    fileVersion: PROJECT_FILE_VERSION,
    exportedAt: now.toISOString(),
    name,
    document,
  };
  return JSON.stringify(file, null, 2);
}

/** A safe download name, for example "Night drive.loopmate.json". */
export const projectFileName = (projectName: string): string => `${safeFileStem(projectName, 'loopmate-project')}.loopmate.json`;

// ---- Parsing ------------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const bad = (message: string, field?: string): { ok: false; message: string; field?: string } =>
  field === undefined ? { ok: false, message } : { ok: false, message, field };

const SCALES: readonly ScaleId[] = ['major', 'natural_minor'];
const TRACK_TYPES: readonly TrackType[] = ['drums', 'bass', 'chords', 'melody', 'lead'];
const LANES: readonly DrumLane[] = ['kick', 'snare', 'closed_hat', 'open_hat'];
const MAX_ID_LENGTH = 200;
const MAX_VOICE_LENGTH = 50;

type Built<T> = { ok: true; value: T } | { ok: false; message: string; field?: string };
const ok = <T>(value: T): Built<T> => ({ ok: true, value });

function buildTrack(raw: unknown, index: number): Built<Track> {
  const at = `tracks[${index}]`;
  if (!isRecord(raw)) return bad(`Track ${index + 1} is not valid.`, at);
  const { id, name, type, voicePreset, mixer, notes, drumPattern } = raw;

  if (typeof id !== 'string' || id.length < 1 || id.length > MAX_ID_LENGTH) return bad(`Track ${index + 1} has no valid id.`, `${at}.id`);
  if (typeof name !== 'string') return bad(`Track ${index + 1} has no name.`, `${at}.name`);
  if (typeof type !== 'string' || !TRACK_TYPES.includes(type as TrackType)) return bad(`Track ${index + 1} has an unknown type.`, `${at}.type`);
  if (typeof voicePreset !== 'string' || voicePreset.length > MAX_VOICE_LENGTH) return bad(`Track ${index + 1} has no valid sound setting.`, `${at}.voicePreset`);
  if (!isRecord(mixer)) return bad(`Track ${index + 1} has no mixer settings.`, `${at}.mixer`);
  const { volume, mute, solo } = mixer;
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) {
    return bad(`Track ${index + 1} volume must be a number from 0 to 1.`, `${at}.mixer.volume`);
  }
  if (typeof mute !== 'boolean' || typeof solo !== 'boolean') return bad(`Track ${index + 1} mute and solo must be on or off.`, `${at}.mixer`);
  if (!Array.isArray(notes)) return bad(`Track ${index + 1} has no list of notes.`, `${at}.notes`);

  const track: Track = {
    id,
    name,
    type: type as TrackType,
    voicePreset,
    mixer: { volume, mute, solo },
    notes: [],
  };

  for (let n = 0; n < notes.length; n++) {
    const note: unknown = notes[n];
    const np = `${at}.notes[${n}]`;
    if (!isRecord(note)) return bad(`Note ${n + 1} of track ${index + 1} is not valid.`, np);
    if (typeof note.id !== 'string' || note.id.length < 1 || note.id.length > MAX_ID_LENGTH) {
      return bad(`Note ${n + 1} of track ${index + 1} has no valid id.`, `${np}.id`);
    }
    for (const key of ['pitch', 'startTick', 'durationTick', 'velocity'] as const) {
      if (!isInt(note[key])) return bad(`Note ${n + 1} of track ${index + 1} needs a whole number for ${key}.`, `${np}.${key}`);
    }
    track.notes.push({
      id: note.id,
      pitch: note.pitch as number,
      startTick: note.startTick as number,
      durationTick: note.durationTick as number,
      velocity: note.velocity as number,
    });
  }

  if (track.type === 'drums') {
    if (track.notes.length > 0) return bad(`Drum track ${index + 1} cannot hold notes.`, `${at}.notes`);
    if (!isRecord(drumPattern)) return bad(`Drum track ${index + 1} has no drum pattern.`, `${at}.drumPattern`);
    const { stepCount, steps } = drumPattern;
    if (stepCount !== 16 && stepCount !== 32) return bad(`Drum track ${index + 1} must have 16 or 32 steps.`, `${at}.drumPattern.stepCount`);
    if (!isRecord(steps)) return bad(`Drum track ${index + 1} has no steps.`, `${at}.drumPattern.steps`);
    const built = {} as Record<DrumLane, boolean[]>;
    for (const lane of LANES) {
      const row = steps[lane];
      if (!Array.isArray(row) || row.length !== stepCount || !row.every((v) => typeof v === 'boolean')) {
        return bad(`Drum lane "${lane}" of track ${index + 1} must be ${stepCount} on/off values.`, `${at}.drumPattern.steps.${lane}`);
      }
      built[lane] = [...(row as boolean[])];
    }
    track.drumPattern = { stepCount, steps: built };
  }
  return ok(track);
}

function buildDocument(raw: unknown): Built<ProjectDocument> {
  if (!isRecord(raw)) return bad('The project inside the file is not valid.', 'document');
  const version = raw.schemaVersion;
  if (!isInt(version) || version < 1) return bad('The project has no valid version number.', 'document.schemaVersion');
  if (version > SUPPORTED_DOCUMENT_VERSION) {
    return bad('This file was saved by a newer version of the app. Please reload the page to update.', 'document.schemaVersion');
  }
  const { settings, tracks } = raw;
  if (!isRecord(settings)) return bad('The project has no settings.', 'document.settings');
  if (!Array.isArray(tracks)) return bad('The project has no list of tracks.', 'document.tracks');

  const { bpm, key, scale, loop } = settings;
  if (!isInt(bpm)) return bad('Tempo must be a whole number.', 'document.settings.bpm');
  if (!isInt(key) || key < 0 || key > 11) return bad('The key must be a whole number from 0 to 11.', 'document.settings.key');
  if (typeof scale !== 'string' || !SCALES.includes(scale as ScaleId)) return bad('The scale must be major or natural minor.', 'document.settings.scale');
  if (!isRecord(loop) || !isInt(loop.bars) || loop.bars < 1 || loop.bars > 8 || typeof loop.enabled !== 'boolean') {
    return bad('The loop length must be a whole number of bars from 1 to 8.', 'document.settings.loop');
  }

  const built: Track[] = [];
  for (let i = 0; i < tracks.length; i++) {
    const track = buildTrack(tracks[i], i);
    if (!track.ok) return track;
    built.push(track.value);
  }
  return ok({
    schemaVersion: version,
    settings: { bpm, key: key as ProjectDocument['settings']['key'], scale: scale as ScaleId, loop: { bars: loop.bars, enabled: loop.enabled } },
    tracks: built,
  });
}

/**
 * Reads the text of a project file. Never throws and never returns a partly valid project:
 * either a clean document that passed every project rule, or a message that names the problem.
 * `fallbackName` is used when the file has no usable name.
 */
export function parseProjectFile(text: string, fallbackName = 'Imported project'): ParseResult {
  if (typeof text !== 'string' || text.length > MAX_PROJECT_FILE_BYTES) {
    return bad(`This file is too large. Project files can be up to ${MAX_PROJECT_FILE_BYTES / (1024 * 1024)} MB.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad('This file is not valid JSON, so it cannot be a project file.');
  }
  if (!isRecord(raw) || raw.app !== PROJECT_FILE_APP) return bad('This file is not a Loopmate project file.');
  if (!isInt(raw.fileVersion) || raw.fileVersion < 1) return bad('This file has no valid file version.', 'fileVersion');
  if (raw.fileVersion > PROJECT_FILE_VERSION) {
    return bad('This file was saved by a newer version of the app. Please reload the page to update.', 'fileVersion');
  }

  const built = buildDocument(raw.document);
  if (!built.ok) return built;
  let problem;
  try {
    problem = validateDocument(built.value);
  } catch {
    return bad('The project inside the file has a malformed structure.', 'document');
  }
  if (problem) return bad(problem.message, problem.field === undefined ? undefined : `document.${problem.field}`);

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  return { ok: true, name: name.length >= 1 && name.length <= 100 ? name : fallbackName.slice(0, 100), document: built.value };
}
