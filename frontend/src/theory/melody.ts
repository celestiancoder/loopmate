// Melody generator (Req 6.10, 6.11, P1). Pure: imports only domain and theory files.
// A seeded random walk over the notes of the scale, inside a register (pitch range).
// Every pitch is picked from the scale, so all of them are in key. Beat 1 of each Bar is a chord tone of the
// chord sounding in that Bar when a chords Track has notes. Same inputs always give the same notes.
import type { NoteDraft, PitchClass, ScaleId } from '../domain/types';
import { barTicks } from '../domain/ticks';
import { createRng, type Rng } from './prng';
import { regenerate, variantForSeed, type RegenerateResult } from './progression';
import { isInScale } from './scales';

/** Default register: MIDI 60 (middle C) to 84, two octaves up. */
export const DEFAULT_REGISTER_LOW = 60;
export const DEFAULT_REGISTER_HIGH = 84;
export const MIN_PITCH = 0;
export const MAX_PITCH = 127;

/** Velocity of the first note of a Bar. The other notes get a little variety. */
export const MELODY_ACCENT_VELOCITY = 100;

export interface MelodyRegister {
  low: number;
  high: number;
}

export const DEFAULT_REGISTER: MelodyRegister = { low: DEFAULT_REGISTER_LOW, high: DEFAULT_REGISTER_HIGH };

export interface MelodyParams {
  key: PitchClass;
  scale: ScaleId;
  bars: number;
  seed: number;
  /** Pitch range every note must stay inside. Defaults to 60..84. */
  register?: MelodyRegister;
  /** Notes of the chords track. With notes, beat 1 of each Bar is a tone of the chord sounding there. */
  chords?: readonly NoteDraft[];
  /** Optional rhythm variant for the first Bar. When omitted it is derived from the seed. */
  variant?: number;
}

/** A message for an invalid register, or null when it is fine (whole numbers 0..127, low not above high). */
export const validateRegister = (register: MelodyRegister): string | null => {
  const { low, high } = register;
  if (!Number.isInteger(low) || !Number.isInteger(high) || low < MIN_PITCH || high > MAX_PITCH || low > high) {
    return `The range must be whole numbers from ${MIN_PITCH} to ${MAX_PITCH}, with the lowest note not above the highest.`;
  }
  return null;
};

/**
 * Rhythms for one Bar as [offset, duration] in ticks. Each fills the whole Bar and no two have the same
 * first note, so changing the variant always changes the melody.
 */
const Q = 480;
const E = 240;
const RHYTHMS: readonly (readonly (readonly [number, number])[])[] = [
  // four steady quarter notes
  [[0, Q], [Q, Q], [2 * Q, Q], [3 * Q, Q]],
  // long note, then two quarters
  [[0, 2 * Q], [2 * Q, Q], [3 * Q, Q]],
  // dotted quarter, eighth, two quarters
  [[0, Q + E], [Q + E, E], [2 * Q, Q], [3 * Q, Q]],
  // off-beat bounce
  [[0, Q], [Q, E], [Q + E, E], [2 * Q, Q + E], [3 * Q + E, E]],
  // running eighth notes
  Array.from({ length: 8 }, (_, i): readonly [number, number] => [i * E, E]),
];

export const MELODY_VARIANT_COUNT = RHYTHMS.length;

/** Regenerate for the melody generator: new seed, different rhythm variant. */
export const regenerateMelody = (prev: { seed: number; variant?: number }): RegenerateResult =>
  regenerate(prev, MELODY_VARIANT_COUNT);

const mod12 = (n: number): number => ((n % 12) + 12) % 12;

/** Pitch classes of the chord notes sounding at `tick`. Empty when nothing sounds. */
const chordClassesAt = (chords: readonly NoteDraft[], tick: number): Set<number> =>
  new Set(
    chords.filter((n) => n.startTick <= tick && tick < n.startTick + n.durationTick).map((n) => mod12(n.pitch)),
  );

/** Index of the entry of `sorted` closest to `pitch`. Ties go to the lower one. */
const nearestIndex = (sorted: readonly number[], pitch: number): number => {
  let best = 0;
  for (let i = 1; i < sorted.length; i++) {
    if (Math.abs((sorted[i] as number) - pitch) < Math.abs((sorted[best] as number) - pitch)) best = i;
  }
  return best;
};

/** Steps along the scale. Mostly 1 or 2 steps, sometimes a repeat, rarely a leap. */
const STEPS: readonly number[] = [-2, -1, -1, 0, 1, 1, 2, 2];
const LEAPS: readonly number[] = [-4, -3, 3, 4];
const LEAP_CHANCE = 0.1;

const nextStep = (rng: Rng): number => (rng.next() < LEAP_CHANCE ? rng.pick(LEAPS) : rng.pick(STEPS));

/**
 * One melody over `bars` Bars. Returns [] when the register holds no note of the scale (for example a
 * range of one note outside the key), so the caller can show a "could not generate" message.
 */
export const generateMelody = (params: MelodyParams): NoteDraft[] => {
  const register = params.register ?? DEFAULT_REGISTER;
  if (validateRegister(register) !== null || params.bars <= 0) return [];

  // Every scale pitch inside the register, lowest first. The walk moves along this list.
  const scalePitches: number[] = [];
  for (let p = register.low; p <= register.high; p++) {
    if (isInScale(p, params.key, params.scale)) scalePitches.push(p);
  }
  if (scalePitches.length === 0) return [];

  const rng = createRng(params.seed);
  const variant = (params.variant ?? variantForSeed(params.seed, MELODY_VARIANT_COUNT)) % MELODY_VARIANT_COUNT;
  const hasChords = (params.chords?.length ?? 0) > 0;

  // Start near the middle of the register.
  let index = Math.floor((scalePitches.length - 1) / 2) + (rng.nextInt(3) - 1);
  index = Math.max(0, Math.min(scalePitches.length - 1, index));

  const notes: NoteDraft[] = [];
  for (let bar = 0; bar < params.bars; bar++) {
    const barStart = bar * barTicks;
    // The first Bar uses the chosen variant. Later Bars pick their own rhythm from the seed.
    const rhythm = RHYTHMS[bar === 0 ? variant : rng.nextInt(MELODY_VARIANT_COUNT)] as (typeof RHYTHMS)[number];

    rhythm.forEach(([offset, duration], i) => {
      if (i === 0) {
        // Beat 1: a tone of the chord sounding in this Bar when there is one (Req 6.11).
        const classes = hasChords ? chordClassesAt(params.chords as readonly NoteDraft[], barStart) : new Set<number>();
        if (classes.size > 0) {
          const inScale = scalePitches.filter((p) => classes.has(mod12(p)));
          const anyInRange: number[] = [];
          if (inScale.length === 0) {
            for (let p = register.low; p <= register.high; p++) if (classes.has(mod12(p))) anyInRange.push(p);
          }
          const candidates = inScale.length > 0 ? inScale : anyInRange;
          if (candidates.length > 0) {
            const current = scalePitches[index] as number;
            const pitch = candidates[nearestIndex(candidates, current)] as number;
            index = nearestIndex(scalePitches, pitch);
            notes.push({ pitch, startTick: barStart, durationTick: duration, velocity: MELODY_ACCENT_VELOCITY });
            return;
          }
        }
        // No chord to follow: the walk decides, like any other note.
      }
      if (notes.length > 0) {
        index = Math.max(0, Math.min(scalePitches.length - 1, index + nextStep(rng)));
      }
      notes.push({
        pitch: scalePitches[index] as number,
        startTick: barStart + offset,
        durationTick: duration,
        velocity: i === 0 ? MELODY_ACCENT_VELOCITY : 76 + rng.nextInt(20),
      });
    });
  }
  return notes;
};
