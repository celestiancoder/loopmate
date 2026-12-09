// MIDI export (Req 13, P1). Pure: project document in, file bytes out. No UI, audio or network code.
// Format 1, 480 ticks per quarter note (the same as the Project's ticks, so times are copied, not converted).
// One MIDI track per Studio Track. The first track also carries the tempo and the 4/4 time signature.
// Drum lane steps are written on channel 10 with General MIDI percussion numbers (Req 13.2).
import { barTicks, PPQ, stepTicks } from './ticks';
import type { DrumLane, ProjectDocument, Track, TrackType } from './types';

/** General MIDI percussion note numbers (Req 13.2). */
export const DRUM_NOTE_NUMBERS: Readonly<Record<DrumLane, number>> = {
  kick: 36,
  snare: 38,
  closed_hat: 42,
  open_hat: 46,
};
const DRUM_LANES: readonly DrumLane[] = ['kick', 'snare', 'closed_hat', 'open_hat'];

/** MIDI channel 10 is index 9 in the file. */
export const DRUM_CHANNEL = 9;
/** A drum step sounds for one 16th and is struck at this velocity. */
export const DRUM_HIT_VELOCITY = 100;
export const DRUM_HIT_TICKS = stepTicks;

/** General MIDI programs (0-based) so a DAW opens each track with a fitting sound. */
const PROGRAM: Readonly<Record<Exclude<TrackType, 'drums'>, number>> = {
  bass: 33, // electric bass (finger)
  chords: 4, // electric piano
  melody: 80, // square lead
  lead: 81, // saw lead
};

export type MidiExportResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'empty' | 'failed'; message: string };

export const NOTHING_TO_EXPORT = 'There is nothing to export yet. Add some notes or drum steps first.';
export const EXPORT_FAILED = 'Could not create the file. Your song was not changed.';

interface Event {
  tick: number;
  /** 0 = meta at the same tick, 1 = note off, 2 = note on. Off comes before on, so notes never overlap wrongly. */
  order: 0 | 1 | 2;
  bytes: number[];
}

/** MIDI variable-length number: 7 bits per byte, the high bit marks "more bytes follow". */
export function vlq(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new RangeError(`bad delta time ${value}`);
  const out = [value & 0x7f];
  let rest = value >>> 7;
  while (rest > 0) {
    out.unshift((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  return out;
}

const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));

/** Meta event: FF type length data. */
const meta = (type: number, data: number[]): number[] => [0xff, type, ...vlq(data.length), ...data];

/** The text with every control character (code below 32, or 127) replaced by the replacement. */
const replaceControls = (text: string, replacement: string): string =>
  Array.from(text, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? replacement : c)).join('');

/** Track name as UTF-8 text, without control characters, at most 50 characters (the Track name limit). */
function nameBytes(name: string): number[] {
  const clean = Array.from(replaceControls(name, ' ')).slice(0, 50).join('');
  return Array.from(new TextEncoder().encode(clean));
}

/**
 * The note-on and note-off pairs of one non-drum Track.
 * MIDI cannot hold two overlapping notes of the same pitch on one channel (the note-off would be ambiguous),
 * so an earlier note ends where a later note of the same pitch starts. A note cut to zero length is dropped.
 */
function noteEvents(track: Track, channel: number): Event[] {
  const byPitch = new Map<number, Track['notes']>();
  for (const n of track.notes) {
    const list = byPitch.get(n.pitch);
    if (list) list.push(n);
    else byPitch.set(n.pitch, [n]);
  }
  const events: Event[] = [];
  for (const [pitch, notes] of byPitch) {
    const sorted = [...notes].sort((a, b) => a.startTick - b.startTick);
    sorted.forEach((n, i) => {
      const next = sorted[i + 1];
      const end = next ? Math.min(n.startTick + n.durationTick, next.startTick) : n.startTick + n.durationTick;
      if (end <= n.startTick) return;
      events.push({ tick: n.startTick, order: 2, bytes: [0x90 | channel, pitch, n.velocity] });
      events.push({ tick: end, order: 1, bytes: [0x80 | channel, pitch, 0] });
    });
  }
  return events;
}

/** One hit per active step, over the whole loop. The pattern repeats every `stepCount` steps. */
function drumEvents(track: Track, loopBars: number): Event[] {
  const pattern = track.drumPattern;
  if (!pattern) return [];
  const totalSteps = (loopBars * barTicks) / stepTicks;
  const events: Event[] = [];
  for (let step = 0; step < totalSteps; step++) {
    for (const lane of DRUM_LANES) {
      if (!pattern.steps[lane][step % pattern.stepCount]) continue;
      const note = DRUM_NOTE_NUMBERS[lane];
      const tick = step * stepTicks;
      events.push({ tick, order: 2, bytes: [0x90 | DRUM_CHANNEL, note, DRUM_HIT_VELOCITY] });
      events.push({ tick: tick + DRUM_HIT_TICKS, order: 1, bytes: [0x80 | DRUM_CHANNEL, note, 0] });
    }
  }
  return events;
}

/** Channels for non-drum tracks: 1 to 16 except 10, in order. More tracks than channels share them. */
const channelFor = (index: number): number => {
  const free = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  return free[index % free.length] as number;
};

/** One `MTrk` chunk. Events are sorted by tick, then meta, note off, note on. */
function trackChunk(events: Event[]): number[] {
  const sorted = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.tick - b.e.tick || a.e.order - b.e.order || a.i - b.i)
    .map((x) => x.e);
  const body: number[] = [];
  let previous = 0;
  for (const e of sorted) {
    body.push(...vlq(e.tick - previous), ...e.bytes);
    previous = e.tick;
  }
  body.push(...vlq(0), ...meta(0x2f, [])); // end of track
  return [...ascii('MTrk'), ...u32(body.length), ...body];
}

/**
 * Builds a standard MIDI file (format 1) for the Project.
 * Never throws: an empty song gives `reason: 'empty'`, any other problem gives `reason: 'failed'`,
 * and in both cases no bytes are returned (Req 13.4, 13.5).
 */
export function exportMidi(doc: ProjectDocument): MidiExportResult {
  try {
    const microsPerBeat = Math.round(60_000_000 / doc.settings.bpm);
    const chunks: number[][] = [];
    let anyNote = false;
    let nonDrum = 0;

    doc.tracks.forEach((track, index) => {
      const events: Event[] = [];
      if (index === 0) {
        events.push({ tick: 0, order: 0, bytes: meta(0x51, [(microsPerBeat >> 16) & 0xff, (microsPerBeat >> 8) & 0xff, microsPerBeat & 0xff]) });
        events.push({ tick: 0, order: 0, bytes: meta(0x58, [4, 2, 24, 8]) }); // 4/4, 24 clocks per click, 8 thirty-seconds per quarter
      }
      events.push({ tick: 0, order: 0, bytes: meta(0x03, nameBytes(track.name)) });
      if (track.type === 'drums') {
        const hits = drumEvents(track, doc.settings.loop.bars);
        if (hits.length > 0) anyNote = true;
        events.push(...hits);
      } else {
        const channel = channelFor(nonDrum++);
        events.push({ tick: 0, order: 0, bytes: [0xc0 | channel, PROGRAM[track.type]] });
        const notes = noteEvents(track, channel);
        if (notes.length > 0) anyNote = true;
        events.push(...notes);
      }
      chunks.push(trackChunk(events));
    });

    if (!anyNote) return { ok: false, reason: 'empty', message: NOTHING_TO_EXPORT };

    // Header: "MThd", length 6, format 1, number of tracks, 480 ticks per quarter note.
    const header = [...ascii('MThd'), ...u32(6), ...u16(1), ...u16(chunks.length), ...u16(PPQ)];
    const bytes = new Uint8Array(header.length + chunks.reduce((n, c) => n + c.length, 0));
    bytes.set(header, 0);
    let offset = header.length;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    return { ok: true, bytes };
  } catch {
    return { ok: false, reason: 'failed', message: EXPORT_FAILED };
  }
}

/** A safe file name for the download: no path or reserved characters, at most 80 characters, ends in .mid. */
export function midiFileName(projectName: string): string {
  const clean = replaceControls(projectName, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return `${clean || 'loopmate-song'}.mid`;
}