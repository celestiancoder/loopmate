// Undo and redo buttons plus Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z (Req 3.11).
// The history lives in the store; this component only calls the `undo` and `redo` actions and
// then drops UI selections that no longer exist (the Track or Notes may have been undone away).
import { useCallback, useEffect } from 'react';
import { redo, undo } from '../../store/actions';
import { useHistoryInfo } from '../../store/history';
import { getState } from '../../store/projectStore';
import { uiStore } from '../../store/uiStore';
import { RedoIcon, UndoIcon } from '../../ui/Icons';

/** True when the key press belongs to something the user is typing in. */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
}

/** Keeps the selected Track and Notes valid after the Project changed under them. */
function pruneSelection(): void {
  const { tracks } = getState().doc;
  const ui = uiStore.getState();
  const track = tracks.find((t) => t.id === ui.selectedTrackId);
  if (!track) {
    if (ui.selectedTrackId !== null) ui.selectTrack(tracks[0]?.id ?? null);
    return;
  }
  const alive = new Set(track.notes.map((n) => n.id));
  const kept = ui.selectedNoteIds.filter((id) => alive.has(id));
  if (kept.length !== ui.selectedNoteIds.length) ui.setSelectedNoteIds(kept);
}

export function UndoRedoControls() {
  const canUndo = useHistoryInfo((h) => h.canUndo);
  const canRedo = useHistoryInfo((h) => h.canRedo);
  const undoName = useHistoryInfo((h) => h.undoName);
  const redoName = useHistoryInfo((h) => h.redoName);

  const doUndo = useCallback(() => {
    if (undo().ok) pruneSelection();
  }, []);
  const doRedo = useCallback(() => {
    if (redo().ok) pruneSelection();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        doUndo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doUndo, doRedo]);

  return (
    <div className="undo-redo" role="group" aria-label="Undo and redo">
      <button
        type="button"
        className="transport-btn"
        aria-label="Undo"
        disabled={!canUndo}
        title={canUndo ? `Undo (Ctrl+Z)${undoName ? `: ${undoName}` : ''}` : 'Nothing to undo'}
        onClick={doUndo}
      >
        <UndoIcon />
      </button>
      <button
        type="button"
        className="transport-btn"
        aria-label="Redo"
        disabled={!canRedo}
        title={canRedo ? `Redo (Ctrl+Y)${redoName ? `: ${redoName}` : ''}` : 'Nothing to redo'}
        onClick={doRedo}
      >
        <RedoIcon />
      </button>
    </div>
  );
}
