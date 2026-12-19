// [56.7] Like and bookmark buttons: optimistic update, rollback on failure, guest message.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccountRequiredError, NetworkError } from '../../api/songsClient';
import { BookmarkButton, LikeButton } from './MarkButtons';
import { deferred, fakeApi } from './testApi';

const ID = '00000000-0000-4000-8000-000000000001';

describe('[56.7] LikeButton', () => {
  it('flips at once, before the server answers, and keeps it when the server agrees', async () => {
    const pending = deferred<void>();
    const api = fakeApi({ setLike: vi.fn().mockReturnValue(pending.promise) });
    render(<LikeButton songId={ID} api={api} liked={false} count={2} isAnonymous={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Like (2 likes)' }));
    const button = screen.getByRole('button', { name: 'Like (3 likes)' });
    expect(button).toHaveAttribute('aria-pressed', 'true'); // optimistic: already flipped
    expect(api.setLike).toHaveBeenCalledWith(ID, true);

    await act(async () => pending.resolve());
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('rolls back and explains when the request fails', async () => {
    const api = fakeApi({ setLike: vi.fn().mockRejectedValue(new NetworkError()) });
    render(<LikeButton songId={ID} api={api} liked={true} count={1} isAnonymous={false} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Like (1 like)' }));
    });
    const button = screen.getByRole('button', { name: 'Like (1 like)' });
    expect(button).toHaveAttribute('aria-pressed', 'true'); // back to liked
    expect(screen.getByRole('alert')).toHaveTextContent(/could not unlike this song/i);
  });

  it('a guest gets the account message and no request is sent', () => {
    const api = fakeApi();
    render(<LikeButton songId={ID} api={api} liked={false} count={0} isAnonymous={true} />);
    fireEvent.click(screen.getByRole('button', { name: 'Like (0 likes)' }));
    expect(api.setLike).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/needs a real account/i);
    expect(screen.getByRole('button', { name: 'Like (0 likes)' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a 403 from the server (stale guest state) also rolls back with the account message', async () => {
    const api = fakeApi({ setLike: vi.fn().mockRejectedValue(new AccountRequiredError('x')) });
    render(<LikeButton songId={ID} api={api} liked={false} count={0} isAnonymous={false} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Like (0 likes)' }));
    });
    expect(screen.getByRole('button', { name: 'Like (0 likes)' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent(/needs a real account/i);
  });

  it('ignores a second click while the first request is still running', () => {
    const api = fakeApi({ setLike: vi.fn().mockReturnValue(new Promise(() => {})) });
    render(<LikeButton songId={ID} api={api} liked={false} count={0} isAnonymous={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Like (0 likes)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Like (1 like)' }));
    expect(api.setLike).toHaveBeenCalledTimes(1);
  });
});

describe('[56.7] BookmarkButton', () => {
  it('works for guests and rolls back on failure', async () => {
    const api = fakeApi({ setBookmark: vi.fn().mockRejectedValue(new NetworkError()) });
    render(<BookmarkButton songId={ID} api={api} bookmarked={false} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));
    });
    expect(api.setBookmark).toHaveBeenCalledWith(ID, true);
    expect(screen.getByRole('button', { name: 'Bookmark' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('alert')).toHaveTextContent(/could not bookmark/i);
  });
});
