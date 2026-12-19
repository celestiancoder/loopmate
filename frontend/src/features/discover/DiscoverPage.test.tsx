// [56.7] Discover feed and bookmarks page: loading, sort switch, Load more, empty and error states.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../api/songsClient';
import { BookmarksPage } from './BookmarksPage';
import { DiscoverPage } from './DiscoverPage';
import { PAGE_SIZE } from './SongList';
import { fakeApi, song } from './testApi';

const page = (items: ReturnType<typeof song>[], total = items.length, p = 1) => ({ items, total, page: p, pageSize: PAGE_SIZE });

describe('[56.7] DiscoverPage', () => {
  it('shows the newest songs first, as plain text cards with facts and layer chips', async () => {
    const tricky = song({ title: '<b>Not bold</b>', creditName: 'Devad', bpm: 97, key: 9, scale: 'natural_minor', loopBars: 2 });
    const api = fakeApi({ listSongs: vi.fn().mockResolvedValue(page([tricky])) });
    render(<DiscoverPage isAnonymous={false} api={api} />);

    const card = await screen.findByRole('article');
    expect(api.listSongs).toHaveBeenCalledWith('newest', 1, PAGE_SIZE);
    // The title is text, not HTML (Req 26.17).
    expect(within(card).getByRole('link', { name: '<b>Not bold</b>' })).toHaveAttribute('href', `#/song/${tricky.id}`);
    expect(card.querySelector('b')).toBeNull();
    expect(within(card).getByText('by Devad')).toBeInTheDocument();
    expect(within(card).getByText('97 BPM · A minor · 2 bars')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Layers' })).toHaveTextContent('bassdrums');
  });

  it('switching to Most liked loads page 1 of the popular order', async () => {
    const api = fakeApi({ listSongs: vi.fn().mockResolvedValue(page([song()])) });
    render(<DiscoverPage isAnonymous={false} api={api} />);
    await screen.findByRole('article');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Most liked' }));
    });
    expect(api.listSongs).toHaveBeenLastCalledWith('popular', 1, PAGE_SIZE);
    expect(screen.getByRole('button', { name: 'Most liked' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Load more appends the next page and skips a song that is already shown', async () => {
    const first = Array.from({ length: PAGE_SIZE }, () => song());
    const extra = song({ title: 'From page 2' });
    const listSongs = vi
      .fn()
      .mockResolvedValueOnce(page(first, PAGE_SIZE + 1))
      .mockResolvedValueOnce(page([first[PAGE_SIZE - 1]!, extra], PAGE_SIZE + 1, 2));
    render(<DiscoverPage isAnonymous={false} api={fakeApi({ listSongs })} />);
    expect(await screen.findAllByRole('article')).toHaveLength(PAGE_SIZE);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    });
    expect(listSongs).toHaveBeenLastCalledWith('newest', 2, PAGE_SIZE);
    expect(screen.getAllByRole('article')).toHaveLength(PAGE_SIZE + 1);
    expect(screen.getByText('From page 2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull(); // everything is shown
  });

  it('shows an empty state when nothing is published', async () => {
    render(<DiscoverPage isAnonymous={false} api={fakeApi()} />);
    expect(await screen.findByText('No songs yet')).toBeInTheDocument();
  });

  it('shows the error with Try again, which loads again', async () => {
    const listSongs = vi.fn().mockRejectedValueOnce(new NetworkError()).mockResolvedValueOnce(page([song()]));
    render(<DiscoverPage isAnonymous={false} api={fakeApi({ listSongs })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach the server/i);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByRole('article')).toBeInTheDocument();
  });

  it('links to my bookmarks', async () => {
    render(<DiscoverPage isAnonymous={false} api={fakeApi()} />);
    expect(screen.getByRole('link', { name: 'My bookmarks' })).toHaveAttribute('href', '#/bookmarks');
    await screen.findByText('No songs yet');
  });
});

describe('[56.7] BookmarksPage', () => {
  it('lists my bookmarks and says they are private', async () => {
    const api = fakeApi({ listBookmarks: vi.fn().mockResolvedValue(page([song({ title: 'Saved', bookmarkedByMe: true })])) });
    render(<BookmarksPage isAnonymous={true} api={api} />);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('Only you can see your bookmarks.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.listBookmarks).toHaveBeenCalledWith(1, PAGE_SIZE);
  });
});
