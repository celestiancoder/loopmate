// [56.7] Song page: details as plain text, Listen, Copy to my projects, missing song.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NetworkError, NotFoundError } from '../../api/songsClient';
import type { StoredProject } from '../../domain/types';
import { createDefaultDocument } from '../../store/projectStore';
import { SongPage } from './SongPage';
import { fakeApi, songDetail } from './testApi';

const ID = '00000000-0000-4000-8000-0000000000aa';

function renderPage(api = fakeApi(), handlers = { onListen: vi.fn(), onOpenCopy: vi.fn() }) {
  render(<SongPage songId={ID} isAnonymous={false} api={api} {...handlers} />);
  return handlers;
}

describe('[56.7] SongPage', () => {
  it('shows the title, credit, facts and description as plain text', async () => {
    const detail = songDetail({
      id: ID,
      title: 'Night <i>drive</i>',
      creditName: 'Devad',
      description: 'Line one\n<script>alert(1)</script>',
    });
    renderPage(fakeApi({ getSong: vi.fn().mockResolvedValue(detail) }));
    expect(await screen.findByRole('heading', { name: 'Night <i>drive</i>' })).toBeInTheDocument();
    expect(screen.getByText('by Devad')).toBeInTheDocument();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(document.querySelector('script, i')).toBeNull();
  });

  it('Listen hands the song to the app shell, which opens it in the studio', async () => {
    const detail = songDetail({ id: ID });
    const handlers = renderPage(fakeApi({ getSong: vi.fn().mockResolvedValue(detail) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Listen in the studio' }));
    expect(handlers.onListen).toHaveBeenCalledWith(detail);
  });

  it('Copy saves a copy, says where it went, then asks the shell to open it', async () => {
    const copy: StoredProject = {
      id: 'p-copy',
      name: 'Night drive (copy)',
      revision: 1,
      createdAt: '',
      updatedAt: '',
      document: createDefaultDocument(),
    };
    const api = fakeApi({ getSong: vi.fn().mockResolvedValue(songDetail({ id: ID })), copySong: vi.fn().mockResolvedValue(copy) });
    const handlers = renderPage(api);
    const copyButton = await screen.findByRole('button', { name: 'Copy to my projects' });
    await act(async () => {
      fireEvent.click(copyButton);
    });
    expect(api.copySong).toHaveBeenCalledWith(ID);
    expect(screen.getByRole('status')).toHaveTextContent('Saved a copy as "Night drive (copy)" in your projects.');
    expect(handlers.onOpenCopy).toHaveBeenCalledWith(copy);
  });

  it('a failed copy shows why and opens nothing', async () => {
    const api = fakeApi({
      getSong: vi.fn().mockResolvedValue(songDetail({ id: ID })),
      copySong: vi.fn().mockRejectedValue(new NetworkError()),
    });
    const handlers = renderPage(api);
    const copyButton = await screen.findByRole('button', { name: 'Copy to my projects' });
    await act(async () => {
      fireEvent.click(copyButton);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/could not copy this song/i);
    expect(handlers.onOpenCopy).not.toHaveBeenCalled();
  });

  it('a song that was unpublished shows a message and a way back', async () => {
    renderPage(fakeApi({ getSong: vi.fn().mockRejectedValue(new NotFoundError('This song is not available any more.')) }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This song is not available any more.');
    expect(screen.getByRole('link', { name: 'Back to Discover' })).toHaveAttribute('href', '#/discover');
  });
});
