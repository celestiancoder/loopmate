// [56.8] Publish panel in the studio (Req 26.1, 26.3, 26.5, 26.7, 26.18).
//
// Shows whether the open project is published, a small form (title, description, credit name), and
// "Publish" / "Update public version" / "Unpublish". The server copies the SAVED project, so the
// buttons are off while the project is unsaved or has unsaved changes, with a sentence saying why.
import { useEffect, useState, type FormEvent } from 'react';
import { describeSongError, songsApi, type PublishedStatus, type SongsApi } from '../../api/songsClient';
import { songHash } from '../../app/useHashRoute';
import { isDirty, useProjectStore } from '../../store/projectStore';
import { Modal } from '../../ui/Modal';
import { formatWhen, GUEST_PUBLISH } from './songText';
import './discover.css';

const TITLE_MAX = 100;
const DESCRIPTION_MAX = 280;
const CREDIT_MAX = 40;

interface Props {
  isAnonymous: boolean;
  api?: SongsApi;
}

type Message = { kind: 'status' | 'alert'; text: string } | null;

// ---- [56.8] outer part: reads the store (selectors, no copy of the document) ----
// Opening another project (or a guest turning into a real account) gives the inner panel a new `key`,
// so it starts fresh: status "Checking...", the form filled again for that project.
export function PublishPanel({ isAnonymous, api = songsApi }: Props) {
  const projectId = useProjectStore((s) => s.meta.projectId);
  const projectName = useProjectStore((s) => s.meta.name);
  const dirty = useProjectStore((s) => isDirty(s));
  return (
    <PublishPanelBody
      key={`${projectId ?? 'unsaved'}:${isAnonymous}`}
      projectId={projectId}
      projectName={projectName}
      dirty={dirty}
      isAnonymous={isAnonymous}
      api={api}
    />
  );
}

interface BodyProps {
  projectId: string | null;
  projectName: string;
  dirty: boolean;
  isAnonymous: boolean;
  api: SongsApi;
}

function PublishPanelBody({ projectId, projectName, dirty, isAnonymous, api }: BodyProps) {
  const canCheck = Boolean(projectId) && !isAnonymous;
  // undefined = still loading, null = not published
  const [status, setStatus] = useState<PublishedStatus | null | undefined>(canCheck ? undefined : null);
  const [title, setTitle] = useState(projectName.slice(0, TITLE_MAX));
  const [description, setDescription] = useState('');
  const [credit, setCredit] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [confirming, setConfirming] = useState(false);

  // ---- [56.8] load the status of the open project once; fill the form from it ----
  useEffect(() => {
    if (!canCheck || !projectId) return;
    let current = true;
    api
      .getPublished(projectId)
      .then((s) => {
        if (!current) return;
        setStatus(s);
        setTitle(s?.title ?? projectName.slice(0, TITLE_MAX));
        setDescription(s?.description ?? '');
        setCredit(s?.creditName ?? '');
      })
      .catch((e: unknown) => {
        if (!current) return;
        setStatus(null);
        setMessage({ kind: 'alert', text: `Could not check if this project is published. ${describeSongError(e)}` });
      });
    return () => {
      current = false;
    };
    // projectName is only the starting title, so a rename does not reload the status.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectId, canCheck]);

  // ---- [56.8] why publishing is not possible right now (first reason wins) ----
  const blocked = isAnonymous
    ? GUEST_PUBLISH
    : !projectId
      ? 'Save the project first. Only a saved project can be published.'
      : dirty
        ? 'Save your changes first. The public version is copied from the saved project.'
        : null;

  // ---- [56.8] Publish or Update public version ----
  const publish = (e: FormEvent) => {
    e.preventDefault();
    if (blocked || !projectId || busy) return;
    setBusy(true);
    setMessage(null);
    api
      .publishProject(projectId, { title: title.trim(), description: description.trim(), creditName: credit.trim() || null })
      .then(({ status: s, created }) => {
        setStatus(s);
        setTitle(s.title);
        setDescription(s.description);
        setCredit(s.creditName ?? '');
        setMessage({
          kind: 'status',
          text: created ? 'Published. Everyone signed in can now find it in Discover.' : 'Updated the public version.',
        });
      })
      .catch((err: unknown) => setMessage({ kind: 'alert', text: describeSongError(err) }))
      .finally(() => setBusy(false));
  };

  // ---- [56.8] Unpublish, after a confirmation ----
  const unpublish = () => {
    if (!projectId) return;
    setConfirming(false);
    setBusy(true);
    setMessage(null);
    api
      .unpublishProject(projectId)
      .then(() => {
        setStatus(null);
        setMessage({ kind: 'status', text: 'Unpublished. It is no longer in Discover.' });
      })
      .catch((err: unknown) => setMessage({ kind: 'alert', text: `Could not unpublish. ${describeSongError(err)}` }))
      .finally(() => setBusy(false));
  };

  const published = status != null;
  const disabled = Boolean(blocked) || busy || status === undefined;

  return (
    <section className="publish-panel" aria-label="Publish">
      <h2>Publish</h2>
      {/* ---- [56.8] status line (Req 26.18) ---- */}
      <p className="publish-status" data-testid="publish-status">
        {status === undefined ? (
          'Checking...'
        ) : published ? (
          <>
            Published, last updated {formatWhen(status.updatedAt)}. <a href={songHash(status.songId)}>View it</a>
          </>
        ) : (
          'Not published'
        )}
      </p>
      {blocked && <p className="publish-blocked">{blocked}</p>}

      {/* ---- [56.8] the form ---- */}
      {!isAnonymous && (
        <form className="publish-form" onSubmit={publish}>
          <label>
            Title
            <input
              value={title}
              maxLength={TITLE_MAX}
              required
              onChange={(e) => setTitle(e.target.value)}
              disabled={disabled}
            />
          </label>
          <label>
            Description (optional)
            <textarea
              value={description}
              maxLength={DESCRIPTION_MAX}
              rows={2}
              onChange={(e) => setDescription(e.target.value)}
              disabled={disabled}
            />
          </label>
          <label>
            Credit name (optional)
            <input
              value={credit}
              maxLength={CREDIT_MAX}
              placeholder="A Loopmate creator"
              onChange={(e) => setCredit(e.target.value)}
              disabled={disabled}
            />
          </label>
          <p className="publish-note">
            Public: the saved notes, tempo, key, title, description and credit name. Never public: your email, the
            project name or your AI history.
          </p>
          <div className="publish-actions">
            <button type="submit" className="btn-primary" disabled={disabled || !title.trim()}>
              {published ? 'Update public version' : 'Publish'}
            </button>
            {published && (
              <button type="button" className="btn-danger" onClick={() => setConfirming(true)} disabled={busy}>
                Unpublish
              </button>
            )}
          </div>
        </form>
      )}
      {message && <p role={message.kind}>{message.text}</p>}

      {/* ---- [56.8] unpublish confirmation ---- */}
      {confirming && (
        <Modal role="alertdialog" label="Unpublish this song?" onEscape={() => setConfirming(false)}>
          <p>Unpublish this song? It disappears from Discover, and its likes and bookmarks are removed. Your project stays.</p>
          <div className="modal-actions">
            <button type="button" onClick={() => setConfirming(false)} autoFocus>
              Keep it public
            </button>
            <button type="button" className="btn-danger" onClick={unpublish}>
              Unpublish
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
