import { useState } from 'react';
import type { StorageAdapter } from '../../api/storageAdapter';
import { LoadingStatus, Spinner } from '../../ui/Feedback';
import { ExportMidiButton } from './ExportMidiButton';
import { ProjectFileButtons } from './ProjectFileButtons';
import { Modal } from '../../ui/Modal';
import { saveStatusText, type SaveController } from './saveController';
import { getDefaultStorage, useAutosave, useBeforeUnloadWarning, useDirty, useSaveUi } from './useSaveController';

interface Props {
  /** Injected in tests. The app uses the shared API-backed pair. */
  storage?: { adapter: StorageAdapter; controller: SaveController };
}

/** Compact bar: Save button, save status and Open demo. The Projects list is opened from the sidebar (Req 12.1 to 12.7, 12.9, 12.18). */
export function ProjectBar({ storage }: Props) {
  const { controller } = storage ?? getDefaultStorage();
  const ui = useSaveUi(controller);
  const dirty = useDirty();
  const [demoConfirm, setDemoConfirm] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  useBeforeUnloadWarning(dirty);
  useAutosave(controller);

  const reloadServer = async () => {
    setReloading(true);
    try {
      await controller.reloadServerVersion();
    } finally {
      setReloading(false);
    }
  };

  const openDemo = async () => {
    setDemoBusy(true);
    try {
      await controller.openDemo();
    } finally {
      setDemoBusy(false);
    }
  };

  const requestDemo = () => {
    if (dirty) setDemoConfirm(true);
    else void openDemo();
  };

  const saving = ui.phase === 'saving';
  const retry = ui.phase === 'failed' || ui.phase === 'unavailable';

  return (
    <div className="project-bar">
      <button type="button" className="btn-primary" onClick={() => void controller.save()} disabled={saving} aria-busy={saving}>
        {saving && !demoBusy && <Spinner />}
        {retry ? 'Try saving again' : 'Save'}
      </button>
      <span role="status" aria-live="polite" data-testid="save-status" data-phase={ui.phase} data-dirty={dirty}>
        {saveStatusText(ui, dirty)}
      </span>
      <button type="button" className="btn-ghost" onClick={requestDemo} disabled={saving} aria-busy={demoBusy}>
        Open demo
      </button>
      <ExportMidiButton />
      <ProjectFileButtons />
      {ui.phase === 'unavailable' && <span className="project-export-notice">You can still save a copy to your computer.</span>}
      {demoBusy && <LoadingStatus className="busy-note">Opening the demo...</LoadingStatus>}
      {demoConfirm && (
        <Modal role="alertdialog" label="Please confirm" onEscape={() => setDemoConfirm(false)}>
          <p>You have unsaved changes. Open the demo and lose them?</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setDemoConfirm(false)} autoFocus>
              Keep it
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                setDemoConfirm(false);
                void openDemo();
              }}
            >
              Open anyway
            </button>
          </div>
        </Modal>
      )}
      {ui.message && ui.phase !== 'conflict' && (
        <p role="alert" className="project-notice">
          {ui.message}{' '}
          <button type="button" className="btn-ghost" onClick={controller.dismiss}>
            Dismiss
          </button>
        </p>
      )}
      {ui.phase === 'conflict' && (
        <Modal role="alertdialog" label="Project changed elsewhere" onEscape={controller.dismiss}>
          <p>This project was changed somewhere else. Nothing has been overwritten. What would you like to do?</p>
          {reloading && <LoadingStatus>Loading the server version...</LoadingStatus>}
          {ui.message && !reloading && (
            <p role="alert" className="notice notice-error">
              {ui.message}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" onClick={() => void controller.saveAsCopy()} disabled={reloading}>
              Save as copy
            </button>
            <button type="button" onClick={() => void reloadServer()} disabled={reloading} aria-busy={reloading}>
              Reload server version
            </button>
            <button type="button" className="btn-ghost" onClick={controller.dismiss}>
              Decide later
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
