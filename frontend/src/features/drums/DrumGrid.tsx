// Drum grid: 4 lanes x stepCount steps for the selected drums Track (Req 2.1, 2.2, 2.3, 2.8).
// The current-step highlight is drawn imperatively (a CSS class set by direct DOM access), driven by the shared
// playhead clock (one requestAnimationFrame loop that runs only while the engine is playing).
// No React state is involved in the highlight, so playback causes no re-renders.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { getAudioRuntime } from '../../audio/audioRuntime';
import type { DrumLane } from '../../domain/types';
import { stepTicks } from '../../domain/ticks';
import { toggleStep } from '../../store/actions';
import { useGhostPattern } from '../../store/ghost';
import { useProjectStore } from '../../store/projectStore';
import { useUiStore } from '../../store/uiStore';
import './drums.css';

const LANES: ReadonlyArray<{ lane: DrumLane; label: string }> = [
  { lane: 'kick', label: 'Kick' },
  { lane: 'snare', label: 'Snare' },
  { lane: 'closed_hat', label: 'Closed hi-hat' },
  { lane: 'open_hat', label: 'Open hi-hat' },
];

const STEPS_PER_BAR = 16;
export const PLAYING_CLASS = 'drum-cell--playing';
export const ERROR_MESSAGE = 'Could not change that step';
/** Steps a selected Suggestion would turn on. Faded and dashed, and not part of the Project (Req 8.26). */
export const GHOST_CLASS = 'step--ghost';
const ERROR_MS = 2000;

export interface DrumGridHandle {
  /** Highlights one step column (or clears with null). Direct DOM work, no React render. */
  setCurrentStep(step: number | null): void;
}

export const DrumGrid = forwardRef<DrumGridHandle>(function DrumGrid(_props, ref) {
  const trackId = useUiStore((s) => s.selectedTrackId);
  const pattern = useProjectStore((s) => s.doc.tracks.find((t) => t.id === trackId)?.drumPattern);
  const ghostPattern = useGhostPattern(trackId);
  const ghostSteps = ghostPattern?.kind === 'drums' ? ghostPattern.steps : null;
  const [error, setError] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<number | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setCurrentStep = useCallback((step: number | null) => {
    const root = rootRef.current;
    if (!root) return;
    const previous = currentRef.current;
    if (previous === step) {
      // Re-apply in case React rewrote a cell's className after a toggle.
      if (step === null) return;
    } else if (previous !== null) {
      root.querySelectorAll(`[data-step="${previous}"]`).forEach((el) => el.classList.remove(PLAYING_CLASS));
    }
    if (step !== null) {
      root.querySelectorAll(`[data-step="${step}"]`).forEach((el) => el.classList.add(PLAYING_CLASS));
    }
    currentRef.current = step;
  }, []);

  useImperativeHandle(ref, () => ({ setCurrentStep }), [setCurrentStep]);

  const stepCount = pattern?.stepCount;
  useEffect(() => {
    if (!stepCount) return;
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = getAudioRuntime().clock.subscribe((ticks, playing) => {
        setCurrentStep(playing ? Math.floor(ticks / stepTicks) % stepCount : null);
      });
    } catch {
      // audio runtime not ready yet: nothing to follow
    }
    return () => {
      unsubscribe?.();
      setCurrentStep(null);
    };
  }, [stepCount, setCurrentStep]);

  useEffect(
    () => () => {
      if (errorTimer.current) clearTimeout(errorTimer.current);
    },
    [],
  );

  if (!trackId || !pattern) return <p className="slot-placeholder">Select a drums track to edit it.</p>;

  const onToggle = (lane: DrumLane, step: number) => {
    const result = toggleStep(trackId, lane, step);
    if (result.ok) return;
    // The store is the source of truth and did not change, so there is nothing to revert.
    setError(true);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(false), ERROR_MS);
  };

  return (
    <div className="drum-grid" ref={rootRef} data-testid="drum-grid">
      {error && (
        <p className="drum-grid__error" role="alert">
          {ERROR_MESSAGE}
        </p>
      )}
      {LANES.map(({ lane, label }) => (
        <div className="drum-lane" key={lane} role="group" aria-label={label}>
          <span className="drum-lane__label">{label}</span>
          <div className="drum-lane__cells" style={{ gridTemplateColumns: `repeat(${STEPS_PER_BAR}, 1fr)` }}>
            {pattern.steps[lane].map((active, step) => (
              <button
                key={step}
                type="button"
                data-step={step}
                data-lane={lane}
                aria-label={`${label} step ${step + 1}`}
                aria-pressed={active}
                className={[
                  'drum-cell',
                  `drum-cell--${lane}`,
                  active ? 'drum-cell--active' : '',
                  !active && ghostSteps?.[lane].includes(step) ? GHOST_CLASS : '',
                  step % 4 === 0 ? 'drum-cell--beat' : '',
                  step % STEPS_PER_BAR === 0 ? 'drum-cell--bar' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => onToggle(lane, step)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});
