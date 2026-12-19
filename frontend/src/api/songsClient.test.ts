// [56.6] Songs client tests. A fake fetch stands in for the server, so nothing leaves the test.
import { describe, expect, it, vi } from 'vitest';
import { createApiClient, type AuthLike } from './client';
import {
  AccountRequiredError,
  copySong,
  describeSongError,
  getPublished,
  getSong,
  listBookmarks,
  listSongs,
  NetworkError,
  NotFoundError,
  PublishLimitError,
  publishProject,
  setBookmark,
  setLike,
  unpublishProject,
} from './songsClient';

const json = (status: number, body: unknown = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const err = (code: string, message = 'm') => ({ error: { code, message, requestId: 'r' } });

function setup(f: (req: Request) => Promise<Response>) {
  const spy = vi.fn(f);
  const auth: AuthLike = {
    getSession: async () => ({ data: { session: { access_token: 'tok' } } }),
    refreshSession: async () => ({ data: { session: null }, error: new Error('x') }),
    signOut: async () => ({}),
  };
  const client = createApiClient({ baseUrl: 'http://x', auth: () => auth, fetch: spy as unknown as typeof fetch });
  const request = (i = 0) => spy.mock.calls[i]![0];
  return { client, spy, request };
}

const SONG = '11111111-1111-4111-8111-111111111111';
const PID = '22222222-2222-4222-8222-222222222222';
const status = {
  songId: SONG,
  title: 'Night drive',
  description: '',
  creditName: null,
  publishedAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};
const document = {
  schemaVersion: 1,
  settings: { bpm: 120, key: 0, scale: 'major', loop: { bars: 4, enabled: true } },
  tracks: [
    {
      id: 't1',
      name: 'Bass',
      type: 'bass',
      voicePreset: 'default',
      mixer: { volume: 0.8, mute: false, solo: false },
      notes: [],
      drumPattern: null,
    },
  ],
};

describe('[56.6] owner side', () => {
  it('getPublished returns the status, or null when not published', async () => {
    const ok = setup(async () => json(200, status));
    expect(await getPublished(PID, ok.client)).toEqual(status);
    expect(ok.request().url).toBe(`http://x/api/v1/projects/${PID}/published`);
    expect(ok.request().headers.get('Authorization')).toBe('Bearer tok');

    const missing = setup(async () => json(404, err('not_found')));
    expect(await getPublished(PID, missing.client)).toBeNull();
  });

  it('publishProject sends PUT with the body and tells first publish (201) from republish (200)', async () => {
    const first = setup(async () => json(201, status));
    const res = await publishProject(PID, { title: 'Night drive', description: 'x', creditName: null }, first.client);
    expect(res).toEqual({ status, created: true });
    expect(first.request().method).toBe('PUT');
    expect(await first.request().json()).toEqual({ title: 'Night drive', description: 'x', creditName: null });

    const again = setup(async () => json(200, status));
    expect((await publishProject(PID, { title: 'Night drive', description: '' }, again.client)).created).toBe(false);
  });

  it('maps account_required and publish_limit to their own errors', async () => {
    const guest = setup(async () => json(403, err('account_required', 'Publishing needs a real account.')));
    await expect(publishProject(PID, { title: 't', description: '' }, guest.client)).rejects.toBeInstanceOf(AccountRequiredError);
    const full = setup(async () => json(409, err('publish_limit', 'At most 50.')));
    const e = await publishProject(PID, { title: 't', description: '' }, full.client).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PublishLimitError);
    expect(describeSongError(e)).toBe('At most 50.');
  });

  it('unpublishProject sends DELETE', async () => {
    const t = setup(async () => json(204));
    await unpublishProject(PID, t.client);
    expect(t.request().method).toBe('DELETE');
    expect(t.request().url).toBe(`http://x/api/v1/projects/${PID}/published`);
  });
});

describe('[56.6] public side', () => {
  it('listSongs sends sort and paging as query parameters', async () => {
    const page = { items: [], total: 0, page: 2, pageSize: 10 };
    const t = setup(async () => json(200, page));
    expect(await listSongs('popular', 2, 10, t.client)).toEqual(page);
    const url = new URL(t.request().url);
    expect(url.pathname).toBe('/api/v1/songs');
    expect(Object.fromEntries(url.searchParams)).toEqual({ sort: 'popular', page: '2', pageSize: '10' });
  });

  it('getSong returns the detail, and a missing song is NotFoundError', async () => {
    const detail = { id: SONG, title: 'x', document };
    const t = setup(async () => json(200, detail));
    expect((await getSong(SONG, t.client)).document.settings.bpm).toBe(120);
    const gone = setup(async () => json(404, err('not_found')));
    const e = await getSong(SONG, gone.client).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NotFoundError);
    expect(describeSongError(e)).toBe('This song is not available any more.');
  });

  it('listBookmarks calls /me/bookmarks', async () => {
    const t = setup(async () => json(200, { items: [], total: 0, page: 1, pageSize: 20 }));
    await listBookmarks(1, 20, t.client);
    expect(new URL(t.request().url).pathname).toBe('/api/v1/me/bookmarks');
  });

  it('setLike and setBookmark use PUT to add and DELETE to remove', async () => {
    const t = setup(async () => json(204));
    await setLike(SONG, true, t.client);
    await setLike(SONG, false, t.client);
    await setBookmark(SONG, true, t.client);
    await setBookmark(SONG, false, t.client);
    const calls = t.spy.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
    expect(calls).toEqual([
      `PUT /api/v1/songs/${SONG}/like`,
      `DELETE /api/v1/songs/${SONG}/like`,
      `PUT /api/v1/songs/${SONG}/bookmark`,
      `DELETE /api/v1/songs/${SONG}/bookmark`,
    ]);
  });

  it('a guest like is AccountRequiredError', async () => {
    const t = setup(async () => json(403, err('account_required')));
    await expect(setLike(SONG, true, t.client)).rejects.toBeInstanceOf(AccountRequiredError);
  });

  it('copySong returns a checked StoredProject', async () => {
    const stored = { id: PID, name: 'x (copy)', revision: 1, createdAt: 'a', updatedAt: 'b', document };
    const t = setup(async () => json(201, stored));
    const copy = await copySong(SONG, t.client);
    expect(copy.name).toBe('x (copy)');
    expect(t.request().method).toBe('POST');
  });

  it('a network failure reads as a connection problem, not a saving problem', async () => {
    const t = setup(async () => {
      throw new TypeError('offline');
    });
    const e = await listSongs('newest', 1, 20, t.client).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NetworkError);
    expect(describeSongError(e)).toMatch(/could not reach the server/i);
  });
});
