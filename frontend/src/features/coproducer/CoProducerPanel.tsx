// Co-producer panel (Req 8.1, 8.10 to 8.14, 9.9, 10.3, 10.4, 17.3 to 17.5).
// The request starts only when the user clicks "Ask the co-producer". Note edits, drum toggles and
// playback never call it (Req 8.12). The panel talks to the Backend_API through aiClient only
// (Req 8.13) and never waits on the network for playback or editing (Req 8.14).
import { useCallback, useEffect, useRef, useState } from 'react';
import { AiCancelledError, RequestInProgressError, recommend, refine } from '../../api/aiClient';
import { useSession } from '../../auth/useSession';
import { getAudioRuntime } from '../../audio/audioRuntime';
import { createDecision, newDecision } from '../../api/decisionsClient';
import { checkSuggestion } from '../../domain/suggestionChecks';
import type { AiRecommendResponse, NewDecision, Suggestion } from '../../domain/types';
import { applyCandidate } from '../../store/actions';
import { getState, useProjectStore } from '../../store/projectStore';
import { resolveTargetTrack } from '../../store/selectors';
import { buildValidatedSnapshot } from '../../store/snapshot';
import { suggestionsStore, useSuggestionsStore } from '../../store/suggestionsStore';
import { uiStore } from '../../store/uiStore';
import { DataDisclosureDialog } from './DataDisclosureDialog';
import { DecisionMemory } from './DecisionMemory';
import { SuggestionList } from './SuggestionList';
import { useDecisions } from './useDecisions';
import {
  REFINE_IN_PROGRESS_MESSAGE,
  acceptConfirmation,
  describeAiFailure,
  layerWords,
  noticeText,
  providerLabel,
  rateLimitMessage,
} from './aiMessages';
import { isDisclosureConfirmed, rememberDisclosureConfirmed } from './disclosure';
import { insertedNotes } from './modifiedTracker';
import { getModifiedTracker } from './sharedModifiedTracker';
import { Spinner } from '../../ui/Feedback';
import './coproducer.css';

interface Props {
  /** Saves the project (App passes the shared save controller). Used when the project has no id yet. */
  onSave(): void;
}

const CANNOT_ADD_MESSAGE = 'This idea could not be added safely.';
const AUDIO_UNAVAILABLE = 'Audio could not start, so the preview cannot play.';

const CONFIRMATION_MS = 6000;

export function CoProducerPanel({ onSave }: Props) {
  const { session } = useSession();
  const userId = session?.user?.id ?? null;
  const projectId = useProjectStore((s) => s.meta.projectId);
  const suggestions = useSuggestionsStore((s) => s.suggestions);
  const selectedId = useSuggestionsStore((s) => s.selectedId);
  const loading = useSuggestionsStore((s) => s.loading);

  const [justConfirmed, setJustConfirmed] = useState<string | null>(null);
  // Remembered per user id in localStorage; read each render so a sign-in as another user is honoured.
  const confirmed = (userId !== null && justConfirmed === userId) || isDisclosureConfirmed(userId);
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [result, setResult] = useState<AiRecommendResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [wait, setWait] = useState<number | null>(null);
  const [audioNote, setAudioNote] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState<{ projectId: string; decision: NewDecision } | null>(null);
  const [memoryKey, setMemoryKey] = useState(0);
  const decisions = useDecisions(projectId, memoryKey);
  const abortRef = useRef<AbortController | null>(null);
  const refineAbortRef = useRef<AbortController | null>(null);
  const [refineNotices, setRefineNotices] = useState<string[]>([]);
  const previewedRef = useRef(false);

  // The confirmation text disappears after a few seconds. UI text only; it schedules no audio.
  useEffect(() => {
    if (confirmation === null) return;
    const id = setTimeout(() => setConfirmation(null), CONFIRMATION_MS);
    return () => clearTimeout(id);
  }, [confirmation]);

  // Seconds-until-allowed countdown. UI text only; it schedules no audio.
  useEffect(() => {
    if (wait === null || wait <= 0) return;
    const id = setInterval(() => setWait((w) => (w === null ? null : Math.max(0, w - 1))), 1000);
    return () => clearInterval(id);
  }, [wait === null || wait <= 0]); // eslint-disable-line react-hooks/exhaustive-deps -- restart only when the countdown starts or ends

  const stopPreview = useCallback(() => {
    if (previewedRef.current) {
      previewedRef.current = false;
      try {
        getAudioRuntime().engine.stopPreview();
      } catch {
        // The audio layer is not up, so there is nothing to stop.
      }
    }
    suggestionsStore.getState().clearSelection();
  }, []);

  // On unmount: abort any request and stop the preview.
  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
      refineAbortRef.current?.abort();
      if (previewedRef.current) {
        previewedRef.current = false;
        try {
          getAudioRuntime().engine.stopPreview();
        } catch {
          // Nothing to stop.
        }
      }
      suggestionsStore.getState().clearSelection();
      suggestionsStore.getState().setLoading(false);
    },
    [],
  );

  const run = useCallback(async () => {
    const meta = getState().meta;
    if (meta.projectId === null) return;
    const built = buildValidatedSnapshot(getState().doc);
    if (!built.ok) {
      setFailure(built.error.message);
      setWait(null);
      return; // nothing is sent
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const store = suggestionsStore.getState();
    store.setLoading(true);
    store.setError(null);
    setConfirmation(null);
    setFailure(null);
    setWait(null);
    setRefineNotices([]);
    try {
      const response = await recommend(meta.projectId, built.snapshot, { signal: controller.signal });
      if (abortRef.current !== controller) return;
      stopPreview();
      setResult(response);
      suggestionsStore.getState().setSuggestions(response.suggestions);
    } catch (e) {
      if (abortRef.current !== controller) return;
      // Cancel keeps the existing suggestions and the Project as they are (Req 8.10).
      if (e instanceof AiCancelledError || controller.signal.aborted) return;
      const f = describeAiFailure(e);
      setFailure(f.message);
      setWait(f.retryAfterSeconds);
      suggestionsStore.getState().setError(f.message);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        suggestionsStore.getState().setLoading(false);
      }
    }
  }, [stopPreview]);

  const ask = () => {
    if (!confirmed) {
      setDisclosureOpen(true);
      return;
    }
    void run();
  };

  const confirmDisclosure = () => {
    rememberDisclosureConfirmed(userId);
    setJustConfirmed(userId);
    setDisclosureOpen(false);
    void run();
  };

  const cancel = () => {
    const c = abortRef.current;
    abortRef.current = null;
    c?.abort();
    suggestionsStore.getState().setLoading(false);
  };

  const audition = async (s: Suggestion) => {
    try {
      const { engine } = getAudioRuntime();
      const started = await engine.start();
      if (!started.ok) {
        setAudioNote(AUDIO_UNAVAILABLE);
        return;
      }
      setAudioNote(null);
      engine.startPreview(s); // replaces the previous preview
      previewedRef.current = true;
      suggestionsStore.getState().select(s.id);
      // Show the target Track so the ghost is visible there (UI state only, the Project is untouched).
      const target = resolveTargetTrack(getState().doc, s.layer);
      if (target) uiStore.getState().selectTrack(target.id);
    } catch {
      setAudioNote(AUDIO_UNAVAILABLE);
    }
  };

  // Saves a decision. A failed save never undoes the accepted notes (Req 11.1); it shows a retry notice.
  const saveDecision = async (pid: string, decision: NewDecision) => {
    try {
      await createDecision(pid, decision); // a 409 resolves as already saved
      if (decision.outcome === 'accepted') getModifiedTracker().markReady(decision.id); // its edits may be sent now
      setUnsaved((u) => (u?.decision.id === decision.id ? null : u));
    } catch {
      setUnsaved({ projectId: pid, decision });
    }
    setMemoryKey((k) => k + 1);
  };

  const retryDecision = async () => {
    if (unsaved) await saveDecision(unsaved.projectId, unsaved.decision);
  };

  const record = (s: Suggestion, outcome: 'accepted' | 'rejected' | 'refined') => {
    const pid = getState().meta.projectId;
    if (pid === null) return;
    const decision = newDecision({
      suggestionId: s.id,
      layer: s.layer,
      outcome,
      provider: s.provider,
      pattern: s.pattern,
      citedDecisionIds: s.citedDecisionIds,
      requestId: result?.requestId ?? null,
    });
    void saveDecision(pid, decision);
    return decision;
  };

  const removeSuggestion = (id: string) => {
    const store = suggestionsStore.getState();
    store.setSuggestions(store.suggestions.filter((x) => x.id !== id));
  };

  // Refine one card. Resolves to null on success (the card is replaced) or to a plain error message.
  const refineSuggestion = async (s: Suggestion, instruction: string): Promise<string | null> => {
    const pid = getState().meta.projectId;
    if (pid === null) return 'Save the project first.';
    const built = buildValidatedSnapshot(getState().doc);
    if (!built.ok) return built.error.message; // nothing is sent
    const controller = new AbortController();
    refineAbortRef.current = controller;
    try {
      const response = await refine(pid, built.snapshot, s, instruction, { signal: controller.signal });
      if (response.suggestions.length === 0) return 'The co-producer had no new idea. Try different words.';
      stopPreview();
      const store = suggestionsStore.getState();
      store.setSuggestions(store.suggestions.flatMap((x) => (x.id === s.id ? response.suggestions : [x])));
      setRefineNotices(response.notices.map(noticeText));
      record(s, 'refined'); // base suggestion; a failed save only shows the retry notice (Req 9.1)
      return null;
    } catch (e) {
      if (e instanceof AiCancelledError || controller.signal.aborted) return null;
      if (e instanceof RequestInProgressError) return REFINE_IN_PROGRESS_MESSAGE;
      return describeAiFailure(e).message;
    } finally {
      if (refineAbortRef.current === controller) refineAbortRef.current = null;
    }
  };

  const accept = (s: Suggestion) => {
    stopPreview();
    setConfirmation(null);
    setAcceptError(null);
    if (checkSuggestion(s, getState().doc.settings.loop.bars).length > 0) {
      setAcceptError(CANNOT_ADD_MESSAGE);
      return;
    }
    const targetBefore = resolveTargetTrack(getState().doc, s.layer);
    const beforeIds = new Set((targetBefore?.notes ?? []).map((n) => n.id));
    const applied = applyCandidate(s); // one store action, one version step
    if (!applied.ok) {
      setAcceptError(CANNOT_ADD_MESSAGE);
      return;
    }
    removeSuggestion(s.id);
    // Selects the Track (the editor switches to it) and asks the Piano_Roll to scroll to the new notes.
    uiStore.getState().revealNotes(applied.trackId);
    const track = getState().doc.tracks.find((t) => t.id === applied.trackId);
    setConfirmation(acceptConfirmation(track?.name ?? 'the track', s.pattern.kind === 'drums'));
    const decision = record(s, 'accepted');
    // Remember which notes this accept inserted, so later edits can mark the decision as modified (Req 11.2).
    const pid = getState().meta.projectId;
    if (decision && pid !== null && s.pattern.kind === 'notes' && track) {
      getModifiedTracker().track({
        decisionId: decision.id,
        projectId: pid,
        trackId: track.id,
        inserted: insertedNotes(beforeIds, track.notes),
        before: beforeIds,
      });
    }
  };

  const reject = (s: Suggestion) => {
    stopPreview();
    setConfirmation(null);
    setAcceptError(null);
    removeSuggestion(s.id); // the Project is not touched (Req 8.6)
    record(s, 'rejected');
  };

  const waiting = wait !== null && wait > 0;
  const saveFirst = projectId === null;
  const askLabel = suggestions.length > 0 ? 'Ask again' : 'Ask the co-producer';

  return (
    <div className="coproducer-panel">
      <h2>Co-producer</h2>

      {saveFirst ? (
        <div>
          <p>Save the project first</p>
          <p>The co-producer needs a saved project to work with.</p>
          <button type="button" className="btn-primary" onClick={onSave}>
            Save
          </button>
        </div>
      ) : (
        <div className="coproducer-ask-area">
          {!confirmed && <p className="coproducer-off">The AI helper is off until you read and accept the data notice.</p>}
          <button type="button" className="btn-primary btn-lg btn-block" onClick={ask} disabled={loading} aria-busy={loading}>
            {askLabel}
          </button>
          {loading && (
            <span role="status" className="coproducer-loading">
              <Spinner />
              Thinking about your song... This can take a minute or two.{' '}
              <button type="button" className="btn-ghost" onClick={cancel}>
                Cancel
              </button>
            </span>
          )}
        </div>
      )}

      {failure && (
        <p role="alert" className="coproducer-failure notice notice-error">
          {wait === null ? failure : waiting ? rateLimitMessage(wait) : 'You can ask again now.'}{' '}
          {!saveFirst && (
            <button type="button" onClick={ask} disabled={loading || waiting}>
              Retry
            </button>
          )}
        </p>
      )}

      {audioNote && (
        <p role="alert" className="notice notice-error">
          {audioNote}
        </p>
      )}

      {result && (
        <div className="coproducer-result">
          <p>
            Idea source: <strong>{providerLabel(result.provider)}</strong>. Suggested layer:{' '}
            <strong>{layerWords(result.targetLayer)}</strong>.
          </p>
          {result.notices.map((n, i) => (
            <p key={`${n.code}-${i}`} role="status" className="coproducer-notice">
              {noticeText(n)}
            </p>
          ))}
        </div>
      )}

      {refineNotices.map((t) => (
        <p key={`-${t}`} role="status" className="coproducer-notice">
          {t}
        </p>
      ))}

      {confirmation && (
        <p role="status" aria-live="polite" className="notice coproducer-confirmation">
          {confirmation}
        </p>
      )}
      {acceptError && (
        <p role="alert" className="notice notice-error">
          {acceptError}
        </p>
      )}
      {unsaved && (
        <p role="alert" className="notice notice-error">
          Your choice could not be saved to memory.{' '}
          <button type="button" onClick={() => void retryDecision()}>
            Retry
          </button>
        </p>
      )}

      <SuggestionList
        suggestions={suggestions}
        selectedId={selectedId}
        onAudition={(s) => void audition(s)}
        onStopPreview={stopPreview}
        onAccept={accept}
        onReject={reject}
        onRefine={refineSuggestion}
        decisions={decisions.records ?? []}
      />

      {!saveFirst && projectId !== null && (
        <DecisionMemory
          records={decisions.records}
          error={decisions.error}
          onClear={decisions.clear}
          onRetry={decisions.reload}
        />
      )}

      {disclosureOpen && (
        <DataDisclosureDialog onConfirm={confirmDisclosure} onDismiss={() => setDisclosureOpen(false)} />
      )}
    </div>
  );
}
