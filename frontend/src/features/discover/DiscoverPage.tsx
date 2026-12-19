// [56.7] The Discover page: the public feed of published songs, newest or most liked (Req 26.10, 26.11).
import { useCallback, useState } from 'react';
import { songsApi, type FeedSort, type SongsApi } from '../../api/songsClient';
import { VIEW_HASH } from '../../app/useHashRoute';
import { SongList } from './SongList';
import './discover.css';

interface Props {
  isAnonymous: boolean;
  /** Injected in tests. */
  api?: SongsApi;
}

const SORTS: { value: FeedSort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'popular', label: 'Most liked' },
];

export function DiscoverPage({ isAnonymous, api = songsApi }: Props) {
  const [sort, setSort] = useState<FeedSort>('newest');
  // useCallback: SongList reloads when `load` changes, so it must only change with the sort.
  const load = useCallback((page: number, pageSize: number) => api.listSongs(sort, page, pageSize), [api, sort]);

  return (
    <section className="discover-page" aria-labelledby="discover-title">
      {/* ---- [56.7] header: title, sort switch, link to my bookmarks ---- */}
      <header className="discover-header">
        <div>
          <h1 id="discover-title">Discover</h1>
          <p className="discover-intro">
            Loops other people published. Listen, like, bookmark, or copy one into your projects to remix it.
          </p>
        </div>
        <div className="discover-tools">
          <div className="sort-switch" role="group" aria-label="Sort songs">
            {SORTS.map((s) => (
              <button
                key={s.value}
                type="button"
                className="btn-ghost"
                aria-pressed={sort === s.value}
                onClick={() => setSort(s.value)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <a href={VIEW_HASH.bookmarks}>My bookmarks</a>
        </div>
      </header>

      {/* ---- [56.7] the feed itself ---- */}
      {/* key={sort}: a new sort is a fresh list that starts again at page 1 */}
      <SongList
        key={sort}
        load={load}
        api={api}
        isAnonymous={isAnonymous}
        emptyTitle="No songs yet"
        emptyText="Nobody has published a song yet. Make a loop in the studio and publish it from the Publish panel."
      />
    </section>
  );
}
