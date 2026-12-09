// Project file buttons (Req 12.15, 12.16, 17.6, P1): save a copy of the project as a JSON file, and open one.
// Nothing here talks to the server, so both work when the API is unreachable.
// A bad file changes nothing and shows a message that names the problem.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { MAX_PROJECT_FILE_BYTES, parseProjectFile, projectFileName, serializeProject } from '../../domain/projectFile';
import { importProject } from '../../store/actions';
import { getState, isDirty } from '../../store/projectStore';
import { downloadBytes } from '../../ui/download';
import { FileDownIcon, UploadIcon } from '../../ui/Icons';
import { Modal } from '../../ui/Modal';

const NOTICE_MS = 8000;
const EXPORT_FAILED = 'Could not create the file. Your project was not changed.';
const READ_FAILED = 'Could not read that file. Nothing was changed.';
const TOO_LARGE = `That file is too large. Project files can be up to ${MAX_PROJECT_FILE_BYTES / (1024 * 1024)} MB. Nothing was changed.`;

interface Props {
  /** Tests inject fakes. The defaults use the browser. */
  download?: (bytes: Uint8Array, fileName: string, mimeType: string) => void;
  readText?: (file: File) => Promise<string>;
}

/** Reads a file as text. FileReader works in every supported browser. */
export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

/** `My song.loopmate.json` becomes `My song`. */
const nameFromFile = (fileName: string): string => fileName.replace(/\.loopmate\.json$/i, '').replace(/\.json$/i, '').trim();

interface Notice {
  kind: 'info' | 'error';
  text: string;
}

export function ProjectFileButtons({ download = downloadBytes, readText = readFileText }: Props) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState<{ name: string; document: Parameters<typeof importProject>[1] } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const show = (kind: Notice['kind'], text: string) => {
    setNotice({ kind, text });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const exportFile = () => {
    try {
      const { doc, meta } = getState();
      const bytes = new TextEncoder().encode(serializeProject(meta.name, doc));
      download(bytes, projectFileName(meta.name), 'application/json');
      setNotice(null);
    } catch {
      show('error', EXPORT_FAILED);
    }
  };

  const open = (name: string, document: Parameters<typeof importProject>[1]) => {
    const result = importProject(name, document);
    if (!result.ok) {
      show('error', `${result.error.message} Nothing was changed.`);
      return;
    }
    show('info', `Opened "${name}". It is not saved yet. Press Save to keep it.`);
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be chosen again
    if (!file) return;
    if (file.size > MAX_PROJECT_FILE_BYTES) {
      show('error', TOO_LARGE);
      return;
    }
    let text: string;
    try {
      text = await readText(file);
    } catch {
      show('error', READ_FAILED);
      return;
    }
    const parsed = parseProjectFile(text, nameFromFile(file.name) || undefined);
    if (!parsed.ok) {
      show('error', `${parsed.message} Nothing was changed.`);
      return;
    }
    if (isDirty()) setPending({ name: parsed.name, document: parsed.document });
    else open(parsed.name, parsed.document);
  };

  return (
    <>
      <button
        type="button"
        className="btn-ghost project-export"
        aria-label="Save project file"
        title="Save a copy of this project as a file on your computer. Works without a connection."
        onClick={exportFile}
      >
        <FileDownIcon />
      </button>
      <button
        type="button"
        className="btn-ghost project-export"
        aria-label="Open project file"
        title="Open a project file you saved before. It opens as a new, unsaved project."
        onClick={() => inputRef.current?.click()}
      >
        <UploadIcon />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        aria-label="Project file to open"
        hidden
        onChange={(e) => void onFile(e)}
      />
      {notice && (
        <span role={notice.kind === 'error' ? 'alert' : 'status'} className="project-export-notice" data-kind={notice.kind}>
          {notice.text}
        </span>
      )}
      {pending && (
        <Modal role="alertdialog" label="Please confirm" onEscape={() => setPending(null)}>
          <p>You have unsaved changes. Open the file and lose them?</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setPending(null)} autoFocus>
              Keep it
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                const p = pending;
                setPending(null);
                open(p.name, p.document);
              }}
            >
              Open anyway
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
