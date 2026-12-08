// Melody generator (Req 6.10, 6.11, P1): examples. The property tests are in melody.property.test.ts.
import { describe, expect, it } from 'vitest';
import type { NoteDraft } from '../domain/types';
import { barTicks } from '../domain/ticks';
import { generateProgression } from './progression';
import {
  DEFAULT_REGISTER,
  generateMelody,
  MELODY_VARIANT_COUNT,
  regenerateMelody,
  validateRegister,
} from './melody';
import { isInScale } from './scales';

const base = { key: 0 as const, scale: 'major' as const, bars: 4, seed: 7 };

describe('generateMelody', () => {
  it('returns notes inside the default register and the loop, all in scale', () => {
    const notes = generateMelody(base);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(n.pitch).toBeGreaterThanOrEqual(DEFAULT_REGISTER.low);
      expect(n.pitch).toBeLessThanOrEqual(DEFAULT_REGISTER.high);
      expect(isInScale(n.pitch, 0, 'major')).toBe(true);
      expect(n.startTick).toBeGreaterThanOrEqual(0);
      expect(n.startTick + n.durationTick).toBeLessThanOrEqual(base.bars * barTicks);
      expect(n.velocity).toBeGreaterThanOrEqual(1);
      expect(n.velocity).toBeLessThanOrEqual(127);
    }
  });

  it('starts every Bar on beat 1 and fills each Bar without overlap', () => {
    const notes = generateMelody({ ...base, bars: 6 });
    for (let bar = 0; bar < 6; bar++) {
      const inBar = notes.filter((n) => n.startTick >= bar * barTicks && n.startTick < (bar + 1) * barTicks);
      expect(inBar[0]!.startTick).toBe(bar * barTicks);
      let end = bar * barTicks;
      for (const n of inBar) {
        expect(n.startTick).toBe(end);
        end += n.durationTick;
      }
      expect(end).toBe((bar + 1) * barTicks);
    }
  });

  it('is deterministic: the same inputs give identical notes', () => {
    expect(generateMelody(base)).toEqual(generateMelody({ ...base }));
    expect(generateMelody({ ...base, seed: 1 })).not.toEqual(generateMelody({ ...base, seed: 2, variant: 3 }));
  });

  it('works in a minor key', () => {
    const notes = generateMelody({ key: 9, scale: 'natural_minor', bars: 8, seed: 3 });
    expect(notes.every((n) => isInScale(n.pitch, 9, 'natural_minor'))).toBe(true);
  });

  it('puts a chord tone of the sounding chord on beat 1 of each Bar (Req 6.11)', () => {
    const chords = generateProgression({ ...base, seed: 5 });
    const notes = generateMelody({ ...base, chords });
    for (let bar = 0; bar < base.bars; bar++) {
      const first = notes.find((n) => n.startTick === bar * barTicks)!;
      const classes = new Set(
        chords.filter((c) => c.startTick === bar * barTicks).map((c) => c.pitch % 12),
      );
      expect(classes.has(first.pitch % 12)).toBe(true);
    }
  });

  it('ignores a chords track that has no notes', () => {
    expect(generateMelody({ ...base, chords: [] })).toEqual(generateMelody(base));
  });

  it('keeps every note inside a custom register, including a narrow and a low one', () => {
    for (const register of [{ low: 36, high: 48 }, { low: 0, high: 12 }, { low: 100, high: 127 }, { low: 62, high: 62 }]) {
      const notes = generateMelody({ ...base, register });
      expect(notes.length).toBeGreaterThan(0);
      expect(notes.every((n) => n.pitch >= register.low && n.pitch <= register.high)).toBe(true);
      expect(notes.every((n) => isInScale(n.pitch, 0, 'major'))).toBe(true);
    }
  });

  it('returns nothing when the register has no note of the scale, or is invalid, or the loop is empty', () => {
    expect(generateMelody({ ...base, register: { low: 61, high: 61 } })).toEqual([]); // C sharp is not in C major
    expect(generateMelody({ ...base, register: { low: 70, high: 60 } })).toEqual([]);
    expect(generateMelody({ ...base, register: { low: -1, high: 60 } })).toEqual([]);
    expect(generateMelody({ ...base, register: { low: 60, high: 128 } })).toEqual([]);
    expect(generateMelody({ ...base, bars: 0 })).toEqual([]);
  });

  it('still follows a chord whose tone is not in the register scale notes', () => {
    // A chord of C sharp, F, G sharp (not in C major). The melody must still stay in the register.
    const chords: NoteDraft[] = [61, 65, 68].map((pitch) => ({ pitch, startTick: 0, durationTick: barTicks, velocity: 90 }));
    const notes = generateMelody({ ...base, bars: 1, chords });
    expect(notes[0]!.pitch).toBeGreaterThanOrEqual(60);
    expect(notes[0]!.pitch).toBeLessThanOrEqual(84);
    expect([1, 5, 8]).toContain(notes[0]!.pitch % 12);
  });
});

describe('regenerateMelody', () => {
  it('changes the seed and the rhythm variant, and the melody', () => {
    const prev = generateMelody(base);
    const next = regenerateMelody({ seed: base.seed });
    expect(next.seed).not.toBe(base.seed);
    expect(MELODY_VARIANT_COUNT).toBeGreaterThanOrEqual(2);
    expect(generateMelody({ ...base, seed: next.seed, variant: next.variant })).not.toEqual(prev);
  });
});

describe('validateRegister', () => {
  it('accepts whole numbers 0..127 with low not above high', () => {
    expect(validateRegister({ low: 0, high: 127 })).toBeNull();
    expect(validateRegister({ low: 60, high: 60 })).toBeNull();
  });

  it('rejects everything else with a plain message', () => {
    for (const r of [
      { low: 61, high: 60 },
      { low: -1, high: 5 },
      { low: 0, high: 128 },
      { low: 1.5, high: 4 },
      { low: Number.NaN, high: 4 },
    ]) {
      expect(validateRegister(r)).toMatch(/whole numbers from 0 to 127/);
    }
  });
});
