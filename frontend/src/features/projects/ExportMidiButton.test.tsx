// MIDI export button (Req 13.1, 13.4, 13.5, P1).
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_FAILED, NOTHING_TO_EXPORT } from '../../domain/midiExport';
import { addNote, newProject, renameProject, toggleStep } from '../../store/actions';
import { getHistory } from '../../store/history';
import { getState } from '../../store/projectStore';
import { ExportMidiButton } from './ExportMidiButton';

const button = () => screen.getByRole('button', { name: 'Export MIDI file' });
const bass = () => getState().doc.tracks.find((t) => t.type === 'bass')!;

beforeEach(() => {
  act(() => {
    newProject();
  });
});

describe('ExportMidiButton', () => {
  it('downloads a .mid file named after the project (Req 13.1)', () => {
    act(() => {
      renameProject('Night drive');
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    const download = vi.fn();
    render(<ExportMidiButton download={download} />);
    fireEvent.click(button());
    expect(download).toHaveBeenCalledOnce();
    const [bytes, fileName, mime] = download.mock.calls[0] as [Uint8Array, string, string];
    expect(fileName).toBe('Night drive.mid');
    expect(mime).toBe('audio/midi');
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x4d, 0x54, 0x68, 0x64]); // "MThd"
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('also exports a project that only has drum steps', () => {
    act(() => {
      toggleStep(getState().doc.tracks.find((t) => t.type === 'drums')!.id, 'kick', 0);
    });
    const download = vi.fn();
    render(<ExportMidiButton download={download} />);
    fireEvent.click(button());
    expect(download).toHaveBeenCalledOnce();
  });

  it('says there is nothing to export and offers no file for an empty project (Req 13.4)', () => {
    const download = vi.fn();
    render(<ExportMidiButton download={download} />);
    const before = getState();
    fireEvent.click(button());
    expect(download).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(NOTHING_TO_EXPORT);
    expect(getState()).toBe(before);
  });

  it('shows an error and offers no file when the download cannot start (Req 13.5)', () => {
    act(() => {
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    const download = vi.fn(() => {
      throw new Error('blocked');
    });
    render(<ExportMidiButton download={download} />);
    fireEvent.click(button());
    expect(screen.getByRole('alert')).toHaveTextContent(EXPORT_FAILED);
  });

  it('never changes the project or the undo history', () => {
    act(() => {
      addNote(bass().id, { pitch: 40, startTick: 0, durationTick: 480, velocity: 100 });
    });
    render(<ExportMidiButton download={vi.fn()} />);
    const before = getState();
    const history = getHistory().length;
    fireEvent.click(button());
    expect(getState()).toBe(before);
    expect(getHistory()).toHaveLength(history);
  });

  it('removes the message after a few seconds', () => {
    vi.useFakeTimers();
    try {
      render(<ExportMidiButton download={vi.fn()} />);
      fireEvent.click(button());
      expect(screen.getByRole('status')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(7000);
      });
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
