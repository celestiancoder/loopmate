// [56.7] My bookmarks: newest bookmark first, only visible to me (Req 26.14).
import { useCallback } from 'react';
import { songsApi, type SongsApi } from '../../api/songsClient';
import { VIEW_HASH } from '../../app/useHashRoute';
import { SongList } from './SongList';
import './discover.css';

interface Props {
  isAnonymous: boolean;
  api?: SongsApi;
}

export function BookmarksPage({ isAnonymous, api = songsApi }: Props) {
  const load = useCallback((page: number, pageSize: number) => api.listBookmarks(page, pageSize), [api]);
  return (
    <section className="discover-page" aria-labelledby="bookmarks-title">
      <header className="discover-header">
        <div>
          <h1 id="bookmarks-title">My bookmarks</h1>
          <p className="discover-intro">Only you can see your bookmarks.</p>
        </div>
        <div className="discover-tools">
          <a href={VIEW_HASH.discover}>Back to Discover</a>
        </div>
      </header>
      <SongList
        load={load}
        api={api}
        isAnonymous={isAnonymous}
        emptyTitle="No bookmarks yet"
        emptyText="Press the bookmark button on a song in Discover to find it here later."
      />
    </section>
  );
}
