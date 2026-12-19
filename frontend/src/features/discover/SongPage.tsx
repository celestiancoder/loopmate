// [56.7] One published song: facts, description, Listen, Copy to my projects, like and bookmark
// (Req 26.15, 26.16, 26.17). All server text is rendered as plain React text, never HTML.
import { useEffect, useState } from 'react';
import { describeSongError, songsApi, type SongDetail, type SongsApi } from '../../api/songsClient';
import { VIEW_HASH } from '../../app/useHashRoute';
import type { StoredProject } from '../../domain/types';
import { LoadingStatus } from '../../ui/Feedback';
import { BookmarkButton, LikeButton } from './MarkButtons';
import { LayerChips } from './SongCard';
import { formatWhen, songFacts } from './songText';
import './discover.css';

interface Props {
  songId: string;
  isAnonymous: boolean;
  /** Opens the song in the studio as a new unsaved project. The app shell asks first if there are unsaved changes. */
  onListen: (song: SongDetail) => void;
  /** Opens the copy that was just saved in my projects (the app shell asks first, too). */
  onOpenCopy: (project: StoredProject) => void;
  /** A message from the app shell, for example when opening failed. */
  notice?: string | null;
  api?: SongsApi;
}

type Load = { state: 'loading' } | { state: 'ready'; song: SongDetail } | { state: 'error'; message: string };

export function SongPage({ songId, isAnonymous, onListen, onOpenCopy, notice, api = songsApi }: Props) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [copying, setCopying] = useState(false);
  const [copyMessage, setCopyMessage] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);

  // ---- [56.7] load the song. Another song id remounts this page (the app shell passes key={songId}),
  // so the state starts as 'loading' again by itself. ----
  useEffect(() => {
    let current = true;
    api
      .getSong(songId)
      .then((song) => {
        if (current) setLoad({ state: 'ready', song });
      })
      .catch((e: unknown) => {
        if (current) setLoad({ state: 'error', message: describeSongError(e) });
      });
    return () => {
      current = false;
    };
  }, [api, songId]);

  const back = (
    <a className="song-back" href={VIEW_HASH.discover}>
      Back to Discover
    </a>
  );

  if (load.state === 'loading') return <LoadingStatus>Loading the song...</LoadingStatus>;
  if (load.state === 'error') {
    return (
      <section className="discover-page">
        {back}
        <p className="notice notice-error" role="alert">
          {load.message}
        </p>
      </section>
    );
  }
  const { song } = load;

  // ---- [56.7] Copy to my projects: saved on the server first, then opened (Req 26.15) ----
  const copy = () => {
    setCopying(true);
    setCopyMessage(null);
    api
      .copySong(song.id)
      .then((project) => {
        setCopyMessage({ kind: 'status', text: `Saved a copy as "${project.name}" in your projects.` });
        onOpenCopy(project);
      })
      .catch((e: unknown) => setCopyMessage({ kind: 'alert', text: `Could not copy this song. ${describeSongError(e)}` }))
      .finally(() => setCopying(false));
  };

  return (
    <section className="discover-page song-page" aria-labelledby="song-title">
      {back}
      {/* ---- [56.7] what the song is ---- */}
      <header className="song-page-header">
        <h1 id="song-title">{song.title}</h1>
        <p className="song-card-credit">
          by {song.creditName}
          {song.isMine && <span className="song-mine"> · yours</span>}
        </p>
        <p className="song-card-facts">{songFacts(song)}</p>
        <LayerChips layers={song.layers} />
        <p className="song-page-date">Published {formatWhen(song.publishedAt)}</p>
      </header>
      {song.description && <p className="song-description">{song.description}</p>}

      {/* ---- [56.7] what you can do with it ---- */}
      <div className="song-page-actions">
        <button type="button" className="btn-primary" onClick={() => onListen(song)}>
          Listen in the studio
        </button>
        <button type="button" onClick={copy} disabled={copying}>
          {copying ? 'Copying...' : 'Copy to my projects'}
        </button>
        <LikeButton songId={song.id} api={api} liked={song.likedByMe} count={song.likeCount} isAnonymous={isAnonymous} />
        <BookmarkButton songId={song.id} api={api} bookmarked={song.bookmarkedByMe} />
      </div>
      <p className="discover-intro">
        Listen opens the song in the studio as a new, unsaved project. Copy saves it in your projects so you can remix it.
      </p>
      {copyMessage && <p role={copyMessage.kind}>{copyMessage.text}</p>}
      {notice && (
        <p className="field-error" role="alert">
          {notice}
        </p>
      )}
    </section>
  );
}
