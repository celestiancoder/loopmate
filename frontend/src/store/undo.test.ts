// Undo and redo (Req 3.11, 6.5, 8.9). Property 30 from the design: undo restores the previous Project.
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Suggestion } from '../domain/types';
import {
  addNote,
  applyCandidate,
  deleteNotes,
  insertGenerated,
  loadProject,
  moveNotes,
  newProject,
  redo,
  setBpm,
  setMute,
  toggleStep,
  undo,
} from './actions';
import { getHistoryInfo, MAX_ENTRIES } from './history';
import { getState, isDirty } from './projectStore';

const track = (type: string) => getState().doc.tracks.find((t) => t.type === type)!;
const note = (pitch: number, startTick = 0) => ({ pitch, startTick, durationTick: 120, velocity: 100 });

beforeEach(() => {
  newProject();
});

describe('undo and redo', () => {
  it('does nothing and reports an error when there is nothing to undo or redo', () => {
    const before = getState();
    expect(undo().ok).toBe(false);
    expect(redo().ok).toBe(false);
    expect(getState()).toBe(before);
    expect(getHistoryInfo()).toMatchObject({ canUndo: false, canRedo: false });
  });

  it('undo restores the previous document and redo re-applies the change', () => {
    const original = getState().doc;
    setBpm(150);
    const changed = getState().doc;
    expect(undo()).toEqual({ ok: true });
    expect(getState().doc).toEqual(original);
    expect(redo()).toEqual({ ok: true });
    expect(getState().doc).toEqual(changed);
  });

  it('keeps the Project dirty after an undo, even back to the saved content', () => {
    setBpm(150);
    expect(undo().ok).toBe(true);
    expect(isDirty()).toBe(true);
    expect(getState().meta.saveStatus).toBe('dirty');
  });

  it('a new action after an undo clears the redo stack', () => {
    setBpm(150);
    undo();
    expect(getHistoryInfo().canRedo).toBe(true);
    setMute(track('bass').id, true);
    expect(getHistoryInfo().canRedo).toBe(false);
    expect(redo().ok).toBe(false);
  });

  it('exposes the action names for the buttons', () => {
    setBpm(150);
    addNote(track('bass').id, note(40));
    expect(getHistoryInfo().undoName).toBe('addNote');
    undo();
    expect(getHistoryInfo()).toMatchObject({ undoName: 'setBpm', redoName: 'addNote' });
  });

  it('a rejected action is not recorded', () => {
    expect(setBpm(5).ok).toBe(false);
    expect(getHistoryInfo().canUndo).toBe(false);
  });

  it('new and load clear both stacks', () => {
    setBpm(150);
    undo();
    newProject();
    expect(getHistoryInfo()).toMatchObject({ canUndo: false, canRedo: false });
    setBpm(130);
    loadProject({ id: 'p1', name: 'x', revision: 1, document: getState().doc } as never);
    expect(getHistoryInfo()).toMatchObject({ canUndo: false, canRedo: false });
  });

  it('one generated insert is one undo step (Req 6.5)', () => {
    const id = track('chords').id;
    insertGenerated(id, [note(60), note(64, 480), note(67, 960)], 'add');
    expect(track('chords').notes).toHaveLength(3);
    undo();
    expect(track('chords').notes).toHaveLength(0);
  });

  it('one accepted Suggestion is one undo step (Req 8.9), for notes and for drums', () => {
    const base = { id: 's', layer: 'bass', title: 'T', plainDescription: 'D', rationale: 'R at 120 BPM', citations: [] };
    const bass = {
      ...base,
      pattern: { kind: 'notes', notes: [note(36), note(43, 480)] },
    } as unknown as Suggestion;
    const drums = {
      ...base,
      layer: 'drums',
      pattern: { kind: 'drums', stepCount: 16, steps: { kick: [0, 8], snare: [4], closed_hat: [], open_hat: [] } },
    } as unknown as Suggestion;
    const before = getState().doc;
    expect(applyCandidate(bass).ok).toBe(true);
    expect(applyCandidate(drums).ok).toBe(true);
    expect(track('bass').notes).toHaveLength(2);
    undo();
    expect(track('drums').drumPattern!.steps.kick.some(Boolean)).toBe(false);
    undo();
    expect(getState().doc).toEqual(before);
  });

  it('keeps at least 50 entries (Req 3.11)', () => {
    expect(MAX_ENTRIES).toBeGreaterThanOrEqual(50);
    const id = track('bass').id;
    for (let i = 0; i < 60; i++) addNote(id, note(40 + (i % 20), i * 120));
    for (let i = 0; i < 60; i++) expect(undo().ok).toBe(true);
    expect(track('bass').notes).toHaveLength(0);
  });

  it('undoes a deleted note back with the same id', () => {
    const id = track('bass').id;
    addNote(id, note(40));
    const original = track('bass').notes[0]!;
    deleteNotes(id, [original.id]);
    expect(track('bass').notes).toHaveLength(0);
    undo();
    expect(track('bass').notes).toEqual([original]);
  });
});

// ---- Property 30 ----

type Op = { kind: 'bpm'; v: number } | { kind: 'add'; p: number; s: number } | { kind: 'toggle'; lane: number; step: number } | { kind: 'move'; dt: number } | { kind: 'moveAll'; dt: number; dp: number } | { kind: 'deleteSome'; every: number } | { kind: 'generate'; count: number; mode: 'add' | 'replace' };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('bpm' as const), v: fc.integer({ min: 40, max: 240 }) }),
  fc.record({ kind: fc.constant('add' as const), p: fc.integer({ min: 0, max: 127 }), s: fc.integer({ min: 0, max: 15 }) }),
  fc.record({ kind: fc.constant('toggle' as const), lane: fc.integer({ min: 0, max: 3 }), step: fc.integer({ min: 0, max: 15 }) }),
  fc.record({ kind: fc.constant('move' as const), dt: fc.integer({ min: -480, max: 480 }) }),
  fc.record({
    kind: fc.constant('moveAll' as const),
    dt: fc.integer({ min: -480, max: 480 }),
    dp: fc.integer({ min: -12, max: 12 }),
  }),
  fc.record({ kind: fc.constant('deleteSome' as const), every: fc.integer({ min: 1, max: 3 }) }),
  fc.record({
    kind: fc.constant('generate' as const),
    count: fc.integer({ min: 0, max: 6 }),
    mode: fc.constantFrom('add' as const, 'replace' as const),
  }),
);

const LANES = ['kick', 'snare', 'closed_hat', 'open_hat'] as const;

function run(op: Op): void {
  switch (op.kind) {
    case 'bpm':
      setBpm(op.v);
      break;
    case 'add':
      addNote(track('bass').id, note(op.p, op.s * 120));
      break;
    case 'toggle':
      toggleStep(track('drums').id, LANES[op.lane]!, op.step);
      break;
    case 'move': {
      const first = track('bass').notes[0];
      if (first) moveNotes(track('bass').id, [first.id], op.dt, 0);
      break;
    }
    // Multi-select cases (Req 3.12): one action touches several notes, so it must be one undo step.
    case 'moveAll': {
      const ids = track('bass').notes.map((n) => n.id);
      if (ids.length > 0) moveNotes(track('bass').id, ids, op.dt, op.dp);
      break;
    }
    case 'deleteSome': {
      const ids = track('bass').notes.filter((_, i) => i % op.every === 0).map((n) => n.id);
      if (ids.length > 0) deleteNotes(track('bass').id, ids);
      break;
    }
    case 'generate':
      insertGenerated(
        track('chords').id,
        Array.from({ length: op.count }, (_, i) => note(48 + i, i * 480)),
        op.mode,
      );
      break;
  }
}

describe('Property 30: Undo restores the previous Project', () => {
  it('after any sequence of actions, undoing all returns the first document and redoing all returns the last', () => {
    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 30 }), (ops) => {
        newProject();
        const start = getState().doc;
        const snapshots = [start];
        for (const op of ops) {
          const before = getState().doc;
          run(op);
          // Rejected or no-change actions record nothing, so only keep documents that changed.
          if (getState().doc !== before) snapshots.push(getState().doc);
        }
        const last = getState().doc;
        // Step back through every recorded document.
        for (let i = snapshots.length - 2; i >= 0; i--) {
          expect(undo().ok).toBe(true);
          expect(getState().doc).toEqual(snapshots[i]);
        }
        expect(getHistoryInfo().canUndo).toBe(false);
        for (let i = 1; i < snapshots.length; i++) {
          expect(redo().ok).toBe(true);
          expect(getState().doc).toEqual(snapshots[i]);
        }
        expect(getState().doc).toEqual(last);
      }),
      { numRuns: 100 },
    );
  });
});
