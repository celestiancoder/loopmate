// Autosave (Req 12.14, P1). Plain TypeScript, no React.
// While the open project has unsaved changes, it is saved through the SaveController 30 seconds after the
// most recent change. Every new change restarts the 30 seconds (debounce). It is skipped while a save is already
// running, while there is a save conflict, after the session expired, and for a project that was never saved
// (that first save creates the project and needs a name the user chose, so it stays manual).
// After a failed autosave it waits for the next change instead of trying again and again.
import { isDirty, subscribe as subscribeToStore, getState } from '../../store/projectStore';
import type { SaveController } from './saveController';

export const AUTOSAVE_DELAY_MS = 30_000;

export interface Autosave {
  stop(): void;
}

interface Options {
  delayMs?: number;
}

/** True when an autosave may run now. */
export function shouldAutosave(controller: SaveController): boolean {
  const state = getState();
  if (!isDirty(state) || state.meta.projectId === null) return false;
  const ui = controller.getSnapshot();
  return ui.phase !== 'saving' && ui.phase !== 'conflict' && !ui.authExpired;
}

export function startAutosave(controller: SaveController, options: Options = {}): Autosave {
  const delay = options.delayMs ?? AUTOSAVE_DELAY_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastVersion = getState().meta.version;

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      if (shouldAutosave(controller)) {
        void controller.save();
      } else if (isDirty() && getState().meta.projectId !== null && controller.getSnapshot().phase === 'saving') {
        // A save is running and there are newer edits. Look again later, so those edits are not left behind.
        schedule();
      }
    }, delay);
  };

  // A project that is already unsaved when autosave starts (for example after going back to the studio) gets a timer.
  if (isDirty()) schedule();

  const unsubscribe = subscribeToStore((state) => {
    // Only a change to the project restarts the wait. Saving or renaming bookkeeping does not.
    if (state.meta.version === lastVersion) return;
    lastVersion = state.meta.version;
    if (isDirty(state)) schedule();
    else clear();
  });

  return {
    stop() {
      clear();
      unsubscribe();
    },
  };
}
