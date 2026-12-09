// "Export MIDI" button (Req 13.1, 13.4, 13.5, P1). Builds the file from the open Project and downloads it.
// It only reads the Project_Store, so it never changes the Project and adds no undo step.
import { useEffect, useRef, useState } from 'react';
import { exportMidi, EXPORT_FAILED, midiFileName } from '../../domain/midiExport';
import { getState } from '../../store/projectStore';
import { downloadBytes } from '../../ui/download';
import { DownloadIcon } from '../../ui/Icons';

const MIME = 'audio/midi';
const NOTICE_MS = 6000;

interface Props {
  /** Tests inject a fake. The default starts a real browser download. */
  download?: (bytes: Uint8Array, fileName: string, mimeType: string) => void;
}

export function ExportMidiButton({ download = downloadBytes }: Props) {
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const show = (kind: 'info' | 'error', text: string) => {
    setNotice({ kind, text });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const run = () => {
    const { doc, meta } = getState();
    const result = exportMidi(doc);
    if (!result.ok) {
      show(result.reason === 'empty' ? 'info' : 'error', result.message);
      return;
    }
    try {
      download(result.bytes, midiFileName(meta.name), MIME);
      setNotice(null);
    } catch {
      show('error', EXPORT_FAILED); // no file was offered
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn-ghost project-export"
        aria-label="Export MIDI file"
        title="Download your song as a MIDI file to open in another music program (muted tracks are included)"
        onClick={run}
      >
        <DownloadIcon />
      </button>
      {notice && (
        <span role={notice.kind === 'error' ? 'alert' : 'status'} className="project-export-notice" data-kind={notice.kind}>
          {notice.text}
        </span>
      )}
    </>
  );
}
