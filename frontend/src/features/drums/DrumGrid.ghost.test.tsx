// Ghost_Preview on the drum grid (Req 8.26 to 8.28, P1).
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../audio/audioRuntime', () => ({
  getAudioRuntime: () => ({ clock: { subscribe: () => () => undefined } }),
}));

import type { Suggestion } from '../../domain/types';
import { newProject, toggleStep } from '../../store/actions';
import { getState } from '../../store/projectStore';
import { suggestionsStore } from '../../store/suggestionsStore';
import { uiStore } from '../../store/uiStore';
import { DrumGrid, GHOST_CLASS } from './DrumGrid';

const drums = () => getState().doc.tracks.find((t) => t.type === 'drums')!;
const cell = (label: string, step: number) => screen.getByRole('button', { name: `${label} step ${step + 1}` });

const grooveIdea: Suggestion = {
  id: 'groove',
  layer: 'drums',
  title: 'Four on the floor',
  plainDescription: 'A steady kick.',
  rationale: 'Fits 120 BPM.',
  citedDecisionIds: [],
  provider: 'rule_based',
  pattern: { kind: 'drums', stepCount: 16, steps: { kick: [0, 4, 8], snare: [4], closed_hat: [], open_hat: [] } },
};
const bassIdea: Suggestion = {
  ...grooveIdea,
  id: 'bass',
  layer: 'bass',
  pattern: { kind: 'notes', notes: [{ pitch: 40, startTick: 0, durationTick: 240, velocity: 100 }] },
};

beforeEach(() => {
  newProject();
  uiStore.getState().reset();
  suggestionsStore.getState().reset();
  uiStore.getState().selectTrack(drums().id);
  suggestionsStore.getState().setSuggestions([grooveIdea, bassIdea]);
});

describe('Ghost_Preview on the drum grid (Req 8.26)', () => {
  it('has no ghost cells until a Suggestion is selected', () => {
    render(<DrumGrid />);
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(0);
  });

  it('marks the steps the selected idea would turn on, and removes them when cleared', () => {
    render(<DrumGrid />);
    act(() => suggestionsStore.getState().select('groove'));
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(4);
    for (const [label, step] of [['Kick', 0], ['Kick', 4], ['Kick', 8], ['Snare', 4]] as const) {
      expect(cell(label, step)).toHaveClass(GHOST_CLASS);
    }
    expect(cell('Kick', 1)).not.toHaveClass(GHOST_CLASS);
    act(() => suggestionsStore.getState().clearSelection());
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(0);
  });

  it('does not mark steps that are already on, and does not change the Project (Req 8.27)', () => {
    toggleStep(drums().id, 'kick', 0);
    render(<DrumGrid />);
    const before = getState();
    act(() => suggestionsStore.getState().select('groove'));
    expect(cell('Kick', 0)).not.toHaveClass(GHOST_CLASS);
    expect(cell('Kick', 0)).toHaveClass('drum-cell--active');
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(3);
    expect(getState()).toBe(before);
  });

  it('shows no ghost for an idea that belongs on another layer', () => {
    render(<DrumGrid />);
    act(() => suggestionsStore.getState().select('bass'));
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(0);
  });

  it('turns the ghost into a real step after accept (the store action, then the selection clears)', async () => {
    const { applyCandidate } = await import('../../store/actions');
    render(<DrumGrid />);
    act(() => suggestionsStore.getState().select('groove'));
    act(() => {
      suggestionsStore.getState().clearSelection();
      applyCandidate(grooveIdea);
    });
    expect(document.querySelectorAll(`.${GHOST_CLASS}`)).toHaveLength(0);
    expect(cell('Kick', 4)).toHaveClass('drum-cell--active');
    expect(cell('Snare', 4)).toHaveClass('drum-cell--active');
  });
});
