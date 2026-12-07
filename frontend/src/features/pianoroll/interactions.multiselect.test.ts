// Multi-select in the piano roll (Req 3.12, P1). Synthetic pointer events against the real Project_Store.
// Selecting only changes uiStore. Moving or deleting the selection is ONE store action, so ONE undo step
// (Property 30 for the multi-note case), and the notes keep their positions relative to each other.
import { beforeEach, describe, expect, it } from 'vitest';
import { addNote, newProject, redo, undo } from '../../store/actions';
import { getHistory } from '../../store/history';
import { getState } from '../../store/projectStore';
import { uiStore } from '../../store/uiStore';
import { createInteractions, type Interactions } from './interactions';
import { pitchToY, tickToX, type Viewport } from './render';

const vp: Viewport = {
  width: 2000,
  height: 1280,
  scrollTick: 0,
  scrollRow: 0,
  pxPerTick: 0.1,
  rowHeight: 10,
  key: 0,
  scale: 'major',
};

let trackId: string;
let roll: Interactions;
const notes = () => getState().doc.tracks.find((t) => t.id === trackId)!.notes;
const selected = () => uiStore.getState().selectedNoteIds;
const yOf = (pitch: number) => pitchToY(pitch, vp) + 5;
const xOf = (tick: number) => tickToX(tick, vp);

const seed = (pitch: number, startTick: number, durationTick = 480) => {
  addNote(trackId, { pitch, startTick, durationTick, velocity: 100 });
  return notes()[notes().length - 1]!;
};

/** Press, move in steps, release. */
const drag = (x0: number, y0: number, x1: number, y1: number, shift = false) => {
  roll.pointerDown(x0, y0, { shift });
  for (let i = 1; i <= 5; i++) roll.pointerMove(x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5);
  return roll.pointerUp(x1, y1);
};

beforeEach(() => {
  newProject();
  uiStore.getState().reset();
  trackId = getState().doc.tracks.find((t) => t.type === 'bass')!.id;
  uiStore.getState().selectTrack(trackId);
  roll = createInteractions({ getTrackId: () => trackId, getNotes: notes, getViewport: () => vp });
});

describe('selecting several notes', () => {
  it('Shift+click adds a note to the selection and removes it again, without touching the Project', () => {
    const a = seed(60, 0);
    const b = seed(64, 960);
    const doc = getState().doc;
    const before = getHistory().length;

    roll.pointerDown(xOf(100), yOf(60));
    roll.pointerUp(xOf(100), yOf(60));
    roll.pointerDown(xOf(1000), yOf(64), { shift: true });
    roll.pointerUp(xOf(1000), yOf(64));
    expect(selected()).toEqual([a.id, b.id]);

    roll.pointerDown(xOf(100), yOf(60), { shift: true });
    roll.pointerUp(xOf(100), yOf(60));
    expect(selected()).toEqual([b.id]);
    expect(getState().doc).toBe(doc);
    expect(getHistory()).toHaveLength(before);
  });

  it('Shift+drag on empty space selects the notes inside the box and adds to the old selection', () => {
    const a = seed(60, 0, 240);
    const b = seed(62, 480, 240);
    const far = seed(80, 3000, 240);
    uiStore.getState().setSelectedNoteIds([far.id]);
    const before = getHistory().length;

    drag(xOf(-0), yOf(58), xOf(1000), yOf(66), true);
    expect(new Set(selected())).toEqual(new Set([far.id, a.id, b.id]));
    expect(getHistory()).toHaveLength(before);
    expect(roll.getBox()).toBeNull();
    expect(roll.phase).toBe('idle');
  });

  it('a drag with the select tool replaces the selection and adds no note', () => {
    const a = seed(60, 0, 240);
    const b = seed(70, 0, 240);
    uiStore.getState().setTool('select');
    uiStore.getState().setSelectedNoteIds([b.id]);
    const count = notes().length;

    drag(xOf(0) + 1, yOf(58), xOf(1000), yOf(62));
    expect(selected()).toEqual([a.id]);
    expect(notes()).toHaveLength(count);
  });

  it('shows the box while dragging', () => {
    seed(60, 0);
    roll.pointerDown(xOf(2000), yOf(70), { shift: true });
    roll.pointerMove(xOf(2500), yOf(60));
    expect(roll.getBox()).not.toBeNull();
    roll.cancel();
    expect(roll.getBox()).toBeNull();
  });

  it('Shift+click on empty space without a drag adds no note and keeps the selection', () => {
    const a = seed(60, 0);
    uiStore.getState().setSelectedNoteIds([a.id]);
    const count = notes().length;
    roll.pointerDown(xOf(3000), yOf(70), { shift: true });
    roll.pointerUp(xOf(3000), yOf(70));
    expect(notes()).toHaveLength(count);
    expect(selected()).toEqual([a.id]);
  });

  it('Ctrl+A selects every note of the Track and Escape clears the selection', () => {
    const a = seed(60, 0);
    const b = seed(64, 480);
    expect(roll.keyDown('a', { ctrl: true })).toBe(true);
    expect(new Set(selected())).toEqual(new Set([a.id, b.id]));
    expect(roll.keyDown('Escape')).toBe(true);
    expect(selected()).toEqual([]);
    expect(roll.keyDown('Escape')).toBe(false);
    expect(roll.keyDown('a')).toBe(false); // plain "a" is not handled
  });
});

describe('moving and deleting a selection (Req 3.12)', () => {
  it('moves all selected notes together as one history entry and keeps their relative positions', () => {
    const a = seed(60, 480);
    const b = seed(64, 960);
    const other = seed(70, 1920);
    uiStore.getState().setSelectedNoteIds([a.id, b.id]);
    const before = getHistory().length;

    // Grab note a (x 48..96) and move it right 240 ticks and up two rows.
    const result = drag(xOf(500), yOf(60), xOf(500) + 24, yOf(60) - 20);
    expect(result).toEqual({ ok: true });
    expect(getHistory()).toHaveLength(before + 1);
    expect(getHistory().at(-1)!.name).toBe('moveNotes');

    const moved = (id: string) => notes().find((n) => n.id === id)!;
    expect(moved(a.id)).toMatchObject({ startTick: 720, pitch: 62 });
    expect(moved(b.id)).toMatchObject({ startTick: 1200, pitch: 66 });
    expect(moved(b.id).startTick - moved(a.id).startTick).toBe(b.startTick - a.startTick);
    expect(moved(b.id).pitch - moved(a.id).pitch).toBe(b.pitch - a.pitch);
    expect(moved(other.id)).toMatchObject({ startTick: 1920, pitch: 70 });

    undo();
    expect(moved(a.id)).toMatchObject({ startTick: 480, pitch: 60 });
    expect(moved(b.id)).toMatchObject({ startTick: 960, pitch: 64 });
  });

  it('stops the whole group at the edge, so relative positions never change', () => {
    const a = seed(60, 0);
    const b = seed(64, 480);
    uiStore.getState().setSelectedNoteIds([a.id, b.id]);
    // Drag far to the left: note a would go below tick 0.
    drag(xOf(10), yOf(60), xOf(10) - 400, yOf(60));
    const moved = (id: string) => notes().find((n) => n.id === id)!;
    expect(moved(a.id).startTick).toBe(0);
    expect(moved(b.id).startTick).toBe(480);
  });

  it('Delete removes all selected notes as one history entry and undo brings them back', () => {
    const a = seed(60, 0);
    const b = seed(64, 480);
    const keep = seed(67, 960);
    uiStore.getState().setSelectedNoteIds([a.id, b.id]);
    const before = getHistory().length;

    expect(roll.keyDown('Delete')).toBe(true);
    expect(notes().map((n) => n.id)).toEqual([keep.id]);
    expect(getHistory()).toHaveLength(before + 1);
    expect(getHistory().at(-1)!.name).toBe('deleteNotes');

    undo();
    expect(notes().map((n) => n.id).sort()).toEqual([a.id, b.id, keep.id].sort());
    redo();
    expect(notes().map((n) => n.id)).toEqual([keep.id]);
  });
});
