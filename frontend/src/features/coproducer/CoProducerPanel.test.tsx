import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  AiCancelledError,
  AiTimeoutError,
  AiUnavailableError,
  AuthExpiredError,
  MemoryExhaustedError,
  NetworkError,
  RateLimitedError,
  RequestInProgressError,
} from '../../api/aiClient';
import type { AiRecommendResponse, ProjectDocument, Suggestion } from '../../domain/types';
import { loadProject, newProject } from '../../store/actions';
import { uiStore } from '../../store/uiStore';
import { createDefaultDocument, getState } from '../../store/projectStore';
import { SNAPSHOT_INVALID_MESSAGE } from '../../store/snapshot';
import { suggestionsStore } from '../../store/suggestionsStore';
import { CoProducerErrorBoundary, PANEL_ERROR_MESSAGE } from './CoProducerErrorBoundary';
import { CoProducerPanel } from './CoProducerPanel';
import { disclosureKey } from './disclosure';

const mocks = vi.hoisted(() => ({
  recommend: vi.fn(),
  userId: 'user-1' as string | null,
  engine: {
    start: vi.fn(),
    startPreview: vi.fn(),
    stopPreview: vi.fn(),
  },
  buildValidatedSnapshot: vi.fn(),
}));

vi.mock('../../api/aiClient', async (orig) => ({
  ...(await orig<typeof import('../../api/aiClient')>()),
  recommend: mocks.recommend,
}));
vi.mock('../../api/decisionsClient', () => ({
  newDecision: (f: object) => ({ ...f, id: 'd', createdAt: '' }),
  createDecision: vi.fn().mockResolvedValue({ alreadySaved: false, record: null }),
  listDecisions: vi.fn().mockResolvedValue([]),
  clearDecisions: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../auth/useSession', () => ({
  useSession: () => ({
    session: mocks.userId ? { user: { id: mocks.userId } } : null,
    status: 'ready',
    isAnonymous: false,
  }),
}));
vi.mock('../../audio/audioRuntime', () => ({ getAudioRuntime: () => ({ engine: mocks.engine }) }));
vi.mock('../../store/snapshot', async (orig) => {
  const actual = await orig<typeof import('../../store/snapshot')>();
  mocks.buildValidatedSnapshot.mockImplementation(actual.buildValidatedSnapshot);
  return { ...actual, buildValidatedSnapshot: mocks.buildValidatedSnapshot };
});

const suggestion = (id: string, title = `Idea ${id}`): Suggestion => ({
  id,
  layer: 'bass',
  title,
  plainDescription: `Plain ${id}`,
  rationale: `Because ${id}`,
  citedDecisionIds: [],
  pattern: { kind: 'notes', notes: [] },
  provider: 'rule_based',
});

const response = (over: Partial<AiRecommendResponse> = {}): AiRecommendResponse => ({
  requestId: 'r1',
  provider: 'gemini',
  model: null,
  promptVersion: null,
  targetLayer: 'bass',
  suggestions: [suggestion('a'), suggestion('b')],
  notices: [],
  ...over,
});

const onSave = vi.fn();

function saved() {
  loadProject({
    id: 'p1',
    name: 'Song',
    revision: 1,
    createdAt: '',
    updatedAt: '',
    document: createDefaultDocument() as ProjectDocument,
  });
}

const confirm = () => window.localStorage.setItem(disclosureKey('user-1'), '1');
const ask = () => fireEvent.click(screen.getByRole('button', { name: /Ask (the co-producer|again)/ }));
const flush = () => act(async () => {});

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  mocks.userId = 'user-1';
  mocks.engine.start.mockResolvedValue({ ok: true });
  suggestionsStore.getState().reset();
  saved();
});

describe('CoProducerPanel', () => {
  it('shows the disclosure first and sends nothing until confirmed (Req 17.3)', async () => {
    mocks.recommend.mockResolvedValue(response());
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    expect(screen.getByRole('dialog')).toHaveTextContent('Project names');
    expect(screen.getByRole('dialog')).toHaveTextContent('Your user id');
    expect(mocks.recommend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /I understand/ }));
    await flush();
    expect(mocks.recommend).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(disclosureKey('user-1'))).toBe('1');
  });

  it('dismissing keeps the AI off and sends nothing (Req 17.4)', async () => {
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.recommend).not.toHaveBeenCalled();
    expect(screen.getByText(/AI helper is off/)).toBeInTheDocument();
    expect(window.localStorage.getItem(disclosureKey('user-1'))).toBeNull();
  });

  it('remembers the confirmation per user id', async () => {
    mocks.recommend.mockResolvedValue(response());
    confirm();
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.recommend).toHaveBeenCalledTimes(1);
  });

  it('asks again for a different user id', () => {
    confirm();
    mocks.userId = 'user-2';
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows loading with Cancel; cancel aborts, keeps suggestions and shows no error (Req 8.10)', async () => {
    confirm();
    suggestionsStore.getState().setSuggestions([suggestion('old')]);
    let signal: AbortSignal | undefined;
    mocks.recommend.mockImplementation(
      (_id: string, _s: unknown, o: { signal: AbortSignal }) =>
        new Promise((_, reject) => {
          signal = o.signal;
          o.signal.addEventListener('abort', () => reject(new AiCancelledError()));
        }),
    );
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByText(/Thinking about your song/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await flush();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText(/Thinking about your song/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Idea old')).toBeInTheDocument();
  });

  it.each([
    [new RequestInProgressError(), /already in progress/],
    [new AiUnavailableError(), /AI helper is unavailable/],
    [new MemoryExhaustedError(), /Your past choices rule out every idea for this layer\. Clear decision memory/],
    [new AiTimeoutError(), /took too long/],
    [new NetworkError('x'), /Could not reach the server/],
    [new AuthExpiredError(), /session expired/],
  ])('shows a plain message with Retry for %s', async (error, text) => {
    confirm();
    mocks.recommend.mockRejectedValueOnce(error);
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    mocks.recommend.mockResolvedValueOnce(response());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(mocks.recommend).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('counts down the rate-limit seconds and enables Retry at zero', async () => {
    vi.useFakeTimers();
    try {
      confirm();
      mocks.recommend.mockRejectedValueOnce(new RateLimitedError(2));
      render(<CoProducerPanel onSave={onSave} />);
      ask();
      await flush();
      expect(screen.getByRole('alert')).toHaveTextContent('again in 2 seconds');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent('again in 1 second.');
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent('You can ask again now.');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the provider label, target layer, and fallback and discard notices', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(
      response({
        provider: 'rule_based',
        notices: [
          { code: 'fallback', cause: 'timeout', message: 'server text' },
          { code: 'suggestion_discarded', message: 'x' },
          { code: 'cache_hit', message: 'y' },
        ],
      }),
    );
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByText('Rule-based')).toBeInTheDocument();
    expect(screen.getByText('a bass line')).toBeInTheDocument();
    expect(screen.getByText(/came from the built-in helper/)).toBeInTheDocument();
    expect(screen.getByText(/left out because they did not fit/)).toBeInTheDocument();
    expect(screen.getByText(/shown again/)).toBeInTheDocument();
  });

  it('labels Gemini results', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(response());
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByText('Gemini')).toBeInTheDocument();
  });

  it('renders AI text as plain text, never HTML (Req 17.5)', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(
      response({ suggestions: [suggestion('a', '<img src=x onerror=alert(1)>')] }),
    );
    const { container } = render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });

  it('selecting a Suggestion also shows its target Track so the ghost is visible, without changing the Project (Req 8.26, 8.27)', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(response());
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    uiStore.getState().selectTrack(getState().doc.tracks.find((t) => t.type === 'drums')!.id);
    const before = getState();
    fireEvent.click(screen.getAllByRole('button', { name: /^Play / })[0] as HTMLElement);
    await flush();
    expect(uiStore.getState().selectedTrackId).toBe(getState().doc.tracks.find((t) => t.type === 'bass')!.id);
    expect(getState()).toBe(before); // UI state only
  });

  it('auditions through the engine and replaces the previous preview', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(response());
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    const play = () => screen.getAllByRole('button', { name: /^Play / })[0] as HTMLElement;
    fireEvent.click(play()); // suggestion a
    await flush();
    expect(mocks.engine.start).toHaveBeenCalled();
    expect(mocks.engine.startPreview).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a' }));
    expect(suggestionsStore.getState().selectedId).toBe('a');
    fireEvent.click(play()); // now suggestion b (a shows Stop)
    await flush();
    expect(mocks.engine.startPreview).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b' }));
    expect(suggestionsStore.getState().selectedId).toBe('b');
    fireEvent.click(screen.getByRole('button', { name: /^Stop / }));
    expect(mocks.engine.stopPreview).toHaveBeenCalledTimes(1);
    expect(suggestionsStore.getState().selectedId).toBeNull();
  });

  it('stops the preview on unmount', async () => {
    confirm();
    mocks.recommend.mockResolvedValue(response());
    const { unmount } = render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    fireEvent.click(screen.getAllByRole('button', { name: /^Play / })[0] as HTMLElement);
    await flush();
    unmount();
    expect(mocks.engine.stopPreview).toHaveBeenCalled();
  });

  it('does not send an invalid snapshot', async () => {
    confirm();
    mocks.buildValidatedSnapshot.mockReturnValueOnce({
      ok: false,
      error: { code: 'x', message: SNAPSHOT_INVALID_MESSAGE },
    });
    render(<CoProducerPanel onSave={onSave} />);
    ask();
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent(SNAPSHOT_INVALID_MESSAGE);
    expect(mocks.recommend).not.toHaveBeenCalled();
  });

  it('asks to save first when the project has no id', () => {
    newProject();
    render(<CoProducerPanel onSave={onSave} />);
    expect(screen.getByText('Save the project first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask the co-producer/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalled();
  });
});

describe('CoProducerErrorBoundary', () => {
  it('contains render errors and can reload (Req 17.7)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let explode = true;
    function Bomb() {
      if (explode) throw new Error('boom');
      return <p>fine</p>;
    }
    render(
      <>
        <p>rest of the studio</p>
        <CoProducerErrorBoundary>
          <Bomb />
        </CoProducerErrorBoundary>
      </>,
    );
    expect(screen.getByText(PANEL_ERROR_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText('rest of the studio')).toBeInTheDocument();
    explode = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reload panel' }));
    expect(screen.getByText('fine')).toBeInTheDocument();
  });
});
