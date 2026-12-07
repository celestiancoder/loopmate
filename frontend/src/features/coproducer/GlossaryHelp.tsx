// "What is this?" button and popover for one Suggestion_Card (Req 8.29).
// The button shows only when the card text uses a glossary term. All text is rendered as plain text.
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { findTerms } from './glossary';

export function GlossaryHelp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  // Only the text matters, so typing in the Refine box or opening the popover does not search again.
  const terms = useMemo(() => findTerms(text), [text]);
  if (terms.length === 0) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || !open) return;
    e.stopPropagation(); // closes only this popover
    setOpen(false);
  };

  return (
    <span className="glossary-help" onKeyDown={onKeyDown}>
      <button
        type="button"
        className="btn-ghost glossary-button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        What is this?
      </button>
      {open && (
        <div id={popoverId} role="tooltip" className="glossary-popover">
          <dl>
            {terms.map((t) => (
              <div key={t.term}>
                <dt>{t.term}</dt>
                <dd>{t.explanation}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </span>
  );
}
