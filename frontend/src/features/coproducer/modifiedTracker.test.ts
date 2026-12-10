// "Modified" detection (Req 11.2, P1; task 46.1) against the real Project_Store, with a fake sender.
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, ProjectDocument } from '../../domain/types';
import { addNote, deleteNotes, loadProject, markSaved, moveNotes, newProject, setBpm, undo } from '../../store/actions';
import { createDefaultDocument, getState, subscribe } from '../../store/projectStore';
import {
  createModifiedTracker,
  editSummary,
  IDLE_CHECK_MS,
  insertedNotes,
  type AcceptedNotes,
  type ModifiedTracker,
  type SendOutcome,
} from './modifiedTracker';

const store = { getState, subscribe };
const bass = () => getState().doc.tracks.find((t) => t.type === 'bass')!;
const draft = (pitch: number, startTick: number) => ({ pitch, startTick, durationTick: 240, velocity: 90 });

let send: ReturnType<typeof vi.fn<(p: string, d: string, s: unknown) => Promise<SendOutcome>>>;
let tracker: ModifiedTracker;

/** Accepts two notes into the bass track the way the panel does, and starts tracking them. */
function accept(decisionId = 'd1'): AcceptedNotes {
  const before = new Set(bass().notes.map((n) => n.id));
  addNote(bass().id, draft(40, 0));
  addNote(bass().id, draft(43, 480));
  const entry = {
    decisionId,
    projectId: getState().meta.projectId!,
    trackId: bass().id,
    inserted: insertedNotes(before, bass().notes),
    before,
  };
  tracker.track(entry);
  return entry;
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  newProject();
  loadProject({ id: 'p1', name: 'Song', revision: 1, createdAt: '', updatedAt: '', document: createDefaultDocument() });
  send = vi.fn().mockResolvedValue('sent');
  tracker = createModifiedTracker({ store, send });
});
afterEach(() => {
  tracker.stop();
  vi.useRealTimers();
});

describe('editSummary', () => {
  it('is null while the inserted notes are untouched, and for unrelated edits', () => {
    const entry = accept();
    expect(editSummary(entry, getState().doc)).toBeNull();
    setBpm(100);
    expect(editSummary(entry, getState().doc)).toBeNull();
  });

  it('counts a moved note and the average pitch shift', () => {
    const entry = accept();
    const [first] = [...entry.inserted.keys()];
    moveNotes(bass().id, [first!], 0, 3);
    expect(editSummary(entry, getState().doc)).toEqual({ notesAdded: 0, notesRemoved: 0, avgPitchShift: 1.5 });
  });

  it('counts added and removed notes, and ignores notes that were there before the accept', () => {
    addNote(bass().id, draft(30, 3000)); // already there before
    const entry = accept();
    const [first] = [...entry.inserted.keys()];
    deleteNotes(bass().id, [first!]);
    addNote(bass().id, draft(50, 960));
    addNote(bass().id, draft(52, 1440));
    expect(editSummary(entry, getState().doc)).toEqual({ notesAdded: 2, notesRemoved: 1, avgPitchShift: 0 });
  });

  it('is null when every inserted note was removed and nothing added (thrown away, for example undo)', () => {
    const entry = accept();
    undo();
    undo();
    expect(editSummary(entry, getState().doc)).toBeNull();
  });

  it('counts a change of length or velocity as an edit with no pitch shift', () => {
    const entry = accept();
    const id = [...entry.inserted.keys()][0]!;
    const doc: ProjectDocument = structuredClone(getState().doc);
    doc.tracks.find((t) => t.id === entry.trackId)!.notes.find((n) => n.id === id)!.durationTick = 960;
    expect(editSummary(entry, doc)).toEqual({ notesAdded: 0, notesRemoved: 0, avgPitchShift: 0 });
  });

  it('property: notes removed never exceed the inserted count, and the shift stays within the pitch range', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ pitch: fc.integer({ min: 0, max: 127 }), keep: fc.boolean(), shift: fc.integer({ min: -127, max: 127 }) }), { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 0, max: 5 }),
        (notes, extra) => {
          const inserted = new Map(notes.map((n, i) => [`i${i}`, { pitch: n.pitch, startTick: i * 120, durationTick: 120, velocity: 90 }]));
          const current: Note[] = notes.flatMap((n, i) =>
            n.keep ? [{ id: `i${i}`, pitch: Math.min(127, Math.max(0, n.pitch + n.shift)), startTick: i * 120, durationTick: 120, velocity: 90 }] : [],
          );
          for (let k = 0; k < extra; k++) current.push({ id: `x${k}`, pitch: 60, startTick: 0, durationTick: 120, velocity: 90 });
          const doc: ProjectDocument = { ...createDefaultDocument(), tracks: [{ ...createDefaultDocument().tracks[1]!, id: 't', notes: current }] };
          const s = editSummary({ decisionId: 'd', projectId: 'p', trackId: 't', inserted, before: new Set() }, doc);
          if (s === null) return;
          expect(s.notesRemoved).toBeLessThanOrEqual(inserted.size);
          expect(s.notesAdded).toBe(extra);
          expect(Math.abs(s.avgPitchShift)).toBeLessThanOrEqual(127);
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe('createModifiedTracker', () => {
  it('sends the summary on save, once the decision is stored', async () => {
    const entry = accept();
    tracker.markReady('d1');
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    expect(send).not.toHaveBeenCalled();
    markSaved(getState().meta.version, 2);
    await flush();
    expect(send).toHaveBeenCalledWith('p1', 'd1', { notesAdded: 0, notesRemoved: 0, avgPitchShift: 1 });
  });

  it('sends after 60 seconds without an edit, and each edit restarts the wait', async () => {
    const entry = accept();
    tracker.markReady('d1');
    const id = [...entry.inserted.keys()][0]!;
    moveNotes(bass().id, [id], 0, 1);
    vi.advanceTimersByTime(IDLE_CHECK_MS - 1000);
    moveNotes(bass().id, [id], 0, 1);
    vi.advanceTimersByTime(IDLE_CHECK_MS - 1000);
    await flush();
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    await flush();
    expect(send).toHaveBeenCalledOnce();
    expect(IDLE_CHECK_MS).toBe(60_000);
  });

  it('waits until the decision is stored before sending', async () => {
    const entry = accept();
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    await tracker.check();
    expect(send).not.toHaveBeenCalled();
    tracker.markReady('d1');
    await tracker.check();
    expect(send).toHaveBeenCalledOnce();
  });

  it('sends nothing when the notes were not changed', async () => {
    accept();
    tracker.markReady('d1');
    markSaved(getState().meta.version, 2);
    await flush();
    vi.advanceTimersByTime(IDLE_CHECK_MS * 2);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send the same summary twice, but sends a new one after more edits', async () => {
    const entry = accept();
    tracker.markReady('d1');
    const id = [...entry.inserted.keys()][0]!;
    moveNotes(bass().id, [id], 0, 2);
    await tracker.check();
    await tracker.check();
    expect(send).toHaveBeenCalledTimes(1);
    addNote(bass().id, draft(60, 1920));
    await tracker.check();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![2]).toEqual({ notesAdded: 1, notesRemoved: 0, avgPitchShift: 1 }); // 2 and 0 semitones
  });

  it('drops the entry when the server says it is gone, and retries after a network problem', async () => {
    const entry = accept();
    tracker.markReady('d1');
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    send.mockResolvedValueOnce('retry');
    await tracker.check();
    expect(tracker.size()).toBe(1);
    send.mockRejectedValueOnce(new Error('offline'));
    await tracker.check();
    expect(tracker.size()).toBe(1);
    send.mockResolvedValueOnce('gone');
    await tracker.check();
    expect(tracker.size()).toBe(0);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('forgets decisions of a project that is no longer open', async () => {
    const entry = accept();
    tracker.markReady('d1');
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    loadProject({ id: 'p2', name: 'Other', revision: 1, createdAt: '', updatedAt: '', document: createDefaultDocument() });
    expect(tracker.size()).toBe(0);
    await tracker.check();
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores an accept that inserted nothing, and stop() ends all work', async () => {
    tracker.track({ decisionId: 'empty', projectId: 'p1', trackId: bass().id, inserted: new Map(), before: new Set() });
    expect(tracker.size()).toBe(0);
    const entry = accept();
    tracker.markReady('d1');
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    tracker.stop();
    markSaved(getState().meta.version, 2);
    vi.advanceTimersByTime(IDLE_CHECK_MS * 2);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('never changes the Project', async () => {
    const entry = accept();
    tracker.markReady('d1');
    moveNotes(bass().id, [[...entry.inserted.keys()][0]!], 0, 2);
    const before = getState();
    await tracker.check();
    expect(getState()).toBe(before);
  });
});
