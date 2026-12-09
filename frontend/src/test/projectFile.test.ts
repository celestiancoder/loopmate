// Project file export and import (Req 12.15, 12.16, P1).
// Round trip: exporting then importing gives the same Project, and a bad file is refused with a message.
// **Validates: Requirements 12.15, 12.16**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_SCHEMA_VERSION } from '../api/storageAdapter';
import { SCHEMA_VERSION, createDefaultDocument } from '../store/projectStore';
import { createDemoDocument } from '../domain/demoProject';
import {
  MAX_PROJECT_FILE_BYTES,
  parseProjectFile,
  PROJECT_FILE_APP,
  projectFileName,
  serializeProject,
  SUPPORTED_DOCUMENT_VERSION,
} from '../domain/projectFile';
import type { DrumLane, Note, ProjectDocument, Track, TrackType } from '../domain/types';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const fileOf = (doc: unknown, over: Record<string, unknown> = {}): string =>
  JSON.stringify({ app: PROJECT_FILE_APP, fileVersion: 1, name: 'Song', document: doc, ...over });
const failure = (text: string) => {
  const r = parseProjectFile(text);
  expect(r.ok).toBe(false);
  return r as { ok: false; message: string; field?: string };
};

describe('constants', () => {
  it('the file reader supports the same document version as the store and the server adapter', () => {
    expect(SUPPORTED_DOCUMENT_VERSION).toBe(SCHEMA_VERSION);
    expect(SUPPORTED_DOCUMENT_VERSION).toBe(SUPPORTED_SCHEMA_VERSION);
  });
});

describe('serializeProject and parseProjectFile', () => {
  it('writes readable JSON that names the app and the project', () => {
    const text = serializeProject('Night drive', createDefaultDocument(), new Date('2026-12-09T10:00:00Z'));
    const parsed = JSON.parse(text);
    expect(parsed).toMatchObject({ app: 'loopmate', fileVersion: 1, name: 'Night drive', exportedAt: '2026-12-09T10:00:00.000Z' });
    expect(text).toContain('\n'); // indented, so a person can read it
  });

  it('round trips the default project and the demo project exactly', () => {
    for (const doc of [createDefaultDocument(), createDemoDocument()]) {
      const r = parseProjectFile(serializeProject('Song', doc));
      expect(r).toEqual({ ok: true, name: 'Song', document: doc });
    }
  });

  it('uses the fallback name when the file has none or an unusable one', () => {
    const doc = createDefaultDocument();
    for (const name of [undefined, '', '   ', 5, 'x'.repeat(101)]) {
      const r = parseProjectFile(fileOf(doc, { name }), 'From file name');
      expect(r).toMatchObject({ ok: true, name: 'From file name' });
    }
    expect(parseProjectFile(fileOf(doc, { name: '  Trimmed  ' }))).toMatchObject({ name: 'Trimmed' });
  });

  it('drops unknown fields everywhere, so nothing extra reaches the store or the server', () => {
    const original = createDefaultDocument();
    const doc = clone(original) as ProjectDocument & Record<string, unknown>;
    doc.hacked = true;
    (doc.settings as unknown as Record<string, unknown>).extra = 1;
    (doc.tracks[0] as unknown as Record<string, unknown>).extra = 'x';
    (doc.tracks[0]!.mixer as unknown as Record<string, unknown>).extra = 'x';
    const r = parseProjectFile(fileOf(doc, { extraTop: 1 }));
    expect(r.ok).toBe(true);
    expect((r as { document: ProjectDocument }).document).toEqual(original);
  });

  it('does not change or keep the parsed input', () => {
    const doc = clone(createDemoDocument());
    const text = fileOf(doc);
    const first = parseProjectFile(text) as { ok: true; document: ProjectDocument };
    const second = parseProjectFile(text) as { ok: true; document: ProjectDocument };
    expect(first.document).toEqual(second.document);
    expect(first.document).not.toBe(second.document);
  });
});

describe('refusing a bad file (Req 12.16)', () => {
  it('rejects text that is not JSON, and JSON that is not a project file', () => {
    expect(failure('not json at all').message).toMatch(/not valid JSON/);
    expect(failure('').message).toMatch(/not valid JSON/);
    expect(failure('[1,2,3]').message).toMatch(/not a Loopmate project file/);
    expect(failure('null').message).toMatch(/not a Loopmate project file/);
    expect(failure(JSON.stringify({ app: 'other', fileVersion: 1, document: {} })).message).toMatch(/not a Loopmate project file/);
    expect(failure(JSON.stringify(createDefaultDocument())).message).toMatch(/not a Loopmate project file/); // a bare document
  });

  it('rejects a file that is too large before parsing it', () => {
    const huge = ' '.repeat(MAX_PROJECT_FILE_BYTES + 1);
    expect(failure(huge).message).toMatch(/too large/);
  });

  it('rejects a newer file version and a newer document version, with a clear message', () => {
    const doc = createDefaultDocument();
    expect(failure(fileOf(doc, { fileVersion: 2 })).message).toMatch(/newer version/);
    expect(failure(fileOf({ ...doc, schemaVersion: 2 })).message).toMatch(/newer version/);
    expect(failure(fileOf(doc, { fileVersion: 0 })).field).toBe('fileVersion');
    expect(failure(fileOf({ ...doc, schemaVersion: 'x' })).field).toBe('document.schemaVersion');
  });

  it('names the field of the first problem', () => {
    const base = (): ProjectDocument => clone(createDefaultDocument());
    const cases: [string, (d: ProjectDocument) => void][] = [
      ['document.settings.bpm', (d) => (d.settings.bpm = 500)],
      ['document.settings.bpm', (d) => (d.settings.bpm = 120.5)],
      ['document.settings.key', (d) => (d.settings.key = 12 as never)],
      ['document.settings.scale', (d) => (d.settings.scale = 'dorian' as never)],
      ['document.settings.loop', (d) => (d.settings.loop.bars = 9)],
      ['document.tracks', (d) => (d.tracks = [])],
      ['tracks[0].id', (d) => (d.tracks[0]!.id = '' as never)],
      ['tracks[0].name', (d) => (d.tracks[0]!.name = 5 as never)],
      ['document.tracks[0].name', (d) => (d.tracks[0]!.name = '')],
      ['tracks[0].type', (d) => (d.tracks[0]!.type = 'piano' as never)],
      ['tracks[1].mixer.volume', (d) => (d.tracks[1]!.mixer.volume = 2)],
      ['tracks[1].mixer', (d) => (d.tracks[1]!.mixer.mute = 'yes' as never)],
      ['tracks[0].drumPattern.stepCount', (d) => (d.tracks[0]!.drumPattern!.stepCount = 24 as never)],
      ['tracks[0].drumPattern.steps.kick', (d) => (d.tracks[0]!.drumPattern!.steps.kick = [true])],
      ['tracks[0].drumPattern', (d) => delete d.tracks[0]!.drumPattern],
    ];
    for (const [field, mutate] of cases) {
      const doc = base();
      mutate(doc);
      const r = failure(fileOf(doc));
      expect(r.field, field).toContain(field);
      expect(r.message.length).toBeGreaterThan(0);
    }
  });

  it('rejects invalid notes: bad ranges, text numbers, duplicate ids, and notes on a drum track', () => {
    const noteDoc = (note: unknown) => {
      const d = clone(createDefaultDocument());
      (d.tracks[1]!.notes as unknown[]).push(note);
      return d;
    };
    const good = { id: 'n1', pitch: 60, startTick: 0, durationTick: 120, velocity: 100 };
    expect(parseProjectFile(fileOf(noteDoc(good))).ok).toBe(true);
    for (const bad of [
      { ...good, pitch: 128 },
      { ...good, pitch: -1 },
      { ...good, startTick: -5 },
      { ...good, durationTick: 0 },
      { ...good, velocity: 0 },
      { ...good, velocity: 128 },
      { ...good, pitch: '60' },
      { ...good, pitch: 60.5 },
      { ...good, id: 7 },
      { ...good, id: '' },
      'note',
      null,
    ]) {
      const r = failure(fileOf(noteDoc(bad)));
      expect(r.field).toMatch(/notes\[0\]/);
    }
    const dup = noteDoc(good);
    (dup.tracks[1]!.notes as unknown[]).push({ ...good });
    expect(failure(fileOf(dup)).message).toMatch(/more than once/);
    const onDrums = clone(createDefaultDocument());
    (onDrums.tracks[0]!.notes as unknown[]).push(good);
    expect(failure(fileOf(onDrums)).message).toMatch(/cannot hold notes/);
  });

  it('rejects more than 16 tracks, duplicate track ids and a track that is not an object', () => {
    const doc = clone(createDefaultDocument());
    const many = { ...doc, tracks: Array.from({ length: 17 }, (_, i) => ({ ...clone(doc.tracks[1]!), id: `t${i}` })) };
    expect(failure(fileOf(many)).message).toMatch(/1 to 16 tracks/);
    const dup = { ...doc, tracks: [doc.tracks[1]!, { ...doc.tracks[2]!, id: doc.tracks[1]!.id }] };
    expect(failure(fileOf(dup)).message).toMatch(/more than once/);
    expect(failure(fileOf({ ...doc, tracks: [null] })).field).toBe('tracks[0]');
    expect(failure(fileOf({ ...doc, tracks: 'x' })).field).toBe('document.tracks');
    expect(failure(fileOf({ ...doc, settings: null })).field).toBe('document.settings');
    expect(failure(fileOf('nope')).field).toBe('document');
  });

  it('never throws, whatever the input', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.jsonValue().map((v) => JSON.stringify({ app: 'loopmate', fileVersion: 1, document: v }))), (text) => {
        expect(() => parseProjectFile(text)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe('file names', () => {
  it('makes a safe name that ends in .loopmate.json', () => {
    expect(projectFileName('Night drive')).toBe('Night drive.loopmate.json');
    expect(projectFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('abcdefghij.loopmate.json');
    expect(projectFileName('  ')).toBe('loopmate-project.loopmate.json');
    expect(projectFileName('..secret')).toBe('secret.loopmate.json');
  });
});

// ---- Round trip property ----

const LANES: readonly DrumLane[] = ['kick', 'snare', 'closed_hat', 'open_hat'];
const TYPES: readonly Exclude<TrackType, 'drums'>[] = ['bass', 'chords', 'melody', 'lead'];
const noteArb = fc.record({
  pitch: fc.integer({ min: 0, max: 127 }),
  startTick: fc.integer({ min: 0, max: 30000 }),
  durationTick: fc.integer({ min: 1, max: 4000 }),
  velocity: fc.integer({ min: 1, max: 127 }),
});
const mixerArb = fc.record({ volume: fc.double({ min: 0, max: 1, noNaN: true }), mute: fc.boolean(), solo: fc.boolean() });

const docArb: fc.Arbitrary<ProjectDocument> = fc
  .record({
    bpm: fc.integer({ min: 40, max: 240 }),
    key: fc.integer({ min: 0, max: 11 }),
    scale: fc.constantFrom('major' as const, 'natural_minor' as const),
    bars: fc.integer({ min: 1, max: 8 }),
    enabled: fc.boolean(),
    drums: fc.option(
      fc.record({
        stepCount: fc.constantFrom(16 as const, 32 as const),
        seed: fc.array(fc.boolean(), { minLength: 32, maxLength: 32 }),
        mixer: mixerArb,
        name: fc.string({ minLength: 1, maxLength: 50 }),
      }),
      { nil: null },
    ),
    others: fc.array(
      fc.record({
        type: fc.constantFrom(...TYPES),
        name: fc.string({ minLength: 1, maxLength: 50 }),
        mixer: mixerArb,
        notes: fc.array(noteArb, { maxLength: 12 }),
      }),
      { minLength: 0, maxLength: 6 },
    ),
  })
  .filter((r) => r.drums !== null || r.others.length > 0)
  .map((r) => {
    let id = 0;
    const tracks: Track[] = [];
    if (r.drums) {
      const steps = {} as Record<DrumLane, boolean[]>;
      LANES.forEach((lane, i) => (steps[lane] = r.drums!.seed.map((b, k) => (i % 2 === 0 ? b : !b && k % 3 === 0)).slice(0, r.drums!.stepCount)));
      tracks.push({ id: `t${id++}`, name: r.drums.name, type: 'drums', voicePreset: 'default', mixer: r.drums.mixer, notes: [], drumPattern: { stepCount: r.drums.stepCount, steps } });
    }
    for (const o of r.others) {
      const notes: Note[] = o.notes.map((n) => ({ id: `n${id++}`, ...n }));
      tracks.push({ id: `t${id++}`, name: o.name, type: o.type, voicePreset: 'default', mixer: o.mixer, notes });
    }
    return { schemaVersion: 1, settings: { bpm: r.bpm, key: r.key as never, scale: r.scale, loop: { bars: r.bars, enabled: r.enabled } }, tracks };
  });

describe('Property 19 (file form): exporting then importing gives the same Project', () => {
  it('settings, tracks, notes, drum steps and mixer survive unchanged', () => {
    fc.assert(
      fc.property(docArb, fc.string({ minLength: 1, maxLength: 100 }).filter((s) => s.trim().length > 0 && s.trim() === s), (doc, name) => {
        const r = parseProjectFile(serializeProject(name, doc));
        expect(r).toEqual({ ok: true, name, document: doc });
      }),
      { numRuns: 150 },
    );
  });
});
