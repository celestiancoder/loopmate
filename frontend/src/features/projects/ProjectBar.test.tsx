import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { AuthExpiredError } from '../../api/client';
import {
  ConflictError,
  InvalidDocumentError,
  NameConflictError,
  NetworkError,
  type StorageAdapter,
} from '../../api/storageAdapter';
import { createDemoDocument, DEMO_PROJECT_NAME } from '../../domain/demoProject';
import type { ProjectDocument, StoredProject } from '../../domain/types';
import { addTrack, newProject } from '../../store/actions';
import { createDefaultDocument, getState } from '../../store/projectStore';
import { ProjectBar } from './ProjectBar';
import { ProjectList } from './ProjectList';
import { createSaveController } from './saveController';

const stored = (over: Partial<StoredProject> = {}): StoredProject => ({
  id: 'p1',
  name: 'Untitled project',
  revision: 1,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
  document: createDefaultDocument() as ProjectDocument,
  ...over,
});

function makeAdapter(over: Partial<StorageAdapter> = {}): StorageAdapter {
  return {
    list: vi.fn().mockResolvedValue({
      items: [{ id: 'p1', name: 'Song A', revision: 1, updatedAt: '2025-01-01T00:00:00Z' }],
      total: 1,
      page: 1,
      pageSize: 20,
    }),
    get: vi.fn().mockResolvedValue(stored()),
    create: vi.fn().mockResolvedValue(stored()),
    save: vi.fn().mockResolvedValue(stored({ revision: 2 })),
    rename: vi.fn().mockResolvedValue(stored()),
    duplicate: vi.fn().mockResolvedValue(stored()),
    remove: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

function setup(over: Partial<StorageAdapter> = {}) {
  const adapter = makeAdapter(over);
  const controller = createSaveController(adapter);
  render(<ProjectBar storage={{ adapter, controller }} />);
  return { adapter, controller };
}

/** The Projects list is opened from the sidebar, so it is rendered on its own here. */
function setupList(over: Partial<StorageAdapter> = {}) {
  const adapter = makeAdapter(over);
  const controller = createSaveController(adapter);
  render(<ProjectList adapter={adapter} controller={controller} onClose={() => {}} />);
  return { adapter, controller };
}

const status = () => screen.getByTestId('save-status');

beforeEach(() => {
  act(() => {
    newProject();
  });
});

describe('ProjectBar', () => {
  it('shows unsaved changes after an edit, then saved after a first save (Req 12.1, 12.2)', async () => {
    const { adapter } = setup();
    expect(status()).toHaveTextContent('saved');
    act(() => {
      addTrack('lead');
    });
    expect(status()).toHaveTextContent('unsaved changes');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(status()).toHaveTextContent('saved'));
    expect(adapter.create).toHaveBeenCalledTimes(1);
    expect(getState().meta.projectId).toBe('p1');
  });

  it('uses save with the expected revision for later saves and marks saved (Req 12.3)', async () => {
    const { adapter } = setup();
    act(() => {
      newProject();
    });
    await act(async () => {
      const { loadProject } = await import('../../store/actions');
      loadProject(stored());
      addTrack('lead');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(status()).toHaveTextContent('saved'));
    expect(adapter.save).toHaveBeenCalledWith('p1', expect.anything(), 1);
    expect(getState().meta.revision).toBe(2);
  });

  it('keeps the project editable and offers retry on a network failure (Req 12.5)', async () => {
    const { adapter } = setup({ create: vi.fn().mockRejectedValue(new NetworkError()) });
    act(() => {
      addTrack('lead');
    });
    const tracks = getState().doc.tracks.length;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(status()).toHaveTextContent('saving unavailable'));
    expect(getState().doc.tracks).toHaveLength(tracks);
    act(() => {
      addTrack('lead');
    });
    expect(getState().doc.tracks).toHaveLength(tracks + 1);
    fireEvent.click(screen.getByRole('button', { name: 'Try saving again' }));
    await waitFor(() => expect(adapter.create).toHaveBeenCalledTimes(2));
  });

  it('offers two choices on a 409 conflict and does not overwrite (Req 12.18)', async () => {
    const { adapter } = setup({ save: vi.fn().mockRejectedValue(new ConflictError()) });
    await act(async () => {
      const { loadProject } = await import('../../store/actions');
      loadProject(stored());
      addTrack('lead');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Save as copy');
    expect(dialog).toHaveTextContent('Reload server version');
    expect(adapter.save).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reload server version' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(adapter.get).toHaveBeenCalledWith('p1');
    expect(status()).toHaveTextContent('saved');
  });

  it('saves a copy with a unique name on conflict', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new NameConflictError())
      .mockResolvedValueOnce(stored({ id: 'p2', name: 'Untitled project (copy 2)' }));
    const { adapter } = setup({ save: vi.fn().mockRejectedValue(new ConflictError()), create });
    await act(async () => {
      const { loadProject } = await import('../../store/actions');
      loadProject(stored());
      addTrack('lead');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: 'Save as copy' }));
    await waitFor(() => expect(getState().meta.projectId).toBe('p2'));
    expect(adapter.create).toHaveBeenNthCalledWith(1, 'Untitled project (copy)', expect.anything());
    expect(adapter.create).toHaveBeenNthCalledWith(2, 'Untitled project (copy 2)', expect.anything());
  });

  it('shows a sign-in notice and keeps the in-memory project when the session expired (Req 15.9)', async () => {
    setup({ create: vi.fn().mockRejectedValue(new AuthExpiredError()) });
    act(() => {
      addTrack('lead');
    });
    const tracks = getState().doc.tracks.length;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in again');
    expect(getState().doc.tracks).toHaveLength(tracks);
  });

  it('confirms before deleting a project (Req 12.7)', async () => {
    const { adapter } = setupList();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Song A' }));
    expect(adapter.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(adapter.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Song A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(adapter.remove).toHaveBeenCalledWith('p1'));
  });

  it('refuses an invalid document, shows a plain message and loads nothing (Req 12.12)', async () => {
    const { adapter } = setupList({
      get: vi.fn().mockRejectedValue(new InvalidDocumentError('The saved project is missing settings or tracks.')),
    });
    const before = getState();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Song A' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be opened');
    expect(getState()).toBe(before);
    expect(adapter.save).not.toHaveBeenCalled();
  });

  it('Open demo copies the bundled demo through create and opens it (Req 15.7)', async () => {
    const create = vi.fn().mockImplementation(async (name: string, document: ProjectDocument) =>
      stored({ id: 'demo1', name, document }),
    );
    const { adapter } = setup({ create });
    fireEvent.click(screen.getByRole('button', { name: 'Open demo' }));
    await waitFor(() => expect(getState().meta.projectId).toBe('demo1'));
    expect(adapter.create).toHaveBeenCalledWith(DEMO_PROJECT_NAME, createDemoDocument());
    expect(getState().doc.tracks.map((t) => t.type)).toEqual(['drums', 'chords']);
    expect(status()).toHaveTextContent('saved');
  });

  it('Open demo picks a free name when the user already has one', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new NameConflictError())
      .mockImplementation(async (name: string, document: ProjectDocument) => stored({ id: 'demo2', name, document }));
    setup({ create });
    fireEvent.click(screen.getByRole('button', { name: 'Open demo' }));
    await waitFor(() => expect(getState().meta.projectId).toBe('demo2'));
    expect(getState().meta.name).toMatch(/\(copy\)$/);
  });

  it('Open demo asks before replacing unsaved changes', async () => {
    const { adapter } = setup();
    act(() => {
      addTrack('lead');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open demo' }));
    expect(adapter.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }));
    await waitFor(() => expect(adapter.create).toHaveBeenCalledTimes(1));
  });

  it('warns on beforeunload only while dirty (Req 12.9)', () => {
    setup();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    act(() => {
      addTrack('lead');
    });
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it('rejects a rename longer than 100 characters', async () => {
    const { adapter } = setupList();
    fireEvent.click(await screen.findByRole('button', { name: 'Rename Song A' }));
    fireEvent.change(screen.getByLabelText('New project name'), { target: { value: 'x'.repeat(101) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1 to 100');
    expect(adapter.rename).not.toHaveBeenCalled();
  });
});
