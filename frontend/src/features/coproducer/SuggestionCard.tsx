// Suggestion_Card: one suggestion with everything visible at once (Req 8.15 to 8.17, 8.22, 8.23, 15.6, 15.11).
// All AI text is rendered as React text nodes, never as HTML (Req 17.5).
// Citations come from stored DecisionRecords passed in as props, never from AI text (Req 11.7).
import { useId, useState } from 'react';
import type { DecisionRecord, Suggestion } from '../../domain/types';
import { resolveTargetTrack } from '../../store/selectors';
import { useProjectStore } from '../../store/projectStore';
import { Spinner } from '../../ui/Feedback';
import { PlayIcon, StopIcon } from '../../ui/Icons';
import { GlossaryHelp } from './GlossaryHelp';
import { PatternThumbnail } from './PatternThumbnail';
import { citationLine } from './citations';

export interface SuggestionCardProps {
  suggestion: Suggestion;
  selected: boolean;
  onAudition(s: Suggestion): void;
  onStopPreview(): void;
  onAccept(s: Suggestion): void;
  onReject(s: Suggestion): void;
  /** Stored records this suggestion cites, already resolved. */
  citations?: DecisionRecord[];
  /**
   * Sends the refine instruction. Resolves to null on success (the card is then replaced) or to a plain
   * error message. Without it the Refine button stays disabled.
   */
  onRefine?: (s: Suggestion, instruction: string) => Promise<string | null>;
}

export const REFINE_MIN = 1;
export const REFINE_MAX = 200;
export const REFINE_LENGTH_MESSAGE = 'Your instruction must be 1 to 200 characters.';

export function SuggestionCard({
  suggestion: s,
  selected,
  onAudition,
  onStopPreview,
  onAccept,
  onReject,
  onRefine,
  citations = [],
}: SuggestionCardProps) {
  const headingId = useId();
  const loopBars = useProjectStore((st) => st.doc.settings.loop.bars);
  const target = useProjectStore((st) => resolveTargetTrack(st.doc, s.layer));
  const refineReady = onRefine !== undefined;
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const length = text.trim().length;
  const valid = length >= REFINE_MIN && length <= REFINE_MAX;

  const submit = async () => {
    if (!onRefine || !valid || busy) return;
    setBusy(true);
    setError(null);
    const failure = await onRefine(s, text.trim());
    // On success the list replaces this card, so only a failure needs to update it. The text stays.
    setBusy(false);
    if (failure !== null) setError(failure);
  };

  return (
    <article
      className="suggestion-card"
      aria-labelledby={headingId}
      data-selected={selected || undefined}
      data-layer={s.layer}
    >
      <h3 id={headingId} className="suggestion-title">
        {s.title}
      </h3>
      <p className="suggestion-description">{s.plainDescription}</p>
      <PatternThumbnail pattern={s.pattern} layer={s.layer} loopBars={loopBars} />
      <p className="suggestion-rationale">{s.rationale}</p>
      {citations.length > 0 && (
        <ul className="suggestion-citations" aria-label="Based on your past choices">
          {citations.map((r) => (
            <li key={r.id}>{citationLine(r)}</li>
          ))}
        </ul>
      )}
      <p className="suggestion-target">
        {target ? `Will be added to: ${target.name}` : `No ${s.layer} track yet`}
      </p>
      <GlossaryHelp text={`${s.title} ${s.plainDescription} ${s.rationale}`} />
      <div className="suggestion-actions">
        {selected ? (
          <button type="button" className="suggestion-preview" aria-label={`Stop ${s.title}`} onClick={onStopPreview}>
            <StopIcon />
            Stop
          </button>
        ) : (
          <button type="button" className="suggestion-preview" aria-label={`Play ${s.title}`} onClick={() => onAudition(s)}>
            <PlayIcon />
            Play
          </button>
        )}
        <button type="button" className="btn-primary" onClick={() => onAccept(s)}>
          Accept
        </button>
        <button type="button" onClick={() => onReject(s)}>
          Reject
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={!refineReady}
          title={refineReady ? undefined : 'Coming soon'}
          aria-expanded={refineReady ? open : undefined}
          onClick={() => setOpen((o) => !o)}
        >
          Refine{refineReady ? '' : ' (Coming soon)'}
        </button>
      </div>
      {refineReady && open && (
        <form
          className="suggestion-refine"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label htmlFor={fieldId}>How should this idea change?</label>
          <input
            id={fieldId}
            type="text"
            value={text}
            placeholder="For example: make it simpler"
            aria-invalid={touched && !valid}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              setTouched(true);
            }}
          />
          <button type="submit" className="btn-primary" disabled={!valid || busy} aria-busy={busy}>
            Send
          </button>
          <p aria-live="polite" className="suggestion-refine-note">
            {touched && !valid ? REFINE_LENGTH_MESSAGE : ''}
          </p>
          {busy && (
            <p role="status" className="loading-status">
              <Spinner />
              Adjusting this idea...
            </p>
          )}
          {error && (
            <p role="alert" className="notice notice-error">
              {error}
            </p>
          )}
        </form>
      )}
    </article>
  );
}
