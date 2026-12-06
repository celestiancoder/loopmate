import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { addNote, newProject, setBpm } from '../../store/actions';
import { getState } from '../../store/projectStore';
import { uiStore } from '../../store/uiStore';
import { UndoRedoControls } from './UndoRedoControls';

const btn = (name: string) => screen.getByRole('button', { name });

describe('UndoRedoControls', () => {
  beforeEach(() => {
    newProject();
    uiStore.getState().reset();
  });

  it('disables both buttons when there is no history', () => {
    render(<UndoRedoControls />);
    expect(btn('Undo')).toBeDisabled();
    expect(btn('Redo')).toBeDisabled();
  });

  it('buttons undo and redo a change', () => {
    render(<UndoRedoControls />);
    act(() => void setBpm(150));
    expect(btn('Undo')).toBeEnabled();
    fireEvent.click(btn('Undo'));
    expect(getState().doc.settings.bpm).toBe(120);
    expect(btn('Redo')).toBeEnabled();
    fireEvent.click(btn('Redo'));
    expect(getState().doc.settings.bpm).toBe(150);
  });

  it('Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z work, but not while typing in a field', () => {
    render(
      <div>
        <UndoRedoControls />
        <input aria-label="name" />
      </div>,
    );
    act(() => void setBpm(150));
    fireEvent.keyDown(screen.getByLabelText('name'), { key: 'z', ctrlKey: true });
    expect(getState().doc.settings.bpm).toBe(150);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(getState().doc.settings.bpm).toBe(120);
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
    expect(getState().doc.settings.bpm).toBe(150);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(getState().doc.settings.bpm).toBe(150);
  });

  it('drops a note selection that no longer exists after undo', () => {
    render(<UndoRedoControls />);
    const bass = getState().doc.tracks.find((t) => t.type === 'bass')!;
    act(() => void addNote(bass.id, { pitch: 40, startTick: 0, durationTick: 120, velocity: 100 }));
    const noteId = getState().doc.tracks.find((t) => t.id === bass.id)!.notes[0]!.id;
    act(() => {
      uiStore.getState().selectTrack(bass.id);
      uiStore.getState().setSelectedNoteIds([noteId]);
    });
    fireEvent.click(btn('Undo'));
    expect(uiStore.getState().selectedNoteIds).toEqual([]);
  });
});
