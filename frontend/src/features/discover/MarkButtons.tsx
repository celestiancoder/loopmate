// [56.7] Like and bookmark buttons with an optimistic update (design: "Optimistic like button").
//
// Optimistic means: the heart flips and the count changes AT ONCE, before the server answers, so the
// button feels instant. If the request then fails, the old state is put back (rollback) and a short
// message explains why. The server calls are idempotent (PUT adds, DELETE removes), so a retry is safe.
import { useState } from 'react';
import { AccountRequiredError, describeSongError, type SongsApi } from '../../api/songsClient';
import { BookmarkIcon, HeartIcon } from '../../ui/Icons';
import { GUEST_LIKE } from './songText';

interface MarkProps {
  songId: string;
  api: SongsApi;
}

// ---- [56.7] shared logic: flip now, send, roll back on failure ----

function useOptimisticToggle(initial: boolean, send: (on: boolean) => Promise<void>, onFlip?: (on: boolean) => void) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (failureText: (next: boolean, e: unknown) => string) => {
    if (busy) return; // one request at a time, so the state cannot get out of order
    const next = !on;
    setOn(next); // 1. optimistic: show the new state now
    onFlip?.(next);
    setError(null);
    setBusy(true);
    send(next) // 2. tell the server
      .catch((e: unknown) => {
        setOn(!next); // 3. it failed: put the old state back
        onFlip?.(!next);
        setError(failureText(next, e));
      })
      .finally(() => setBusy(false));
  };
  return { on, toggle, error, setError };
}

// ---- [56.7] Like: heart and count. Guests see a message instead of a request (Req 26.7) ----

export function LikeButton({ songId, api, liked, count, isAnonymous }: MarkProps & { liked: boolean; count: number; isAnonymous: boolean }) {
  const [shown, setShown] = useState(count);
  const like = useOptimisticToggle(
    liked,
    (on) => api.setLike(songId, on),
    (on) => setShown((c) => Math.max(0, c + (on ? 1 : -1))),
  );

  const click = () => {
    if (isAnonymous) {
      like.setError(GUEST_LIKE);
      return;
    }
    like.toggle((next, e) =>
      e instanceof AccountRequiredError ? GUEST_LIKE : `Could not ${next ? 'like' : 'unlike'} this song. ${describeSongError(e)}`,
    );
  };

  return (
    <span className="mark">
      <button
        type="button"
        className="btn-ghost mark-btn"
        data-kind="like"
        aria-pressed={like.on}
        aria-label={`Like (${shown} ${shown === 1 ? 'like' : 'likes'})`}
        onClick={click}
      >
        <HeartIcon filled={like.on} />
        <span aria-hidden="true">{shown}</span>
      </button>
      {like.error && (
        <span className="mark-error" role="alert">
          {like.error}
        </span>
      )}
    </span>
  );
}

// ---- [56.7] Bookmark: private, so no count. Guests may bookmark (Req 26.14) ----

export function BookmarkButton({ songId, api, bookmarked }: MarkProps & { bookmarked: boolean }) {
  const mark = useOptimisticToggle(bookmarked, (on) => api.setBookmark(songId, on));
  const click = () =>
    mark.toggle((next, e) => `Could not ${next ? 'bookmark' : 'remove the bookmark of'} this song. ${describeSongError(e)}`);

  return (
    <span className="mark">
      <button
        type="button"
        className="btn-ghost mark-btn"
        data-kind="bookmark"
        aria-pressed={mark.on}
        aria-label="Bookmark"
        title={mark.on ? 'Bookmarked. Only you can see your bookmarks.' : 'Bookmark (only you can see it)'}
        onClick={click}
      >
        <BookmarkIcon filled={mark.on} />
      </button>
      {mark.error && (
        <span className="mark-error" role="alert">
          {mark.error}
        </span>
      )}
    </span>
  );
}
