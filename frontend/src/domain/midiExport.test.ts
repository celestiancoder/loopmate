// MIDI export (Req 13, P1). Property 31: exporting to MIDI and parsing the file gives back the same song.
// **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5**
// The reader below is written for the tests only. It reads format 1 files with 480 ticks per quarter note.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DRUM_CHANNEL,
  DRUM_NOTE_NUMBERS,
  exportMidi,
  midiFileName,
  NOTHING_TO_EXPORT,
  vlq,
} from './midiExport';
import { barTicks, PPQ, stepTicks } from './ticks';
import type { DrumLane, Note, ProjectDocument, Track, TrackType } from './types';

// ---- A small MIDI reader ----

interface ParsedNote {
  pitch: number;
  start: number;
  duration: number;
  velocity: number;
  channel: number;
}
interface ParsedTrack {
  name: string;
  notes: ParsedNote[];
  tempo: number | null;
  timeSignature: number[] | null;
  endOfTrack: boolean;
}
interface ParsedFile {
  format: number;
  division: number;
  tracks: ParsedTrack[];
}

function parseMidi(bytes: Uint8Array): ParsedFile {
  let pos = 0;
  const u8 = () => bytes[pos++] as number;
  const u16 = () => (u8() << 8) | u8();
  const u32 = () => ((u8() << 24) | (u8() << 16) | (u8() << 8) | u8()) >>> 0;
  const tag = () => String.fromCharCode(u8(), u8(), u8(), u8());
  const varLen = () => {
    let v = 0;
    for (;;) {
      const b = u8();
      v = (v << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) return v;
    }
  };

  expect(tag()).toBe('MThd');
  expect(u32()).toBe(6);
  const format = u16();
  const count = u16();
  const division = u16();
  const tracks: ParsedTrack[] = [];
  for (let t = 0; t < count; t++) {
    expect(tag()).toBe('MTrk');
    const length = u32();
    const end = pos + length;
    const track: ParsedTrack = { name: '', notes: [], tempo: null, timeSignature: null, endOfTrack: false };
    // Open notes per channel and pitch, first in first out.
    const open = new Map<string, { start: number; velocity: number }[]>();
    let tick = 0;
    let running = 0;
    while (pos < end) {
      tick += varLen();
      let status = bytes[pos] as number;
      if (status & 0x80) pos++;
      else status = running;
      if (status === 0xff) {
        const type = u8();
        const len = varLen();
        const data = Array.from(bytes.slice(pos, pos + len));
        pos += len;
        if (type === 0x03) track.name = new TextDecoder().decode(Uint8Array.from(data));
        if (type === 0x51) track.tempo = (data[0]! << 16) | (data[1]! << 8) | data[2]!;
        if (type === 0x58) track.timeSignature = data;
        if (type === 0x2f) track.endOfTrack = true;
        continue;
      }
      running = status;
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      if (kind === 0xc0 || kind === 0xd0) {
        u8();
        continue;
      }
      const a = u8();
      const b = u8();
      const key = `${channel}:${a}`;
      if (kind === 0x90 && b > 0) {
        const list = open.get(key) ?? [];
        list.push({ start: tick, velocity: b });
        open.set(key, list);
      } else if (kind === 0x80 || kind === 0x90) {
        const started = open.get(key)?.shift();
        if (started) {
          track.notes.push({ pitch: a, start: started.start, duration: tick - started.start, velocity: started.velocity, channel });
        }
      }
    }
    expect(pos).toBe(end);
    expect([...open.values()].every((l) => l.length === 0)).toBe(true); // no note left hanging
    tracks.push(track);
  }
  expect(pos).toBe(bytes.length);
  return { format, division, tracks };
}

// ---- Fixtures ----

const emptyDrums = () => ({
  kick: Array<boolean>(16).fill(false),
  snare: Array<boolean>(16).fill(false),
  closed_hat: Array<boolean>(16).fill(false),
  open_hat: Array<boolean>(16).fill(false),
});

let counter = 0;
const note = (pitch: number, startTick: number, durationTick = 240, velocity = 100): Note => ({
  id: `n${counter++}`,
  pitch,
  startTick,
  durationTick,
  velocity,
});

const track = (type: TrackType, over: Partial<Track> = {}): Track => ({
  id: `t${counter++}`,
  name: type,
  type,
  voicePreset: 'default',
  mixer: { volume: 0.8, mute: false, solo: false },
  notes: [],
  ...(type === 'drums' ? { drumPattern: { stepCount: 16 as const, steps: emptyDrums() } } : {}),
  ...over,
});

const project = (tracks: Track[], bpm = 120, bars = 4): ProjectDocument => ({
  schemaVersion: 1,
  settings: { bpm, key: 0, scale: 'major', loop: { bars, enabled: true } },
  tracks,
});

const bytesOf = (doc: ProjectDocument): Uint8Array => {
  const r = exportMidi(doc);
  expect(r.ok).toBe(true);
  return (r as { ok: true; bytes: Uint8Array }).bytes;
};

// ---- Example tests ----

describe('exportMidi: file structure (Req 13.1)', () => {
  it('writes a format 1 file with 480 ticks per quarter note and one MIDI track per Studio Track', () => {
    const doc = project([track('drums', { drumPattern: { stepCount: 16, steps: { ...emptyDrums(), kick: Array.from({ length: 16 }, (_, i) => i % 4 === 0) } } }), track('bass', { notes: [note(40, 0)] }), track('chords'), track('melody')]);
    const file = parseMidi(bytesOf(doc));
    expect(file.format).toBe(1);
    expect(file.division).toBe(PPQ);
    expect(file.tracks).toHaveLength(4);
    expect(file.tracks.every((t) => t.endOfTrack)).toBe(true);
  });

  it('puts the tempo and the 4/4 time signature in the first track', () => {
    const doc = project([track('bass', { name: 'My bass', notes: [note(40, 0)] }), track('chords')], 100);
    const [first, second] = parseMidi(bytesOf(doc)).tracks;
    expect(first!.tempo).toBe(600_000); // microseconds per quarter note at 100 BPM
    expect(first!.timeSignature).toEqual([4, 2, 24, 8]);
    expect(second!.tempo).toBeNull();
    expect(first!.name).toBe('My bass');
  });

  it('rounds the tempo for BPM values that do not divide evenly', () => {
    const [first] = parseMidi(bytesOf(project([track('bass', { notes: [note(40, 0)] })], 113))).tracks;
    expect(first!.tempo).toBe(Math.round(60_000_000 / 113));
  });

  it('keeps the track name as plain text, without control characters and at most 50 characters', () => {
    const doc = project([track('bass', { name: 'Bass\n\u0000<b>x</b>'.padEnd(60, 'z'), notes: [note(40, 0)] })]);
    const name = parseMidi(bytesOf(doc)).tracks[0]!.name;
    expect(Array.from(name).every((c) => c.charCodeAt(0) >= 32)).toBe(true);
    expect(Array.from(name).length).toBeLessThanOrEqual(50);
    expect(name).toContain('<b>x</b>'); // text, not interpreted
  });
});

describe('exportMidi: drums (Req 13.2)', () => {
  it('writes each active step on channel 10 with the General MIDI numbers, repeated over the loop', () => {
    const steps = emptyDrums();
    steps.kick[0] = true;
    steps.snare[4] = true;
    steps.closed_hat[2] = true;
    steps.open_hat[15] = true;
    const doc = project([track('drums', { drumPattern: { stepCount: 16, steps } })], 120, 2);
    const notes = parseMidi(bytesOf(doc)).tracks[0]!.notes;
    expect(notes).toHaveLength(8); // 4 steps in each of 2 bars
    expect(notes.every((n) => n.channel === DRUM_CHANNEL && n.channel + 1 === 10)).toBe(true);
    const at = (pitch: number) => notes.filter((n) => n.pitch === pitch).map((n) => n.start).sort((a, b) => a - b);
    expect(at(36)).toEqual([0, barTicks]);
    expect(at(38)).toEqual([4 * stepTicks, barTicks + 4 * stepTicks]);
    expect(at(42)).toEqual([2 * stepTicks, barTicks + 2 * stepTicks]);
    expect(at(46)).toEqual([15 * stepTicks, barTicks + 15 * stepTicks]);
    expect(DRUM_NOTE_NUMBERS).toEqual({ kick: 36, snare: 38, closed_hat: 42, open_hat: 46 });
    expect(notes.every((n) => n.duration === stepTicks)).toBe(true);
  });

  it('plays a 32-step pattern across two bars and cuts it at the end of the loop', () => {
    const long = { kick: Array<boolean>(32).fill(false), snare: Array<boolean>(32).fill(false), closed_hat: Array<boolean>(32).fill(false), open_hat: Array<boolean>(32).fill(false) };
    long.kick[0] = true;
    long.snare[20] = true; // second bar
    const twoBars = parseMidi(bytesOf(project([track('drums', { drumPattern: { stepCount: 32, steps: long } })], 120, 4))).tracks[0]!.notes;
    expect(twoBars.filter((n) => n.pitch === 36).map((n) => n.start)).toEqual([0, 2 * barTicks]);
    expect(twoBars.filter((n) => n.pitch === 38).map((n) => n.start)).toEqual([20 * stepTicks, 2 * barTicks + 20 * stepTicks]);
    // A one-bar loop only holds the first 16 steps, so only the kick is written.
    const oneBar = parseMidi(bytesOf(project([track('drums', { drumPattern: { stepCount: 32, steps: long } })], 120, 1))).tracks[0]!.notes;
    expect(oneBar.map((n) => n.pitch)).toEqual([36]);
  });

  it('writes non-drum notes on other channels, never channel 10', () => {
    const tracks = Array.from({ length: 16 }, (_, i) => track(i === 0 ? 'drums' : 'bass', i === 0 ? {} : { notes: [note(40 + i, 0)] }));
    tracks[0]!.drumPattern!.steps.kick[0] = true;
    const file = parseMidi(bytesOf(project(tracks)));
    expect(file.tracks).toHaveLength(16);
    const channels = file.tracks.slice(1).flatMap((t) => t.notes.map((n) => n.channel));
    expect(channels).not.toContain(DRUM_CHANNEL);
    expect(new Set(channels).size).toBe(15);
  });
});

describe('exportMidi: notes (Req 13.3)', () => {
  it('copies pitch, start, length and velocity unchanged', () => {
    const notes = [note(60, 0, 480, 90), note(64, 480, 960, 1), note(67, 1920, 120, 127)];
    const parsed = parseMidi(bytesOf(project([track('chords', { notes })]))).tracks[0]!.notes;
    const sorted = [...parsed].sort((a, b) => a.start - b.start);
    expect(sorted.map((n) => [n.pitch, n.start, n.duration, n.velocity])).toEqual([
      [60, 0, 480, 90],
      [64, 480, 960, 1],
      [67, 1920, 120, 127],
    ]);
  });

  it('includes muted tracks and ignores volume', () => {
    const t = track('bass', { notes: [note(40, 0)], mixer: { volume: 0, mute: true, solo: false } });
    expect(parseMidi(bytesOf(project([t]))).tracks[0]!.notes).toHaveLength(1);
  });

  it('ends a note where a later note of the same pitch starts, because MIDI cannot hold both', () => {
    const notes = [note(60, 0, 960), note(60, 480, 480)];
    const parsed = parseMidi(bytesOf(project([track('melody', { notes })]))).tracks[0]!.notes.sort((a, b) => a.start - b.start);
    expect(parsed.map((n) => [n.start, n.duration])).toEqual([[0, 480], [480, 480]]);
  });

  it('drops a note that is cut to nothing by an identical later note, and keeps notes that touch', () => {
    const same = parseMidi(bytesOf(project([track('melody', { notes: [note(60, 0, 480, 50), note(60, 0, 480, 99)] })]))).tracks[0]!.notes;
    expect(same.map((n) => n.velocity)).toEqual([99]);
    const touching = parseMidi(bytesOf(project([track('melody', { notes: [note(60, 0, 480), note(60, 480, 480)] })]))).tracks[0]!.notes;
    expect(touching).toHaveLength(2);
  });
});

describe('exportMidi: nothing to export and failures (Req 13.4, 13.5)', () => {
  it('returns no bytes for a project without notes or drum steps', () => {
    const r = exportMidi(project([track('drums'), track('bass'), track('chords'), track('melody')]));
    expect(r).toEqual({ ok: false, reason: 'empty', message: NOTHING_TO_EXPORT });
  });

  it('counts a drum step that lies outside the loop as nothing', () => {
    const steps = { kick: Array<boolean>(32).fill(false), snare: Array<boolean>(32).fill(false), closed_hat: Array<boolean>(32).fill(false), open_hat: Array<boolean>(32).fill(false) };
    steps.kick[20] = true;
    const r = exportMidi(project([track('drums', { drumPattern: { stepCount: 32, steps } })], 120, 1));
    expect(r.ok).toBe(false);
  });

  it('reports a failure with no bytes instead of throwing', () => {
    const broken = { schemaVersion: 1, settings: null, tracks: [] } as unknown as ProjectDocument;
    const r = exportMidi(broken);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty('bytes');
    expect((r as { reason: string }).reason).toBe('failed');
  });

  it('does not change the project it reads', () => {
    const doc = project([track('bass', { notes: [note(40, 0)] })]);
    const copy = structuredClone(doc);
    exportMidi(doc);
    expect(doc).toEqual(copy);
  });
});

describe('vlq and file names', () => {
  it('encodes variable-length numbers as in the MIDI standard', () => {
    expect(vlq(0)).toEqual([0x00]);
    expect(vlq(0x7f)).toEqual([0x7f]);
    expect(vlq(0x80)).toEqual([0x81, 0x00]);
    expect(vlq(0x2000)).toEqual([0xc0, 0x00]);
    expect(vlq(0x3fff)).toEqual([0xff, 0x7f]);
    expect(vlq(0x0fffffff)).toEqual([0xff, 0xff, 0xff, 0x7f]);
    expect(() => vlq(-1)).toThrow();
    expect(() => vlq(1.5)).toThrow();
  });

  it('makes a safe file name', () => {
    expect(midiFileName('Night drive')).toBe('Night drive.mid');
    expect(midiFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('abcdefghij.mid');
    expect(midiFileName('   ')).toBe('loopmate-song.mid');
    expect(midiFileName('..hidden')).toBe('hidden.mid');
    expect(midiFileName('x'.repeat(200)).length).toBe(80 + '.mid'.length);
  });
});

describe('exportMidi: size (Req 13.1)', () => {
  it('exports 16 tracks with 10,000 notes well inside 5 seconds', () => {
    const tracks = Array.from({ length: 16 }, (_, i) => track('melody', { name: `T${i}`, notes: Array.from({ length: 625 }, (_, k) => note(30 + (k % 60), k * 12, 12, 1 + (k % 127))) }));
    const started = performance.now();
    const r = exportMidi(project(tracks, 120, 8));
    expect(performance.now() - started).toBeLessThan(5000);
    expect(r.ok).toBe(true);
    const file = parseMidi((r as { ok: true; bytes: Uint8Array }).bytes);
    expect(file.tracks.reduce((n, t) => n + t.notes.length, 0)).toBeGreaterThan(0);
  });
});

// ---- Property 31 ----

const LANES: readonly DrumLane[] = ['kick', 'snare', 'closed_hat', 'open_hat'];
const TYPES: readonly Exclude<TrackType, 'drums'>[] = ['bass', 'chords', 'melody', 'lead'];

/** Notes where no two notes of one pitch overlap, which is what a MIDI file can represent. */
const notesArb = fc
  .array(
    fc.record({
      pitch: fc.integer({ min: 0, max: 127 }),
      slot: fc.integer({ min: 0, max: 60 }),
      gap: fc.integer({ min: 0, max: 3 }),
      length: fc.integer({ min: 1, max: 4 }),
      velocity: fc.integer({ min: 1, max: 127 }),
    }),
    { maxLength: 25 },
  )
  .map((raw) => {
    const lastEnd = new Map<number, number>();
    const out: Note[] = [];
    for (const r of raw.sort((a, b) => a.slot - b.slot)) {
      const start = Math.max(r.slot * 120, lastEnd.get(r.pitch) ?? 0) + r.gap * 7;
      const duration = r.length * 120 + (r.gap % 2);
      lastEnd.set(r.pitch, start + duration);
      out.push(note(r.pitch, start, duration, r.velocity));
    }
    return out;
  });

const drumsArb = fc.array(fc.array(fc.boolean(), { minLength: 16, maxLength: 16 }), { minLength: 4, maxLength: 4 });

const projectArb = fc
  .record({
    bpm: fc.integer({ min: 40, max: 240 }),
    bars: fc.integer({ min: 1, max: 8 }),
    drums: fc.option(drumsArb, { nil: null }),
    others: fc.array(fc.record({ type: fc.constantFrom(...TYPES), notes: notesArb }), { minLength: 0, maxLength: 6 }),
  })
  .map(({ bpm, bars, drums, others }) => {
    const tracks: Track[] = [];
    if (drums) {
      const steps = emptyDrums();
      LANES.forEach((lane, i) => (steps[lane] = drums[i]!));
      tracks.push(track('drums', { drumPattern: { stepCount: 16, steps } }));
    }
    for (const o of others) tracks.push(track(o.type, { notes: o.notes }));
    return project(tracks.length > 0 ? tracks : [track('bass')], bpm, bars);
  });

describe('Property 31: MIDI export round trip', () => {
  it('parsing the file gives the same pitches, velocities, starts and lengths, and drums on channel 10', () => {
    fc.assert(
      fc.property(projectArb, (doc) => {
        const result = exportMidi(doc);
        const expectedNotes = doc.tracks.reduce((n, t) => n + t.notes.length, 0);
        const hasDrumHit = doc.tracks.some((t) => t.drumPattern && LANES.some((l) => t.drumPattern!.steps[l].some(Boolean)));
        if (expectedNotes === 0 && !hasDrumHit) {
          expect(result.ok).toBe(false);
          return;
        }
        expect(result.ok).toBe(true);
        const file = parseMidi((result as { ok: true; bytes: Uint8Array }).bytes);
        expect(file.tracks).toHaveLength(doc.tracks.length);
        expect(file.division).toBe(480);
        expect(file.tracks[0]!.tempo).toBe(Math.round(60_000_000 / doc.settings.bpm));
        expect(file.tracks[0]!.timeSignature).toEqual([4, 2, 24, 8]);

        doc.tracks.forEach((t, i) => {
          const parsed = file.tracks[i]!.notes;
          if (t.type === 'drums') {
            const total = (doc.settings.loop.bars * barTicks) / stepTicks;
            const expected: [number, number][] = [];
            for (let s = 0; s < total; s++) {
              for (const lane of LANES) if (t.drumPattern!.steps[lane][s % 16]) expected.push([DRUM_NOTE_NUMBERS[lane], s * stepTicks]);
            }
            expect(parsed.every((n) => n.channel === 9 && n.velocity >= 1 && n.velocity <= 127)).toBe(true);
            expect(parsed.map((n) => [n.pitch, n.start]).sort((a, b) => a[1]! - b[1]! || a[0]! - b[0]!)).toEqual(
              expected.sort((a, b) => a[1] - b[1] || a[0] - b[0]),
            );
            return;
          }
          const key = (n: { pitch: number; start: number; duration: number; velocity: number }) => `${n.start}:${n.pitch}:${n.duration}:${n.velocity}`;
          const expected = t.notes.map((n) => key({ pitch: n.pitch, start: n.startTick, duration: n.durationTick, velocity: n.velocity })).sort();
          expect(parsed.every((n) => n.channel !== 9)).toBe(true);
          // Pitch and velocity are identical. Start and length are exact (at most 1 tick apart is allowed).
          expect(parsed.map(key).sort()).toEqual(expected);
        });
      }),
      { numRuns: 150 },
    );
  });
});
