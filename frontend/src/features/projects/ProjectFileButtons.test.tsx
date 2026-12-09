// Project file buttons (Req 12.15, 12.16, 17.6, P1).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseProjectFile, serializeProject } from '../../domain/projectFile';
import { addNote, importProject, loadProject, newProject, renameProject } from '../../store/actions';
import { getHistoryInfo } from '../../store/history';
import { createDefaultDocument, getState, isDirty } from '../../store/projectStore';
import { ProjectFileButtons } from './ProjectFileButtons';

const bass = () => getState().doc.tracks.find((t) => t.type === 'bass')!;
const input = () => screen.getByLabelText('Project file to open') as HTMLInputElement;

/** A File whose text is read by the injected reader, so the test does not depend on jsdom's file support. */
const fileWith = (content: string, name = 'My song.loopmate.json', size = content.length) => {
  const file = new File([content], name, { type: 'application/json' });
  Object.defineProperty(file, 'size', { value: size });
  Object.defineProperty(file, '__text', { value: content });
  return file;
};
const readText = (f: File) => Promise.resolve((f as unknown as { __text: string }).__text);
const choose = (file: File) => fireEvent.change(input(), { target: { files: [file] } });

const songFile = (name = 'Night drive') => {
  const doc = createDefaultDocument();
  doc.settings.bpm = 98;
  doc.tracks[1]!.notes.push({ id: 'n1', pitch: 41, startTick: 0, durationTick: 240, velocity: 90 });
  return { text: serializeProject(name, doc), doc };
};

beforeEach(() => {
  act(() => {
    newProject();
  });
});

describe('saving a copy as a file (Req 12.15, 17.6)', () => {
  it('downloads the whole project as JSON named after it, with no network', () => {
    act(() => {
      renameProject('Night drive');
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    const download = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<ProjectFileButtons download={download} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save project file' }));
    expect(download).toHaveBeenCalledOnce();
    const [bytes, fileName, mime] = download.mock.calls[0] as [Uint8Array, string, string];
    expect(fileName).toBe('Night drive.loopmate.json');
    expect(mime).toBe('application/json');
    const parsed = parseProjectFile(new TextDecoder().decode(bytes));
    expect(parsed).toEqual({ ok: true, name: 'Night drive', document: getState().doc });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('does not change the project or the undo history', () => {
    render(<ProjectFileButtons download={vi.fn()} />);
    const before = getState();
    const history = getHistoryInfo();
    fireEvent.click(screen.getByRole('button', { name: 'Save project file' }));
    expect(getState()).toBe(before);
    expect(getHistoryInfo()).toEqual(history);
  });

  it('shows an error and offers no file when the download cannot start', () => {
    render(
      <ProjectFileButtons
        download={() => {
          throw new Error('blocked');
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save project file' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not create the file');
  });
});

describe('opening a project file (Req 12.15)', () => {
  it('opens a valid file as a new, unsaved project with the file settings', async () => {
    const { text, doc } = songFile();
    render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(text));
    await waitFor(() => expect(getState().meta.name).toBe('Night drive'));
    expect(getState().doc).toEqual(doc);
    expect(getState().doc.settings.bpm).toBe(98);
    expect(getState().meta.projectId).toBeNull(); // not on the server yet, the next Save creates it
    expect(isDirty()).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('not saved yet');
    expect(getHistoryInfo().canUndo).toBe(false);
  });

  it('uses the file name when the project inside has no usable name', async () => {
    const { text } = songFile('');
    render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(text, 'Beach beat.loopmate.json'));
    await waitFor(() => expect(getState().meta.name).toBe('Beach beat'));
  });

  it('asks before replacing unsaved changes, and Keep it changes nothing', async () => {
    act(() => {
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    const before = getState();
    render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(songFile().text));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    expect(getState()).toBe(before);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Open anyway replaces the project after the question', async () => {
    act(() => {
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(songFile().text));
    fireEvent.click(await screen.findByRole('button', { name: 'Open anyway' }));
    expect(getState().meta.name).toBe('Night drive');
    expect(getState().doc.settings.bpm).toBe(98);
  });

  it('opens straight away when a saved project has no unsaved changes', async () => {
    act(() => {
      loadProject({ id: 'p1', name: 'Saved', revision: 1, createdAt: '', updatedAt: '', document: createDefaultDocument() });
    });
    render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(songFile().text));
    await waitFor(() => expect(getState().meta.name).toBe('Night drive'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('a bad file changes nothing (Req 12.16)', () => {
  const cases: [string, string, RegExp][] = [
    ['not JSON', 'hello', /not valid JSON/],
    ['not a project file', '{"a":1}', /not a Loopmate project file/],
    ['a newer file', JSON.stringify({ app: 'loopmate', fileVersion: 9, document: {} }), /newer version/],
    ['an invalid tempo', JSON.stringify({ app: 'loopmate', fileVersion: 1, name: 'x', document: { ...createDefaultDocument(), settings: { bpm: 999, key: 0, scale: 'major', loop: { bars: 4, enabled: true } } } }), /Tempo must be/],
  ];
  for (const [label, content, message] of cases) {
    it(`shows a message that names the problem for ${label}, and keeps the project`, async () => {
      const before = getState();
      const history = getHistoryInfo();
      render(<ProjectFileButtons readText={readText} />);
      choose(fileWith(content));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(message);
      expect(alert).toHaveTextContent('Nothing was changed');
      expect(getState()).toBe(before);
      expect(getHistoryInfo()).toEqual(history);
    });
  }

  it('refuses a file over the size limit without reading it', async () => {
    const reader = vi.fn(readText);
    render(<ProjectFileButtons readText={reader} />);
    choose(fileWith('{}', 'big.json', 6 * 1024 * 1024));
    expect(await screen.findByRole('alert')).toHaveTextContent('too large');
    expect(reader).not.toHaveBeenCalled();
  });

  it('shows a message when the file cannot be read', async () => {
    const before = getState();
    render(<ProjectFileButtons readText={() => Promise.reject(new Error('disk'))} />);
    choose(fileWith('{}'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read that file');
    expect(getState()).toBe(before);
  });

  it('shows no text of the file as HTML', async () => {
    const { container } = render(<ProjectFileButtons readText={readText} />);
    choose(fileWith(JSON.stringify({ app: 'loopmate', fileVersion: 1, name: '<img src=x onerror=alert(1)>', document: { ...createDefaultDocument(), tracks: [] } })));
    await screen.findByRole('alert');
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('importProject (store action)', () => {
  it('validates first: an invalid name or document changes nothing', () => {
    const before = getState();
    expect(importProject('', createDefaultDocument()).ok).toBe(false);
    expect(importProject('x'.repeat(101), createDefaultDocument()).ok).toBe(false);
    const broken = createDefaultDocument();
    broken.settings.bpm = 5;
    expect(importProject('Song', broken).ok).toBe(false);
    expect(getState()).toBe(before);
  });

  it('replaces the project, marks it unsaved and clears the undo history', () => {
    act(() => {
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    expect(getHistoryInfo().canUndo).toBe(true);
    const doc = createDefaultDocument();
    expect(importProject('Imported', doc)).toEqual({ ok: true });
    expect(getState().doc).toEqual(doc);
    expect(getState().meta).toMatchObject({ name: 'Imported', projectId: null, revision: 0, saveStatus: 'dirty' });
    expect(isDirty()).toBe(true);
    expect(getHistoryInfo().canUndo).toBe(false);
  });
});
