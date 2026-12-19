// [56.8] Publish panel: status, disabled reasons, publish, republish, unpublish with confirmation.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublishLimitError, type PublishedStatus } from '../../api/songsClient';
import { loadProject, newProject, setBpm } from '../../store/actions';
import { createDefaultDocument } from '../../store/projectStore';
import { PublishPanel } from './PublishPanel';
import { fakeApi } from './testApi';

const PID = '33333333-3333-4333-8333-333333333333';
const status: PublishedStatus = {
  songId: '44444444-4444-4444-8444-444444444444',
  title: 'Public title',
  description: 'Hello',
  creditName: 'Devad',
  publishedAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
};

/** Puts a saved project (an id, no unsaved changes) in the store. */
function openSavedProject(name = 'My loop') {
  act(() => {
    loadProject({ id: PID, name, revision: 1, createdAt: '', updatedAt: '', document: createDefaultDocument() });
  });
}

beforeEach(() => {
  act(() => {
    newProject();
  });
});

describe('[56.8] PublishPanel', () => {
  it('explains why a guest cannot publish and asks the server nothing', () => {
    openSavedProject();
    const api = fakeApi();
    render(<PublishPanel isAnonymous={true} api={api} />);
    expect(screen.getByText(/publishing needs a real account/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(api.getPublished).not.toHaveBeenCalled();
  });

  it('an unsaved project cannot be published yet', () => {
    const api = fakeApi();
    render(<PublishPanel isAnonymous={false} api={api} />);
    expect(screen.getByText(/save the project first/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(api.getPublished).not.toHaveBeenCalled();
  });

  it('unsaved changes disable publishing, with the reason', async () => {
    openSavedProject();
    act(() => {
      setBpm(100);
    });
    render(<PublishPanel isAnonymous={false} api={fakeApi()} />);
    expect(screen.getByText(/save your changes first/i)).toBeInTheDocument();
    expect(await screen.findByText('Not published')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
  });

  it('publishes a saved project, with the project name as the starting title', async () => {
    openSavedProject('My loop');
    const api = fakeApi({ publishProject: vi.fn().mockResolvedValue({ status: { ...status, title: 'My loop' }, created: true }) });
    render(<PublishPanel isAnonymous={false} api={api} />);
    expect(await screen.findByText('Not published')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('My loop');

    fireEvent.change(screen.getByLabelText('Credit name (optional)'), { target: { value: '  Devad ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    });
    expect(api.publishProject).toHaveBeenCalledWith(PID, { title: 'My loop', description: '', creditName: 'Devad' });
    expect(screen.getByRole('status')).toHaveTextContent(/published\. everyone signed in/i);
    expect(screen.getByTestId('publish-status')).toHaveTextContent(/published, last updated/i);
    expect(screen.getByRole('button', { name: 'Update public version' })).toBeEnabled();
  });

  it('a published project shows its status and public text, and can be updated', async () => {
    openSavedProject();
    const api = fakeApi({
      getPublished: vi.fn().mockResolvedValue(status),
      publishProject: vi.fn().mockResolvedValue({ status, created: false }),
    });
    render(<PublishPanel isAnonymous={false} api={api} />);
    expect(await screen.findByRole('link', { name: 'View it' })).toHaveAttribute('href', `#/song/${status.songId}`);
    expect(screen.getByLabelText('Title')).toHaveValue('Public title');
    expect(screen.getByLabelText('Description (optional)')).toHaveValue('Hello');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update public version' }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Updated the public version.');
  });

  it('unpublish asks first; "Keep it public" changes nothing', async () => {
    openSavedProject();
    const api = fakeApi({ getPublished: vi.fn().mockResolvedValue(status) });
    render(<PublishPanel isAnonymous={false} api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Unpublish' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it public' }));
    expect(api.unpublishProject).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unpublish' }));
    });
    expect(api.unpublishProject).toHaveBeenCalledWith(PID);
    expect(screen.getByTestId('publish-status')).toHaveTextContent('Not published');
    expect(screen.getByRole('status')).toHaveTextContent(/no longer in discover/i);
  });

  it('shows the server message for the 50-song limit', async () => {
    openSavedProject();
    const api = fakeApi({ publishProject: vi.fn().mockRejectedValue(new PublishLimitError('You can publish at most 50 songs.')) });
    render(<PublishPanel isAnonymous={false} api={api} />);
    await screen.findByText('Not published');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('You can publish at most 50 songs.');
  });
});
