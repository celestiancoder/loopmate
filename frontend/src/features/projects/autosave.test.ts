// Autosave (Req 12.14, P1): 30 seconds after the last change, debounced, and skipped when it should be.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredProject } from '../../domain/types';
import { addNote, loadProject, markSaved, newProject, setBpm } from '../../store/actions';
import { createDefaultDocument, getState } from '../../store/projectStore';
import { AUTOSAVE_DELAY_MS, shouldAutosave, startAutosave, type Autosave } from './autosave';
import type { SaveController, SaveUiState } from './saveController';

const stored = (over: Partial<StoredProject> = {}): StoredProject => ({
  id: 'p1',
  name: 'Song',
  revision: 1,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  document: createDefaultDocument(),
  ...over,
});

let ui: SaveUiState;
let save: ReturnType<typeof vi.fn>;
let controller: SaveController;
let autosave: Autosave | null;

const bass = () => getState().doc.tracks.find((t) => t.type === 'bass')!;
const edit = () => addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 120, velocity: 100 });
const passTime = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  ui = { phase: 'idle', message: null, authExpired: false };
  save = vi.fn().mockResolvedValue(undefined);
  controller = { getSnapshot: () => ui, save } as unknown as SaveController;
  newProject();
  loadProject(stored()); // a saved project: it has an id and is not dirty
  autosave = null;
});
afterEach(() => {
  autosave?.stop();
  vi.useRealTimers();
});

describe('startAutosave', () => {
  it('saves once, 30 seconds after the last change (Req 12.14)', () => {
    autosave = startAutosave(controller);
    edit();
    passTime(AUTOSAVE_DELAY_MS - 1);
    expect(save).not.toHaveBeenCalled();
    passTime(1);
    expect(save).toHaveBeenCalledOnce();
    passTime(5 * AUTOSAVE_DELAY_MS);
    expect(save).toHaveBeenCalledOnce(); // not repeated without a new change
  });

  it('the delay is 30 seconds', () => {
    expect(AUTOSAVE_DELAY_MS).toBe(30_000);
  });

  it('restarts the wait on every change (debounce)', () => {
    autosave = startAutosave(controller);
    edit();
    passTime(20_000);
    edit();
    passTime(20_000); // 40 s since the first change, 20 s since the last
    expect(save).not.toHaveBeenCalled();
    passTime(10_000);
    expect(save).toHaveBeenCalledOnce();
  });

  it('does nothing when there are no unsaved changes', () => {
    autosave = startAutosave(controller);
    passTime(AUTOSAVE_DELAY_MS * 3);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not save when the project was saved by hand in the meantime', () => {
    autosave = startAutosave(controller);
    edit();
    passTime(10_000);
    markSaved(getState().meta.version, 2);
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not save a project that was never saved (no id yet)', () => {
    newProject();
    autosave = startAutosave(controller);
    edit();
    passTime(AUTOSAVE_DELAY_MS * 2);
    expect(getState().meta.projectId).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('is skipped while a conflict is open and after the session expired', () => {
    autosave = startAutosave(controller);
    ui = { phase: 'conflict', message: null, authExpired: false };
    edit();
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).not.toHaveBeenCalled();
    ui = { phase: 'failed', message: 'x', authExpired: true };
    edit();
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).not.toHaveBeenCalled();
  });

  it('waits and looks again while a save is running, so newer edits are not left behind', () => {
    autosave = startAutosave(controller);
    ui = { phase: 'saving', message: null, authExpired: false };
    edit();
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).not.toHaveBeenCalled();
    ui = { phase: 'idle', message: null, authExpired: false };
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).toHaveBeenCalledOnce();
  });

  it('does not try again after a failed autosave until the next change', () => {
    autosave = startAutosave(controller);
    edit();
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).toHaveBeenCalledOnce();
    ui = { phase: 'unavailable', message: 'x', authExpired: false };
    passTime(AUTOSAVE_DELAY_MS * 5);
    expect(save).toHaveBeenCalledOnce();
    setBpm(130); // a new change starts a new wait (a failed state is not a conflict or an expired session)
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('starts a timer for a project that is already unsaved when autosave starts', () => {
    edit();
    autosave = startAutosave(controller);
    passTime(AUTOSAVE_DELAY_MS);
    expect(save).toHaveBeenCalledOnce();
  });

  it('opening another project cancels the pending save', () => {
    autosave = startAutosave(controller);
    edit();
    passTime(10_000);
    loadProject(stored({ id: 'p2', name: 'Other' }));
    passTime(AUTOSAVE_DELAY_MS * 2);
    expect(save).not.toHaveBeenCalled();
  });

  it('stop() cancels the timer and stops listening', () => {
    autosave = startAutosave(controller);
    edit();
    autosave.stop();
    passTime(AUTOSAVE_DELAY_MS * 2);
    edit();
    passTime(AUTOSAVE_DELAY_MS * 2);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('shouldAutosave', () => {
  it('needs unsaved changes, a saved project and no running save, conflict or expired session', () => {
    expect(shouldAutosave(controller)).toBe(false); // nothing changed
    edit();
    expect(shouldAutosave(controller)).toBe(true);
    for (const phase of ['saving', 'conflict'] as const) {
      ui = { phase, message: null, authExpired: false };
      expect(shouldAutosave(controller)).toBe(false);
    }
    ui = { phase: 'idle', message: null, authExpired: true };
    expect(shouldAutosave(controller)).toBe(false);
  });
});
