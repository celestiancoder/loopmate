// [56.7] A paged list of song cards with "Load more". Used by the feed and by the bookmarks page.
import { useCallback, useEffect, useState } from 'react';
import type { Page } from '../../api/storageAdapter';
import { describeSongError, type SongsApi, type SongSummary } from '../../api/songsClient';
import { LoadingStatus } from '../../ui/Feedback';
import { SongCard } from './SongCard';

export const PAGE_SIZE = 20;

// To start again from page 1 (for example when the sort changes), render it with a new `key`.
interface Props {
  /** Loads one page (1-based). */
  load: (page: number, pageSize: number) => Promise<Page<SongSummary>>;
  api: SongsApi;
  isAnonymous: boolean;
  emptyTitle: string;
  emptyText: string;
}

type Status = 'loading' | 'ready' | 'error';

export function SongList({ load, api, isAnonymous, emptyTitle, emptyText }: Props) {
  const [items, setItems] = useState<SongSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0); // bumped by "Try again"

  // ---- [56.7] first page: on mount and on "Try again" ----
  // A new sort remounts this component (the parent passes key={sort}), so the state starts as
  // 'loading' again without setting it inside the effect.
  useEffect(() => {
    let current = true; // ignore an answer that arrives after this list was replaced
    load(1, PAGE_SIZE)
      .then((p) => {
        if (!current) return;
        setItems(p.items);
        setTotal(p.total);
        setPage(1);
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (!current) return;
        setError(describeSongError(e));
        setStatus('error');
      });
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const retry = () => {
    setStatus('loading');
    setError(null);
    setAttempt((n) => n + 1);
  };

  // ---- [56.7] "Load more": the next page is appended. A song already shown is skipped, which can happen
  // when new songs were published in between and pushed older ones to the next page. ----
  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setError(null);
    load(page + 1, PAGE_SIZE)
      .then((p) => {
        setItems((old) => {
          const seen = new Set(old.map((s) => s.id));
          return [...old, ...p.items.filter((s) => !seen.has(s.id))];
        });
        setTotal(p.total);
        setPage(page + 1);
      })
      .catch((e: unknown) => setError(describeSongError(e)))
      .finally(() => setLoadingMore(false));
  }, [load, page]);

  // ---- [56.7] what to show ----
  if (status === 'loading') return <LoadingStatus>Loading songs...</LoadingStatus>;
  if (status === 'error') {
    return (
      <div className="notice notice-error" role="alert">
        <p>{error}</p>
        <button type="button" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">{emptyTitle}</p>
        <p>{emptyText}</p>
      </div>
    );
  }
  return (
    <>
      <div className="song-grid">
        {items.map((song) => (
          <SongCard key={song.id} song={song} api={api} isAnonymous={isAnonymous} />
        ))}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {page * PAGE_SIZE < total && (
        <button type="button" className="song-more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading...' : 'Load more'}
        </button>
      )}
    </>
  );
}
