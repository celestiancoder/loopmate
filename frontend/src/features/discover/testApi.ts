// [56.7] Test helpers: a fake SongsApi (every call is a vi.fn) and sample songs. Test-only file.
import { vi } from 'vitest';
import type { SongDetail, SongsApi, SongSummary } from '../../api/songsClient';
import { createDefaultDocument } from '../../store/projectStore';

export function fakeApi(overrides: Partial<SongsApi> = {}): SongsApi {
  return {
    getPublished: vi.fn().mockResolvedValue(null),
    publishProject: vi.fn(),
    unpublishProject: vi.fn().mockResolvedValue(undefined),
    listSongs: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    getSong: vi.fn(),
    listBookmarks: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    setLike: vi.fn().mockResolvedValue(undefined),
    setBookmark: vi.fn().mockResolvedValue(undefined),
    copySong: vi.fn(),
    ...overrides,
  } as SongsApi;
}

let n = 0;
export function song(fields: Partial<SongSummary> = {}): SongSummary {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title: `Song ${n}`,
    creditName: 'A Loopmate creator',
    bpm: 120,
    key: 0,
    scale: 'major',
    loopBars: 4,
    layers: ['bass', 'drums'],
    likeCount: 0,
    likedByMe: false,
    bookmarkedByMe: false,
    isMine: false,
    publishedAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    ...fields,
  };
}

export function songDetail(fields: Partial<SongDetail> = {}): SongDetail {
  return { ...song(), description: '', document: createDefaultDocument(), ...fields };
}

/** A promise you resolve or reject from the test, to look at the screen while a request is pending. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
