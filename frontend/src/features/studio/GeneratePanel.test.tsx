import { fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { addNote, deleteTrack, insertGenerated, newProject } from '../../store/actions';
import { getHistory } from '../../store/history';
import { getState } from '../../store/projectStore';
import { uiStore } from '../../store/uiStore';
import { GeneratePanel } from './GeneratePanel';

const chordsTrack = () => getState().doc.tracks.find((t) => t.type === 'chords')!;
const bassTrack = () => getState().doc.tracks.find((t) => t.type === 'bass')!;
const drumsTrack = () => getState().doc.tracks.find((t) => t.type === 'drums')!;
const note = (pitch: number, startTick = 0) => ({ pitch, startTick, durationTick: 480, velocity: 100 });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  act(() => {
    newProject();
    uiStore.getState().reset();
  });
});

describe('insertGenerated', () => {
  it('add keeps existing notes, replace removes them, both as one history entry (Req 6.5)', () => {
    const id = chordsTrack().id;
    addNote(id, note(60));
    const before = getHistory().length;
    expect(insertGenerated(id, [note(62), note(64, 480)], 'add').ok).toBe(true);
    expect(chordsTrack().notes).toHaveLength(3);
    expect(getHistory()).toHaveLength(before + 1);
    expect(new Set(chordsTrack().notes.map((n) => n.id)).size).toBe(3);

    expect(insertGenerated(id, [note(67)], 'replace').ok).toBe(true);
    expect(chordsTrack().notes.map((n) => n.pitch)).toEqual([67]);
    expect(getHistory()).toHaveLength(before + 2);
  });

  it('leaves the project unchanged when any note is invalid', () => {
    const id = chordsTrack().id;
    addNote(id, note(60));
    const doc = getState().doc;
    const version = getState().meta.version;
    const result = insertGenerated(id, [note(62), note(200)], 'replace');
    expect(result.ok).toBe(false);
    expect(getState().doc).toBe(doc);
    expect(getState().meta.version).toBe(version);
  });

  it('rejects drum tracks and unknown tracks', () => {
    const doc = getState().doc;
    expect(insertGenerated(drumsTrack().id, [note(60)], 'add').ok).toBe(false);
    expect(insertGenerated('nope', [note(60)], 'add').ok).toBe(false);
    expect(getState().doc).toBe(doc);
  });
});

describe('GeneratePanel', () => {
  it('inserts chords into an empty chords track, selects it and confirms (Req 6.2)', () => {
    render(<GeneratePanel initialSeed={1} />);
    click('Generate chords');
    expect(chordsTrack().notes.length).toBeGreaterThan(0);
    expect(uiStore.getState().selectedTrackId).toBe(chordsTrack().id);
    expect(screen.getByRole('status')).toHaveTextContent('Added chords');
  });

  it('generates a bassline from the chords track roots (Req 6.9)', () => {
    render(<GeneratePanel initialSeed={1} />);
    click('Generate chords');
    click('Generate bassline');
    expect(bassTrack().notes.length).toBeGreaterThan(0);
    expect(uiStore.getState().selectedTrackId).toBe(bassTrack().id);
  });

  it('asks Replace, Add or Cancel when the track has notes; Cancel and Esc leave it unchanged', () => {
    addNote(chordsTrack().id, note(30));
    render(<GeneratePanel initialSeed={1} />);
    click('Generate chords');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    click('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(chordsTrack().notes.map((n) => n.pitch)).toEqual([30]);

    click('Generate chords');
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(chordsTrack().notes).toHaveLength(1);
  });

  it('Replace swaps the notes and Add appends', () => {
    addNote(chordsTrack().id, note(30));
    render(<GeneratePanel initialSeed={1} />);
    click('Generate chords');
    click('Add');
    const afterAdd = chordsTrack().notes.length;
    expect(afterAdd).toBeGreaterThan(1);
    click('Generate chords');
    click('Replace');
    expect(chordsTrack().notes.some((n) => n.pitch === 30)).toBe(false);
    expect(chordsTrack().notes.length).toBe(afterAdd - 1);
  });

  it('Regenerate produces different notes', () => {
    render(<GeneratePanel initialSeed={1} />);
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled();
    click('Generate chords');
    const first = chordsTrack().notes.map((n) => [n.pitch, n.startTick]);
    click('Regenerate');
    click('Replace');
    const second = chordsTrack().notes.map((n) => [n.pitch, n.startTick]);
    expect(second).not.toEqual(first);
  });

  it('shows a plain error and changes nothing when the target track is missing (Req 6.12)', () => {
    // A zero-length loop cannot be set (minimum 1 bar), so test the missing-track failure path.
    act(() => {
      deleteTrack(bassTrack().id);
    });
    render(<GeneratePanel initialSeed={1} />);
    const after = getState().doc;
    click('Generate bassline');
    expect(screen.getByRole('alert')).toHaveTextContent('no bass track');
    expect(getState().doc).toBe(after);
  });
});

describe('GeneratePanel melody (Req 6.10, 6.11, 6.12, P1)', () => {
  const melodyTrack = () => getState().doc.tracks.find((t) => t.type === 'melody')!;
  const setRange = (low: string, high: string) => {
    fireEvent.change(screen.getByLabelText('Lowest melody note'), { target: { value: low } });
    fireEvent.change(screen.getByLabelText('Highest melody note'), { target: { value: high } });
  };

  it('Generate melody fills the melody track inside the default range, selects it and confirms', () => {
    render(<GeneratePanel initialSeed={1} />);
    click('Generate melody');
    expect(melodyTrack().notes.length).toBeGreaterThan(0);
    expect(melodyTrack().notes.every((n) => n.pitch >= 60 && n.pitch <= 84)).toBe(true);
    expect(uiStore.getState().selectedTrackId).toBe(melodyTrack().id);
    expect(screen.getByRole('status')).toHaveTextContent('Added melody');
  });

  it('is one undo step', () => {
    render(<GeneratePanel initialSeed={1} />);
    const before = getHistory().length;
    click('Generate melody');
    expect(getHistory()).toHaveLength(before + 1);
  });

  it('uses the range the user typed', () => {
    render(<GeneratePanel initialSeed={1} />);
    setRange('36', '55');
    click('Generate melody');
    expect(melodyTrack().notes.length).toBeGreaterThan(0);
    expect(melodyTrack().notes.every((n) => n.pitch >= 36 && n.pitch <= 55)).toBe(true);
  });

  it('puts a chord tone of the chords track on beat 1 of each Bar', () => {
    render(<GeneratePanel initialSeed={1} />);
    click('Generate chords');
    click('Generate melody');
    const chords = chordsTrack().notes;
    for (let bar = 0; bar < getState().doc.settings.loop.bars; bar++) {
      const tick = bar * 1920;
      const first = melodyTrack().notes.find((n) => n.startTick === tick)!;
      const classes = new Set(chords.filter((c) => c.startTick === tick).map((c) => c.pitch % 12));
      expect(classes.has(first.pitch % 12)).toBe(true);
    }
  });

  it('shows a plain error and changes nothing for an invalid range', () => {
    render(<GeneratePanel initialSeed={1} />);
    const doc = getState().doc;
    for (const [low, high] of [['70', '60'], ['-1', '60'], ['60', '128'], ['abc', '60'], ['', '60'], ['60.5', '70']] as const) {
      setRange(low, high);
      click('Generate melody');
      expect(screen.getByRole('alert')).toHaveTextContent('whole numbers from 0 to 127');
      expect(getState().doc).toBe(doc);
    }
  });

  it('says it could not generate when the range holds no note of the scale', () => {
    render(<GeneratePanel initialSeed={1} />);
    const doc = getState().doc;
    setRange('61', '61'); // C sharp is not in C major
    click('Generate melody');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not generate notes');
    expect(getState().doc).toBe(doc);
  });

  it('Regenerate after a melody makes a different melody', () => {
    render(<GeneratePanel initialSeed={1} />);
    click('Generate melody');
    const first = melodyTrack().notes.map((n) => [n.pitch, n.startTick, n.durationTick]);
    click('Regenerate');
    click('Replace');
    const second = melodyTrack().notes.map((n) => [n.pitch, n.startTick, n.durationTick]);
    expect(second).not.toEqual(first);
  });

  it('shows a plain error when there is no melody track', () => {
    act(() => {
      deleteTrack(melodyTrack().id);
    });
    render(<GeneratePanel initialSeed={1} />);
    click('Generate melody');
    expect(screen.getByRole('alert')).toHaveTextContent('no melody track');
  });
});
