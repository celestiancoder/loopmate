// [56.6] Songs client (Requirement 26): publishing, the public feed, likes, bookmarks and copy.
// Same shape as decisionsClient.ts: plain functions, an optional injected client as the last argument,
// wire types from the generated OpenAPI schema, and HTTP failures turned into typed errors by httpCall.
import type { ProjectDocument, StoredProject } from '../domain/types';
import { AuthExpiredError, getApiClient, type ApiClient } from './client';
import type { components } from './generated/schema';
import { ApiRequestError, call, need, NetworkError, NotFoundError, type HttpFailure } from './httpCall';
import { toStoredProject, type Page } from './storageAdapter';

export { AuthExpiredError } from './client';
export { ApiRequestError, NetworkError, NotFoundError } from './httpCall';

// ---- [56.6] types (taken from the generated schema, never hand-written) ----

export type SongSummary = components['schemas']['SongSummary'];
type WireSongDetail = components['schemas']['SongDetail'];
/** The song page. The document uses the domain type, so it can be opened in the studio. */
export type SongDetail = Omit<WireSongDetail, 'document'> & { document: ProjectDocument };
export type PublishedStatus = components['schemas']['PublishedStatus'];
export type PublishRequest = components['schemas']['PublishRequest'];
export type FeedSort = 'newest' | 'popular';

// ---- [56.6] typed errors for the two publishing-specific answers ----

/** 403 account_required: a guest tried to publish or like (Req 26.7). */
export class AccountRequiredError extends ApiRequestError {
  constructor(message: string) {
    super(403, 'account_required', message);
    this.name = 'AccountRequiredError';
  }
}

/** 409 publish_limit: the user already has 50 published songs (Req 26.6). */
export class PublishLimitError extends ApiRequestError {
  constructor(message: string) {
    super(409, 'publish_limit', message);
    this.name = 'PublishLimitError';
  }
}

function songsFailure(f: HttpFailure): Error | undefined {
  if (f.status === 403 && f.code === 'account_required') return new AccountRequiredError(f.message);
  if (f.status === 409 && f.code === 'publish_limit') return new PublishLimitError(f.message);
  if (f.status === 404) return new NotFoundError('This song is not available any more.');
  return undefined;
}

const pick = (client?: ApiClient): ApiClient => (client ? client : getApiClient());

// ---- [56.6] owner side: status, publish/republish, unpublish ----

/** The published status of my project, or null when it is not published. */
export async function getPublished(projectId: string, client?: ApiClient): Promise<PublishedStatus | null> {
  const api = pick(client);
  try {
    return need(
      await call(() => api.GET('/api/v1/projects/{project_id}/published', { params: { path: { project_id: projectId } } })),
    );
  } catch (e) {
    // 404 here simply means "not published" (or the project is gone, which the studio handles elsewhere).
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}

/** Publishes (first time, `created: true`) or republishes (`created: false`) my saved project. */
export async function publishProject(
  projectId: string,
  body: PublishRequest,
  client?: ApiClient,
): Promise<{ status: PublishedStatus; created: boolean }> {
  const api = pick(client);
  let created = false;
  const status = need(
    await call(
      async () => {
        const res = await api.PUT('/api/v1/projects/{project_id}/published', {
          params: { path: { project_id: projectId } },
          body,
        });
        created = res.response.status === 201;
        return res;
      },
      songsFailure,
    ),
  );
  return { status, created };
}

export async function unpublishProject(projectId: string, client?: ApiClient): Promise<void> {
  const api = pick(client);
  await call(
    () => api.DELETE('/api/v1/projects/{project_id}/published', { params: { path: { project_id: projectId } } }),
    songsFailure,
  );
}

// ---- [56.6] public side: feed, song page, my bookmarks ----

export async function listSongs(
  sort: FeedSort,
  page: number,
  pageSize: number,
  client?: ApiClient,
): Promise<Page<SongSummary>> {
  const api = pick(client);
  return need(await call(() => api.GET('/api/v1/songs', { params: { query: { sort, page, pageSize } } }), songsFailure));
}

export async function getSong(songId: string, client?: ApiClient): Promise<SongDetail> {
  const api = pick(client);
  const wire = need(
    await call(() => api.GET('/api/v1/songs/{song_id}', { params: { path: { song_id: songId } } }), songsFailure),
  );
  // The server validated this document when it was published. importProject validates it again before
  // anything is loaded into the studio, so a cast is enough here.
  return { ...wire, document: wire.document as unknown as ProjectDocument };
}

export async function listBookmarks(page: number, pageSize: number, client?: ApiClient): Promise<Page<SongSummary>> {
  const api = pick(client);
  return need(await call(() => api.GET('/api/v1/me/bookmarks', { params: { query: { page, pageSize } } }), songsFailure));
}

// ---- [56.6] likes and bookmarks: one call each way, both idempotent on the server ----

export async function setLike(songId: string, liked: boolean, client?: ApiClient): Promise<void> {
  const api = pick(client);
  const options = { params: { path: { song_id: songId } } };
  await call(
    () => (liked ? api.PUT('/api/v1/songs/{song_id}/like', options) : api.DELETE('/api/v1/songs/{song_id}/like', options)),
    songsFailure,
  );
}

export async function setBookmark(songId: string, bookmarked: boolean, client?: ApiClient): Promise<void> {
  const api = pick(client);
  const options = { params: { path: { song_id: songId } } };
  await call(
    () =>
      bookmarked
        ? api.PUT('/api/v1/songs/{song_id}/bookmark', options)
        : api.DELETE('/api/v1/songs/{song_id}/bookmark', options),
    songsFailure,
  );
}

// ---- [56.6] copy to my projects ----

/** Creates a new project of mine with the song's document. The name is "<title> (copy)". */
export async function copySong(songId: string, client?: ApiClient): Promise<StoredProject> {
  const api = pick(client);
  const wire = need(
    await call(() => api.POST('/api/v1/songs/{song_id}/copy', { params: { path: { song_id: songId } } }), songsFailure),
  );
  return toStoredProject(wire); // validates the document like every other stored project
}

// ---- [56.6] one object with every call, so components can take a fake in tests ----

export const songsApi = {
  getPublished,
  publishProject,
  unpublishProject,
  listSongs,
  getSong,
  listBookmarks,
  setLike,
  setBookmark,
  copySong,
};
export type SongsApi = typeof songsApi;

/** A short message for the user, for any error from this client. */
export function describeSongError(e: unknown): string {
  // NetworkError's own text talks about saving, which does not fit reading the feed.
  if (e instanceof NetworkError) return 'Could not reach the server. Check your connection and try again.';
  if (e instanceof AuthExpiredError) return 'Your session ended. Please sign in again.';
  if (e instanceof ApiRequestError || e instanceof NotFoundError) return e.message;
  return 'Something went wrong. Please try again.';
}
