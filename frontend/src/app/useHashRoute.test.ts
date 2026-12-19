// [56.6] Route parsing: the publishing views and the song id.
import { describe, expect, it } from 'vitest';
import { parseView, songHash, VIEW_HASH } from './useHashRoute';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('[56.6] parseView', () => {
  it('reads the fixed views, with or without a trailing slash', () => {
    expect(parseView('')).toEqual({ view: 'home' });
    expect(parseView('#/')).toEqual({ view: 'home' });
    expect(parseView('#/studio')).toEqual({ view: 'studio' });
    expect(parseView('#/discover')).toEqual({ view: 'discover' });
    expect(parseView('#/discover/')).toEqual({ view: 'discover' });
    expect(parseView('#/bookmarks')).toEqual({ view: 'bookmarks' });
  });

  it('reads a song id, in lower case', () => {
    expect(parseView(`#/song/${ID}`)).toEqual({ view: 'song', songId: ID });
    expect(parseView(`#/song/${ID.toUpperCase()}`)).toEqual({ view: 'song', songId: ID });
  });

  it('treats a broken song link or an unknown page as home', () => {
    for (const hash of ['#/song', '#/song/', '#/song/123', `#/song/${ID}/extra`, '#/song/<script>', '#/nope']) {
      expect(parseView(hash)).toEqual({ view: 'home' });
    }
  });

  it('every fixed hash and every song hash reads back as itself', () => {
    for (const [view, hash] of Object.entries(VIEW_HASH)) expect(parseView(hash).view).toBe(view);
    expect(parseView(songHash(ID))).toEqual({ view: 'song', songId: ID });
  });
});
