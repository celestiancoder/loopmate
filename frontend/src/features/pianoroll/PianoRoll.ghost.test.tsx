// Ghost_Preview on the piano roll (Req 8.26 to 8.28, P1). Drawn into a recording fake 2D context.
// The ghost is faded (about 35 percent), outlined with a dash, never hit-tested, and never written to the Project.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../audio/audioRuntime', () => ({
  getAudioRuntime: () => ({
    engine: { previewNote: () => undefined, releasePreview: () => undefined },
    clock: { subscribe: () => () => undefined },
  }),
}));

import type { Suggestion } from '../../domain/types';
import { addNote, newProject } from '../../store/actions';
import { getHistory } from '../../store/history';
import { getState } from '../../store/projectStore';
import { suggestionsStore } from '../../store/suggestionsStore';
import { uiStore } from '../../store/uiStore';
import { TRACK_COLOURS } from '../../ui/theme';
import { PianoRoll } from './PianoRoll';
import { GHOST_ALPHA, pitchToY, tickToX, withAlpha, type Viewport } from './render';

type Rect = [number, number, number, number];
interface Op {
  op: 'fill' | 'stroke';
  rect: Rect;
  style: string;
}
interface Frame {
  ops: Op[];
  dashes: number[][];
}
const frames = new Map<string, Frame>();

function makeContext(layer: string) {
  const frame = () => frames.get(layer)!;
  frames.set(layer, frames.get(layer) ?? { ops: [], dashes: [] });
  const ctx = {
    fillStyle: '' as unknown,
    strokeStyle: '' as unknown,
    lineWidth: 1,
    fillRect: (x: number, y: number, w: number, h: number) => frame().ops.push({ op: 'fill', rect: [x, y, w, h], style: String(ctx.fillStyle) }),
    strokeRect: (x: number, y: number, w: number, h: number) => frame().ops.push({ op: 'stroke', rect: [x, y, w, h], style: String(ctx.strokeStyle) }),
    clearRect: () => frames.set(layer, { ops: [], dashes: [] }),
    setTransform: () => undefined,
    setLineDash: (d: number[]) => frame().dashes.push(d),
  };
  return ctx;
}

const VP: Viewport = {
  width: 800,
  height: 420,
  scrollTick: 0,
  scrollRow: 43,
  pxPerTick: 0.1,
  rowHeight: 14,
  key: 0,
  scale: 'major',
};
const yOf = (pitch: number) => pitchToY(pitch, VP) + VP.rowHeight / 2;
const notesLayer = () => frames.get('notes')!;
const ghostFills = () => notesLayer().ops.filter((o) => o.op === 'fill' && o.style === withAlpha(TRACK_COLOURS.bass, GHOST_ALPHA));
const realFills = () => notesLayer().ops.filter((o) => o.op === 'fill' && o.style === TRACK_COLOURS.bass);
const overlay = () => screen.getByTestId('pianoroll-surface').querySelector('canvas[data-layer="overlay"]')!;

const bassIdea: Suggestion = {
  id: 'idea-bass',
  layer: 'bass',
  title: 'Steady low pulse',
  plainDescription: 'Low notes on the beat.',
  rationale: 'Fits 120 BPM.',
  citedDecisionIds: [],
  provider: 'rule_based',
  pattern: {
    kind: 'notes',
    notes: [
      { pitch: 62, startTick: 0, durationTick: 240, velocity: 100 },
      { pitch: 67, startTick: 480, durationTick: 240, velocity: 90 },
    ],
  },
};
const chordsIdea: Suggestion = { ...bassIdea, id: 'idea-chords', layer: 'chords', title: 'Warm chords' };

let trackId: string;
beforeEach(() => {
  frames.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return makeContext(this.dataset.layer ?? 'unknown') as unknown as CanvasRenderingContext2D;
  } as never);
  newProject();
  uiStore.getState().reset();
  suggestionsStore.getState().reset();
  trackId = getState().doc.tracks.find((t) => t.type === 'bass')!.id;
  uiStore.getState().selectTrack(trackId);
  suggestionsStore.getState().setSuggestions([bassIdea, chordsIdea]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Ghost_Preview on the piano roll (Req 8.26)', () => {
  it('draws nothing extra while no Suggestion is selected', () => {
    render(<PianoRoll />);
    expect(ghostFills()).toEqual([]);
  });

  it('draws one faded note with a dashed outline per candidate note, in the layer colour', () => {
    render(<PianoRoll />);
    act(() => suggestionsStore.getState().select('idea-bass'));
    expect(ghostFills()).toHaveLength(2);
    const first = ghostFills()[0]!.rect;
    expect(first[0]).toBeCloseTo(tickToX(0, VP));
    expect(first[1]).toBeCloseTo(pitchToY(62, VP));
    expect(first[2]).toBeCloseTo(240 * VP.pxPerTick);
    // Dashed outline in the full layer colour, so it is told apart from a real note by more than colour.
    expect(notesLayer().ops.filter((o) => o.op === 'stroke' && o.style === TRACK_COLOURS.bass)).toHaveLength(2);
    expect(notesLayer().dashes.some((d) => d.length > 0)).toBe(true);
    expect(notesLayer().dashes.at(-1)).toEqual([]); // the dash is reset afterwards
    expect(realFills()).toEqual([]);
  });

  it('draws real notes at full colour and the ghost next to them', () => {
    addNote(trackId, { pitch: 72, startTick: 960, durationTick: 480, velocity: 100 });
    render(<PianoRoll />);
    act(() => suggestionsStore.getState().select('idea-bass'));
    expect(realFills()).toHaveLength(1);
    expect(ghostFills()).toHaveLength(2);
  });

  it('switching to another Suggestion removes the old ghost, and clearing removes it too', () => {
    render(<PianoRoll />);
    act(() => suggestionsStore.getState().select('idea-bass'));
    expect(ghostFills()).toHaveLength(2);
    // A chords idea belongs on the chords Track, so nothing is drawn on the bass Track.
    act(() => suggestionsStore.getState().select('idea-chords'));
    expect(ghostFills()).toEqual([]);
    act(() => suggestionsStore.getState().select('idea-bass'));
    expect(ghostFills()).toHaveLength(2);
    act(() => suggestionsStore.getState().clearSelection());
    expect(ghostFills()).toEqual([]);
  });

  it('shows the ghost on the target Track only', () => {
    render(<PianoRoll />);
    act(() => {
      suggestionsStore.getState().select('idea-bass');
      uiStore.getState().selectTrack(getState().doc.tracks.find((t) => t.type === 'chords')!.id);
    });
    expect(ghostFills()).toEqual([]);
  });

  it('cannot be clicked or selected, and showing it changes nothing in the Project (Req 8.27)', () => {
    render(<PianoRoll />);
    const before = getState();
    const history = getHistory().length;
    act(() => suggestionsStore.getState().select('idea-bass'));
    expect(getState()).toBe(before);
    expect(getHistory()).toHaveLength(history);

    // Press on the ghost note (pitch 62 at tick 0..240): that is empty grid, not a note.
    const x = tickToX(100, VP);
    fireEvent.pointerDown(overlay(), { clientX: x, clientY: yOf(62), pointerId: 1 });
    expect(uiStore.getState().selectedNoteIds).toEqual([]);
    fireEvent.pointerCancel(overlay(), { pointerId: 1 });
    expect(getState()).toBe(before);
  });
});
