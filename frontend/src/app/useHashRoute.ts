// A few views, no router library: the part of the URL after # picks the view.
// "#/" (or nothing) is the home page and "#/studio" is the studio. Back and forward work because
// the browser keeps each hash in its history.
//
// [56.6] Publishing added three views: "#/discover" (the public feed), "#/bookmarks" (my bookmarks) and
// "#/song/<id>" (one song). The song view is the only one that carries a value, the song id.
import { useCallback, useMemo, useSyncExternalStore } from 'react';

export type View = 'home' | 'studio' | 'discover' | 'bookmarks' | 'song';
/** Views without a value, so each has one fixed hash. */
export type PageView = Exclude<View, 'song'>;

export interface Route {
  view: View;
  /** Only for the 'song' view. */
  songId?: string;
}

export const VIEW_HASH: Record<PageView, string> = {
  home: '#/',
  studio: '#/studio',
  discover: '#/discover',
  bookmarks: '#/bookmarks',
};

/** [56.6] The hash of one song page. */
export const songHash = (songId: string): string => `#/song/${songId}`;

// A song id is a UUID. Anything else in "#/song/..." is treated as an unknown page (home), so a broken
// link never reaches the API.
const SONG_PATH = /^\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Reads a route from a hash string. Anything unknown is the home page. */
export function parseView(hash: string): Route {
  const path = hash.replace(/^#/, '').replace(/\/+$/, '');
  if (path === '/studio') return { view: 'studio' };
  if (path === '/discover') return { view: 'discover' };
  if (path === '/bookmarks') return { view: 'bookmarks' };
  const song = SONG_PATH.exec(path);
  if (song) return { view: 'song', songId: song[1]!.toLowerCase() };
  return { view: 'home' };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useHashRoute(): {
  view: View;
  songId: string | undefined;
  navigate: (view: PageView) => void;
  openSong: (songId: string) => void;
} {
  // The snapshot is the hash string (a stable primitive), parsed once per change.
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  const route = useMemo(() => parseView(hash), [hash]);

  const navigate = useCallback((next: PageView) => {
    if (window.location.hash !== VIEW_HASH[next]) window.location.hash = VIEW_HASH[next];
  }, []);
  const openSong = useCallback((songId: string) => {
    window.location.hash = songHash(songId);
  }, []);
  return { view: route.view, songId: route.songId, navigate, openSong };
}
