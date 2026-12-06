// Transport bar: play, pause, stop (Req 5.1, 5.2, 5.11, 15.4).
// The first Play press starts the audio engine (browser needs a user gesture).
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAudioRuntime } from '../../audio/audioRuntime';
import { PauseIcon, PlayIcon, StopIcon } from '../../ui/Icons';

const SOUND_PROBLEM = 'Sound could not start. Your song is safe, and you can keep editing.';

type TransportState = 'stopped' | 'playing' | 'paused';

/** True when the key press belongs to something the user is typing in. */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);
}

export function TransportBar() {
  const [state, setState] = useState<TransportState>('stopped');
  const [error, setError] = useState<string | null>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const play = useCallback(async () => {
    try {
      const { engine } = getAudioRuntime();
      const result = await engine.start();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setError(null);
      engine.play();
      setState('playing');
    } catch {
      setError(SOUND_PROBLEM);
    }
  }, []);

  const pause = useCallback(() => {
    try {
      getAudioRuntime().engine.pause();
      setState('paused');
    } catch {
      setError(SOUND_PROBLEM);
    }
  }, []);

  const stop = useCallback(() => {
    try {
      getAudioRuntime().engine.stop();
      setState('stopped');
    } catch {
      setError(SOUND_PROBLEM);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isTextTarget(e.target)) return;
      e.preventDefault(); // no page scroll, no extra button click
      if (stateRef.current === 'playing') pause();
      else void play();
    };
    // A focused button would otherwise also "click" when Space is released.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTextTarget(e.target)) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [play, pause]);

  // `active` marks the current state; the dot it adds in CSS means the cue is not colour alone.
  const cls = (base: string, active: boolean) => `transport-btn ${base}${active ? ' active' : ''}`;

  return (
    <div className="transport-bar" role="group" aria-label="Transport controls">
      <button
        type="button"
        className={cls('transport-play btn-primary', state === 'playing')}
        aria-label="Play" title="Play (Space)" aria-pressed={state === 'playing'}
        onClick={() => void play()}
      >
        <PlayIcon />
      </button>
      <button type="button" className={cls('transport-pause', state === 'paused')} aria-label="Pause" title="Pause (Space)" aria-pressed={state === 'paused'} onClick={pause}>
        <PauseIcon />
      </button>
      <button type="button" className={cls('transport-stop', false)} aria-label="Stop" title="Stop" onClick={stop}>
        <StopIcon />
      </button>
      {error && (
        <span role="alert" className="transport-error">
          {error}
        </span>
      )}
    </div>
  );
}
