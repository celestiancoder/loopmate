// Undo and redo history (Req 3.11, P1). Every accepted store action pushes one entry with its
// Immer patches and inverse patches. `undo` and `redo` in actions.ts apply them.
// A new action clears the redo stack, and whole-project actions (new, load) clear both stacks.
import type { Patch } from 'immer';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';

export interface HistoryEntry {
  name: string;
  patches: Patch[];
  inverse: Patch[];
}

/** At least 50 entries must be kept (Req 3.11). */
export const MAX_ENTRIES = 200;

let undoStack: HistoryEntry[] = [];
let redoStack: HistoryEntry[] = [];

/** What the UI needs to draw the undo and redo buttons. */
export interface HistoryInfo {
  canUndo: boolean;
  canRedo: boolean;
  /** Name of the action that undo would reverse, or null. */
  undoName: string | null;
  redoName: string | null;
}

const historyInfo = createStore<HistoryInfo>(() => ({
  canUndo: false,
  canRedo: false,
  undoName: null,
  redoName: null,
}));

function publish(): void {
  historyInfo.setState({
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undoName: undoStack.at(-1)?.name ?? null,
    redoName: redoStack.at(-1)?.name ?? null,
  });
}

export function useHistoryInfo<T>(selector: (s: HistoryInfo) => T): T {
  return useStore(historyInfo, selector);
}

export const getHistoryInfo = (): HistoryInfo => historyInfo.getState();

/** Records a new action. Anything that was undone can no longer be redone. */
export function pushHistory(entry: HistoryEntry): void {
  undoStack.push(entry);
  if (undoStack.length > MAX_ENTRIES) undoStack = undoStack.slice(undoStack.length - MAX_ENTRIES);
  redoStack = [];
  publish();
}

export function clearHistory(): void {
  undoStack = [];
  redoStack = [];
  publish();
}

/** Entries that can currently be undone, oldest first. */
export function getHistory(): readonly HistoryEntry[] {
  return undoStack;
}

export const getRedoHistory = (): readonly HistoryEntry[] => redoStack;

/** INTERNAL (actions.ts): the entry an undo would reverse, left on the stack until it succeeds. */
export const peekUndo = (): HistoryEntry | undefined => undoStack.at(-1);
export const peekRedo = (): HistoryEntry | undefined => redoStack.at(-1);

/** INTERNAL: moves the top undo entry to the redo stack after a successful undo. */
export function moveUndoToRedo(): void {
  const entry = undoStack.pop();
  if (entry) redoStack.push(entry);
  publish();
}

/** INTERNAL: moves the top redo entry back to the undo stack after a successful redo. */
export function moveRedoToUndo(): void {
  const entry = redoStack.pop();
  if (entry) undoStack.push(entry);
  publish();
}
