// Melody properties (Req 6.10, 6.11, P1), and the melody part of Property 9 (determinism and regenerate).
// **Validates: Requirements 6.8, 6.9, 6.10, 6.11**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { PitchClass, ScaleId } from '../domain/types';
import { barTicks } from '../domain/ticks';
import { generateMelody, MELODY_VARIANT_COUNT, regenerateMelody } from './melody';
import { generateProgression } from './progression';
import { isInScale } from './scales';

const NUM_RUNS = 200;
const keyArb = fc.integer({ min: 0, max: 11 }).map((k) => k as PitchClass);
const scaleArb = fc.constantFrom<ScaleId>('major', 'natural_minor');
const barsArb = fc.integer({ min: 1, max: 32 });
const seedArb = fc.integer({ min: 0, max: 0xffffffff });
/** A register of at least one octave, so it always holds scale notes. */
const registerArb = fc
  .integer({ min: 0, max: 115 })
  .chain((low) => fc.integer({ min: low + 12, max: 127 }).map((high) => ({ low, high })));
const baseArb = fc.record({ key: keyArb, scale: scaleArb, bars: barsArb, seed: seedArb });

describe('melody properties', () => {
  it('at least 90 percent of pitches are in scale (here, all of them) and every pitch is in the register', () => {
    fc.assert(
      fc.property(baseArb, registerArb, (p, register) => {
        const notes = generateMelody({ ...p, register });
        expect(notes.length).toBeGreaterThan(0);
        const inScale = notes.filter((n) => isInScale(n.pitch, p.key, p.scale)).length;
        expect(inScale / notes.length).toBeGreaterThanOrEqual(0.9);
        expect(notes.every((n) => n.pitch >= register.low && n.pitch <= register.high)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('with the default register the pitches are in 60 to 84, all notes end inside the loop', () => {
    fc.assert(
      fc.property(baseArb, (p) => {
        const notes = generateMelody(p);
        expect(notes.every((n) => n.pitch >= 60 && n.pitch <= 84)).toBe(true);
        expect(notes.every((n) => n.startTick >= 0 && n.startTick + n.durationTick <= p.bars * barTicks)).toBe(true);
        expect(notes.every((n) => n.durationTick >= 1 && n.velocity >= 1 && n.velocity <= 127)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('beat 1 of every Bar is a chord tone of the chord sounding there when a chords track has notes', () => {
    fc.assert(
      fc.property(baseArb, registerArb, (p, register) => {
        const chords = generateProgression(p);
        const notes = generateMelody({ ...p, register, chords });
        for (let bar = 0; bar < p.bars; bar++) {
          const first = notes.find((n) => n.startTick === bar * barTicks);
          expect(first).toBeDefined();
          const classes = new Set(
            chords.filter((c) => c.startTick <= bar * barTicks && bar * barTicks < c.startTick + c.durationTick).map((c) => c.pitch % 12),
          );
          expect(classes.has((first as { pitch: number }).pitch % 12)).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('same inputs give identical output, also after other calls in between (Property 9)', () => {
    fc.assert(
      fc.property(baseArb, baseArb, fc.option(fc.integer({ min: 0, max: 40 }), { nil: undefined }), (p, other, variant) => {
        const params = { ...p, variant };
        const first = generateMelody(params);
        generateMelody(other);
        expect(generateMelody({ ...params })).toEqual(first);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('regenerate changes seed, variant and the melody, while the rules still hold (Property 9)', () => {
    fc.assert(
      fc.property(baseArb, registerArb, (p, register) => {
        const chords = generateProgression(p);
        const prev = generateMelody({ ...p, register, chords });
        const next = regenerateMelody({ seed: p.seed });
        expect(next.seed).not.toBe(p.seed);
        const out = generateMelody({ ...p, register, chords, seed: next.seed, variant: next.variant });
        expect(JSON.stringify(out)).not.toBe(JSON.stringify(prev));
        expect(out.every((n) => isInScale(n.pitch, p.key, p.scale))).toBe(true);
        expect(out.every((n) => n.pitch >= register.low && n.pitch <= register.high)).toBe(true);
        expect(MELODY_VARIANT_COUNT).toBeGreaterThan(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
