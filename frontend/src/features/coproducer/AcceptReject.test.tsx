// Accept, reject and decision memory flow (Req 8.5, 8.6, 9.7, 9.10, 11.1, 11.8, 11.9).
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { DecisionRecord, ProjectDocument, Suggestion } from '../../domain/types';
import { loadProject } from '../../store/actions';
import { createDefaultDocument, getState } from '../../store/projectStore';
import { suggestionsStore } from '../../store/suggestionsStore';
import { uiStore } from '../../store/uiStore';
import { CoProducerPanel } from './CoProducerPanel';
import { acceptConfirmation } from './aiMessages';

const mocks = vi.hoisted(() => ({
  createDecision: vi.fn(),
  listDecisions: vi.fn(),
  clearDecisions: vi.fn(),
  engine: { start: vi.fn(), startPreview: vi.fn(), stopPreview: vi.fn() },
}));

vi.mock('../../api/aiClient', async (orig) => ({ ...(await orig<typeof import('../../api/aiClient')>()), recommend: vi.fn() }));
vi.mock('../../api/decisionsClient', () => ({
  newDecision: (f: object) => ({ ...f, id: 'dec-1', createdAt: '2024-01-01T00:00:00Z' }),
  createDecision: mocks.createDecision,
  listDecisions: mocks.listDecisions,
  clearDecisions: mocks.clearDecisions,
}));
vi.mock('../../auth/useSession', () => ({
  useSession: () => ({ session: { user: { id: 'user-1' } }, status: 'ready', isAnonymous: false }),
}));
vi.mock('../../audio/audioRuntime', () => ({ getAudioRuntime: () => ({ engine: mocks.engine }) }));
const tracker = vi.hoisted(() => ({ track: vi.fn(), markReady: vi.fn() }));
vi.mock('./sharedModifiedTracker', () => ({ getModifiedTracker: () => tracker }));

const bass = (id: string, startTick = 0): Suggestion => ({
  id,
  layer: 'bass',
  title: `Idea ${id}`,
  plainDescription: 'A steady low line',
  rationale: 'Because',
  citedDecisionIds: ['c1'],
  pattern: { kind: 'notes', notes: [{ pitch: 36, startTick, durationTick: 240, velocity: 90 }] },
  provider: 'rule_based',
});

const record = (id: string, outcome: DecisionRecord['outcome'], createdAt: string): DecisionRecord => ({
  id,
  projectId: 'p1',
  suggestionId: 's',
  layer: 'bass',
  outcome,
  provider: 'rule_based',
  features: { density: 'high', span: 'wide', register: 'low', rhythm: 'syncopated' },
  editSummary: null,
  createdAt,
});

const flush = () => act(async () => {});
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createDecision.mockResolvedValue({ alreadySaved: false, record: null });
  mocks.listDecisions.mockResolvedValue([]);
  mocks.clearDecisions.mockResolvedValue(undefined);
  suggestionsStore.getState().reset();
  uiStore.getState().reset();
  loadProject({
    id: 'p1',
    name: 'Song',
    revision: 1,
    createdAt: '',
    updatedAt: '',
    document: createDefaultDocument() as ProjectDocument,
  });
});

async function setup(list: Suggestion[]) {
  suggestionsStore.getState().setSuggestions(list);
  render(<CoProducerPanel onSave={() => undefined} />);
  await flush();
}

describe('accept and reject', () => {
  it('accepting notes starts modified tracking with exactly the inserted notes, ready once the decision is stored (Req 11.2)', async () => {
    await setup([bass('a')]);
    click(/^Accept$/);
    await flush();
    const bassTrack = getState().doc.tracks.find((t) => t.type === 'bass')!;
    expect(tracker.track).toHaveBeenCalledOnce();
    const entry = tracker.track.mock.calls[0]![0];
    expect(entry).toMatchObject({ decisionId: 'dec-1', projectId: 'p1', trackId: bassTrack.id });
    expect([...entry.inserted.keys()]).toEqual(bassTrack.notes.map((n) => n.id));
    expect(entry.before.size).toBe(0);
    expect(tracker.markReady).toHaveBeenCalledWith('dec-1');
  });

  it('rejecting, and accepting drum steps, do not start modified tracking', async () => {
    const drums: Suggestion = { ...bass('d'), layer: 'drums', pattern: { kind: 'drums', stepCount: 16, steps: { kick: [0], snare: [], closed_hat: [], open_hat: [] } } };
    await setup([bass('r'), drums]);
    fireEvent.click(screen.getAllByRole('button', { name: /^Reject$/ })[0] as HTMLElement);
    click(/^Accept$/);
    await flush();
    expect(tracker.track).not.toHaveBeenCalled(); // markReady for the drums decision is a no-op without a tracked entry
  });

  it('accept adds notes in one version step, selects the track and posts an accepted decision', async () => {
    await setup([bass('a'), bass('b')]);
    const before = getState().meta.version;
    fireEvent.click(screen.getAllByRole('button', { name: /^Accept$/ })[0] as HTMLElement);
    await flush();
    expect(getState().meta.version).toBe(before + 1);
    const bassTrack = getState().doc.tracks.find((t) => t.type === 'bass');
    expect(bassTrack?.notes).toHaveLength(1);
    expect(uiStore.getState().selectedTrackId).toBe(bassTrack?.id);
    expect(screen.getByRole('status')).toHaveTextContent(`Added to "${bassTrack?.name}". Click and drag the notes to change them.`);
    expect(suggestionsStore.getState().suggestions.map((s) => s.id)).toEqual(['b']);
    expect(mocks.createDecision).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ outcome: 'accepted', suggestionId: 'a', layer: 'bass', citedDecisionIds: ['c1'] }),
    );
  });

  it('drum accept names the track, says to click a step, selects the track and requests a reveal (Req 8.25)', async () => {
    const drumsSuggestion: Suggestion = {
      ...bass('d'),
      layer: 'drums',
      pattern: {
        kind: 'drums',
        stepCount: 16,
        steps: { kick: [0, 4, 8, 12], snare: [4, 12], closed_hat: [], open_hat: [] },
      },
    };
    await setup([drumsSuggestion]);
    const nonce = uiStore.getState().revealNonce;
    const before = getState().meta.version;
    click(/^Accept$/);
    await flush();
    const drumTrack = getState().doc.tracks.find((t) => t.type === 'drums');
    expect(getState().meta.version).toBe(before + 1);
    expect(uiStore.getState().selectedTrackId).toBe(drumTrack?.id);
    expect(uiStore.getState().revealNonce).toBe(nonce + 1);
    expect(screen.getByRole('status')).toHaveTextContent(
      `Added to "${drumTrack?.name}". Click any step to turn it on or off.`,
    );
  });

  it('the confirmation disappears after a few seconds', async () => {
    vi.useFakeTimers();
    try {
      await setup([bass('a')]);
      click(/^Accept$/);
      await flush();
      expect(screen.getByRole('status')).toHaveTextContent('Added to');
      await act(async () => {
        vi.advanceTimersByTime(7000);
      });
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the confirmation is plain text even when the track name looks like markup', () => {
    expect(acceptConfirmation('<b>x</b>', false)).toBe(
      'Added to "<b>x</b>". Click and drag the notes to change them.',
    );
  });

  it('reject leaves the project unchanged and posts a rejected decision', async () => {
    await setup([bass('a')]);
    const before = getState().meta.version;
    click(/^Reject$/);
    await flush();
    expect(getState().meta.version).toBe(before);
    expect(suggestionsStore.getState().suggestions).toHaveLength(0);
    expect(mocks.createDecision).toHaveBeenCalledWith('p1', expect.objectContaining({ outcome: 'rejected' }));
  });

  it('does not apply a suggestion that fails the checks', async () => {
    await setup([bass('bad', 999999)]);
    const before = getState().meta.version;
    click(/^Accept$/);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('This idea could not be added safely.');
    expect(getState().meta.version).toBe(before);
    expect(mocks.createDecision).not.toHaveBeenCalled();
    expect(suggestionsStore.getState().suggestions).toHaveLength(1);
  });

  it('keeps the accepted notes when saving the decision fails, and retries', async () => {
    mocks.createDecision.mockRejectedValueOnce(new Error('down'));
    await setup([bass('a')]);
    click(/^Accept$/);
    await flush();
    const bassTrack = getState().doc.tracks.find((t) => t.type === 'bass');
    expect(bassTrack?.notes).toHaveLength(1);
    expect(screen.getByText(/Your choice could not be saved to memory/)).toBeInTheDocument();
    click('Retry');
    await flush();
    expect(mocks.createDecision).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/could not be saved to memory/)).toBeNull();
  });
});

describe('decision memory view', () => {
  it('lists newest first with a count, and clears after confirmation', async () => {
    mocks.listDecisions.mockResolvedValue([
      record('1', 'rejected', '2024-01-01T00:00:00Z'),
      record('2', 'accepted', '2024-02-01T00:00:00Z'),
    ]);
    await setup([]);
    click(/Your past choices \(2\)/);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('You accepted');
    expect(items[1]).toHaveTextContent('You rejected');
    expect(items[0]).toHaveTextContent('busy, wide range, low notes, syncopated');
    expect(screen.getByText('2 records')).toBeInTheDocument();
    click('Clear memory');
    expect(mocks.clearDecisions).not.toHaveBeenCalled();
    click('Yes, clear memory');
    await flush();
    expect(mocks.clearDecisions).toHaveBeenCalledWith('p1');
    expect(screen.getByText('0 records')).toBeInTheDocument();
  });
});
