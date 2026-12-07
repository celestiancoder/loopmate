// Property 35: Ghost preview never changes the Project_Store (Req 8.26 to 8.28, P1).
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Layer, Suggestion } from '../domain/types';
import { applyCandidate, newProject } from './actions';
import { getHistoryInfo } from './history';
import { selectGhost } from './ghost';
import { getState } from './projectStore';
import { suggestionsStore } from './suggestionsStore';

const note = (pitch: number, startTick = 0) => ({ pitch, startTick, durationTick: 120, velocity: 100 });

const makeSuggestion = (id: string, layer: Layer): Suggestion => ({
  id,
  layer,
  title: `Idea ${id}`,
  plainDescription: 'A short idea.',
  rationale: 'Fits 120 BPM.',
  citedDecisionIds: [],
  provider: 'rule_based',
  pattern:
    layer === 'drums'
      ? { kind: 'drums', stepCount: 16, steps: { kick: [0, 8], snare: [4], closed_hat: [], open_hat: [] } }
      : { kind: 'notes', notes: [note(layer === 'bass' ? 36 : 60), note(43, 480)] },
});

const LAYERS: Layer[] = ['drums', 'bass', 'chords', 'melody'];
const SUGGESTIONS = LAYERS.map((l, i) => makeSuggestion(`s${i}`, l));

beforeEach(() => {
  newProject();
  suggestionsStore.getState().reset();
  suggestionsStore.getState().setSuggestions(SUGGESTIONS);
});

describe('selectGhost', () => {
  it('is null with nothing selected, and points at the target Track when selected', () => {
    expect(selectGhost(suggestionsStore.getState(), getState())).toBeNull();
    suggestionsStore.getState().select('s1'); // bass
    const bass = getState().doc.tracks.find((t) => t.type === 'bass')!;
    expect(selectGhost(suggestionsStore.getState(), getState())).toEqual({
      trackId: bass.id,
      pattern: SUGGESTIONS[1]!.pattern,
    });
  });

  it('is null when the target Track does not exist', () => {
    const doc = { ...getState().doc, tracks: getState().doc.tracks.filter((t) => t.type !== 'bass') };
    suggestionsStore.getState().select('s1');
    expect(selectGhost(suggestionsStore.getState(), { doc })).toBeNull();
  });

  it('follows the selection: switching replaces it, clearing removes it', () => {
    suggestionsStore.getState().select('s0');
    expect(selectGhost(suggestionsStore.getState(), getState())?.pattern.kind).toBe('drums');
    suggestionsStore.getState().select('s2');
    expect(selectGhost(suggestionsStore.getState(), getState())?.pattern.kind).toBe('notes');
    suggestionsStore.getState().clearSelection();
    expect(selectGhost(suggestionsStore.getState(), getState())).toBeNull();
  });
});

type Step = { kind: 'select'; i: number } | { kind: 'clear' } | { kind: 'replace'; keep: number } | { kind: 'reject'; i: number };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant('select' as const), i: fc.integer({ min: 0, max: 3 }) }),
  fc.constant({ kind: 'clear' as const }),
  fc.record({ kind: fc.constant('replace' as const), keep: fc.integer({ min: 0, max: 4 }) }),
  fc.record({ kind: fc.constant('reject' as const), i: fc.integer({ min: 0, max: 3 }) }),
);

describe('Property 35: Ghost preview never changes the Project_Store', () => {
  it('any sequence of selecting, switching, clearing, rejecting and replacing leaves the Project state identical', () => {
    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 25 }), (steps) => {
        newProject();
        suggestionsStore.getState().reset();
        suggestionsStore.getState().setSuggestions(SUGGESTIONS);
        const before = getState();
        const history = getHistoryInfo();
        const s = suggestionsStore.getState;
        for (const step of steps) {
          if (step.kind === 'select') s().select(`s${step.i}`);
          else if (step.kind === 'clear') s().clearSelection();
          else if (step.kind === 'replace') s().setSuggestions(SUGGESTIONS.slice(0, step.keep));
          else s().setSuggestions(s().suggestions.filter((x) => x.id !== `s${step.i}`)); // reject removes the card
          selectGhost(s(), getState()); // reading the ghost must not write either
          // Same object: version, document and meta are all untouched.
          expect(getState()).toBe(before);
          expect(getState().meta.version).toBe(before.meta.version);
        }
        expect(getHistoryInfo()).toEqual(history);
      }),
      { numRuns: 100 },
    );
  });

  it('after accept the ghost is gone and the Project differs only by the inserted candidate (Req 8.28)', () => {
    suggestionsStore.getState().select('s1'); // bass
    const bass = () => getState().doc.tracks.find((t) => t.type === 'bass')!;
    const before = getState();
    expect(selectGhost(suggestionsStore.getState(), getState())).not.toBeNull();
    expect(getState()).toBe(before); // showing the ghost changed nothing

    // The accept flow: stop the preview (clears the selection), then the normal named action.
    suggestionsStore.getState().clearSelection();
    expect(applyCandidate(SUGGESTIONS[1]!).ok).toBe(true);
    expect(selectGhost(suggestionsStore.getState(), getState())).toBeNull();

    expect(getState().meta.version).toBe(before.meta.version + 1);
    expect(bass().notes.map((n) => n.pitch)).toEqual([36, 43]);
    for (const track of getState().doc.tracks.filter((t) => t.type !== 'bass')) {
      expect(track).toBe(before.doc.tracks.find((t) => t.id === track.id));
    }
  });
});
