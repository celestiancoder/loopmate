// Piano roll editor (Req 3.1, 4.4, 16.4, 16.6).
// Three stacked canvases: grid (in-scale shading), notes, overlay (playhead + drag preview).
// It shows only the selected Track's notes. Edits never call store actions here:
// pointer and key events go to createInteractions, which owns the gesture to action mapping.
// The playhead is drawn imperatively from the shared playhead clock (requestAnimationFrame), with no React state (Req 16.2).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { getAudioRuntime } from '../../audio/audioRuntime';
import type { Note, TrackType } from '../../domain/types';
import { useGhostPattern } from '../../store/ghost';
import { useProjectStore } from '../../store/projectStore';
import { useUiStore } from '../../store/uiStore';
import { trackColour } from '../../ui/theme';
import { GridSelector } from './GridSelector';
import { createInteractions, type Interactions } from './interactions';
import {
  COLORS,
  MAX_PITCH,
  drawGhostNotes,
  drawGrid,
  drawNotes,
  drawOverlay,
  pitchToY,
  revealScrollRow,
  setupCanvas,
  tickToX,
  type GhostNote,
  type Viewport,
} from './render';
import './pianoroll.css';

const ROW_HEIGHT = 14;
const PX_PER_TICK = 0.1;
/** Row 43 is pitch 84, so the first view sits around middle C. */
const INITIAL_SCROLL_ROW = 43;
const DEFAULT_SIZE = { width: 800, height: 420 };

const EMPTY_NOTES: readonly Note[] = [];
const EMPTY_GHOST: readonly GhostNote[] = [];

type Ctx = CanvasRenderingContext2D;
const contextOf = (canvas: HTMLCanvasElement | null): Ctx | null => canvas?.getContext('2d') ?? null;

function VelocityInput({ velocity, onEnter }: { velocity: number | null; onEnter: (v: unknown) => string | null }) {
  const [text, setText] = useState(velocity === null ? '' : String(velocity));
  const [error, setError] = useState<string | null>(null);

  const commit = () => {
    if (velocity === null) return;
    const trimmed = text.trim();
    const message = onEnter(trimmed === '' ? Number.NaN : Number(trimmed));
    setError(message);
    if (message) setText(String(velocity)); // invalid: keep the previous value
  };

  return (
    <div className="pianoroll-velocity">
      <label>
        Velocity{' '}
        <input
          type="text"
          inputMode="numeric"
          aria-label="Velocity"
          value={text}
          disabled={velocity === null}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
      </label>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

export function PianoRoll() {
  const trackId = useUiStore((s) => s.selectedTrackId);
  const selectedIds = useUiStore((s) => s.selectedNoteIds);
  const revealNonce = useUiStore((s) => s.revealNonce);
  const track = useProjectStore((s) => s.doc.tracks.find((t) => t.id === trackId));
  const key = useProjectStore((s) => s.doc.settings.key);
  const scale = useProjectStore((s) => s.doc.settings.scale);
  const notes = track?.notes ?? EMPTY_NOTES;
  const trackType: TrackType | null = track?.type ?? null;
  // Notes a selected Suggestion would add (Req 8.26). Derived from the suggestions, never from the Project_Store.
  const ghostPattern = useGhostPattern(trackId);
  const ghostNotes = ghostPattern?.kind === 'notes' ? ghostPattern.notes : EMPTY_GHOST;

  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const notesRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(DEFAULT_SIZE);

  // Live values read by imperative code. Kept in refs so the Project is never copied.
  const trackIdRef = useRef<string | null>(null);
  const trackTypeRef = useRef<TrackType | null>(null);
  const notesDataRef = useRef<readonly Note[]>(EMPTY_NOTES);
  const selectedRef = useRef<ReadonlySet<string>>(new Set());
  const ghostRef = useRef<readonly GhostNote[]>(EMPTY_GHOST);
  const vpRef = useRef<Viewport>({
    ...DEFAULT_SIZE,
    scrollTick: 0,
    scrollRow: INITIAL_SCROLL_ROW,
    pxPerTick: PX_PER_TICK,
    rowHeight: ROW_HEIGHT,
    key: 0,
    scale: 'major',
  });
  const playheadRef = useRef<number | null>(null);
  const interactionsRef = useRef<Interactions | null>(null);

  const paintGrid = useCallback(() => {
    const ctx = contextOf(gridRef.current);
    if (ctx) drawGrid(ctx, vpRef.current);
  }, []);
  const paintNotes = useCallback(() => {
    const ctx = contextOf(notesRef.current);
    if (!ctx) return;
    const colour = trackColour(trackTypeRef.current);
    drawNotes(ctx, vpRef.current, notesDataRef.current, selectedRef.current, colour);
    drawGhostNotes(ctx, vpRef.current, ghostRef.current, colour); // faded, not clickable
  }, []);
  const paintOverlay = useCallback(() => {
    const ctx = contextOf(overlayRef.current);
    if (!ctx) return;
    const vp = vpRef.current;
    drawOverlay(ctx, vp, playheadRef.current, interactionsRef.current?.getBox() ?? null);
    for (const p of interactionsRef.current?.getPreview() ?? []) {
      const x = tickToX(p.startTick, vp);
      const y = pitchToY(p.pitch, vp);
      const w = p.durationTick * vp.pxPerTick;
      ctx.fillStyle = COLORS.dragFill;
      ctx.fillRect(x, y, w, vp.rowHeight);
      ctx.strokeStyle = COLORS.dragStroke;
      ctx.strokeRect(x, y, w, vp.rowHeight);
    }
  }, []);
  const paintAll = useCallback(() => {
    paintGrid();
    paintNotes();
    paintOverlay();
  }, [paintGrid, paintNotes, paintOverlay]);

  // Sync live refs from React state first, so the painting effects below read fresh values.
  useEffect(() => {
    trackIdRef.current = trackId;
    trackTypeRef.current = trackType;
    notesDataRef.current = notes;
    selectedRef.current = new Set(selectedIds);
    ghostRef.current = ghostNotes;
  }, [trackId, trackType, notes, selectedIds, ghostNotes]);

  // Size, key and scale: resize the canvases and repaint the grid (in-scale shading, Req 1.5).
  useEffect(() => {
    vpRef.current = { ...vpRef.current, width: size.width, height: size.height, key, scale };
    for (const ref of [gridRef, notesRef, overlayRef]) {
      const canvas = ref.current;
      const ctx = contextOf(canvas);
      if (canvas && ctx) setupCanvas(canvas, ctx, size.width, size.height, window.devicePixelRatio || 1);
    }
    paintAll();
  }, [size, key, scale, paintAll]);

  // Switching Track, or a reveal request after accept: scroll vertically so the notes are in view.
  // Only the viewport changes here, never the Project_Store.
  useEffect(() => {
    const vp = vpRef.current;
    const row = revealScrollRow(
      notesDataRef.current.map((n) => n.pitch),
      vp.scrollRow,
      vp.height,
      vp.rowHeight,
    );
    if (row !== vp.scrollRow) {
      vpRef.current = { ...vp, scrollRow: row };
      paintAll();
    }
  }, [trackId, revealNonce, paintAll]);

  // Notes or selection changed (including switching Track): repaint the notes layer (Req 4.4).
  useEffect(() => {
    paintNotes();
    paintOverlay();
  }, [notes, selectedIds, trackId, ghostNotes, paintNotes, paintOverlay]);

  // Follow the container size.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const width = Math.floor(el.clientWidth);
      const height = Math.floor(el.clientHeight);
      if (width > 0 && height > 0) setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Interactions with getters, so they always see the latest Track, notes and viewport.
  useEffect(() => {
    interactionsRef.current = createInteractions({
      getTrackId: () => trackIdRef.current,
      getNotes: () => notesDataRef.current,
      getViewport: () => vpRef.current,
      onChange: paintOverlay,
      onPreview: (pitch) => {
        const type = trackTypeRef.current;
        if (type) getAudioRuntime().engine.previewNote(pitch, type);
      },
      onPreviewEnd: () => getAudioRuntime().engine.releasePreview(),
    });
    return () => {
      interactionsRef.current?.cancel();
      interactionsRef.current = null;
    };
  }, [paintOverlay]);

  // Wheel scroll. A native listener, so the page does not scroll too.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const vp = vpRef.current;
      const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (horizontal) {
        const delta = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
        vpRef.current = { ...vp, scrollTick: Math.max(0, vp.scrollTick + delta / vp.pxPerTick) };
      } else {
        const maxRow = Math.max(0, MAX_PITCH + 1 - vp.height / vp.rowHeight);
        const row = Math.min(maxRow, Math.max(0, vp.scrollRow + e.deltaY / vp.rowHeight));
        vpRef.current = { ...vp, scrollRow: row };
      }
      paintAll();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [paintAll]);

  // Playhead: follows the shared playhead clock, which runs one rAF loop only while playing (Req 16.2).
  useEffect(() => {
    try {
      return getAudioRuntime().clock.subscribe((tick, playing) => {
        // Paused keeps the line, stopped (position 0) clears it.
        playheadRef.current = playing || tick > 0 ? tick : null;
        paintOverlay();
      });
    } catch {
      return undefined; // audio runtime not ready yet
    }
  }, [paintOverlay]);

  const localPoint = (e: ReactPointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    containerRef.current?.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const { x, y } = localPoint(e);
    interactionsRef.current?.pointerDown(x, y, { shift: e.shiftKey });
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = localPoint(e);
    interactionsRef.current?.pointerMove(x, y);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = localPoint(e);
    interactionsRef.current?.pointerUp(x, y);
  };

  const selectedNote = notes.find((n) => selectedIds.includes(n.id)) ?? null;
  const enterVelocity = (value: unknown): string | null => {
    const result = interactionsRef.current?.enterVelocity(value);
    return result && !result.ok ? result.error.message : null;
  };

  const canvasStyle = { position: 'absolute', left: 0, top: 0, width: size.width, height: size.height } as const;

  return (
    <div className="pianoroll" data-layer={trackType ?? undefined}>
      <div className="pianoroll-toolbar">
        <GridSelector />
        <VelocityInput
          key={`${selectedNote?.id ?? 'none'}:${selectedNote?.velocity ?? ''}`}
          velocity={selectedNote?.velocity ?? null}
          onEnter={enterVelocity}
        />
      </div>
      <div
        ref={containerRef}
        className="pianoroll-surface"
        data-testid="pianoroll-surface"
        tabIndex={0}
        aria-label="Piano roll"
        style={{ position: 'relative', isolation: 'isolate', zIndex: 0, width: '100%', height: DEFAULT_SIZE.height, overflow: 'hidden' }}
        onKeyDown={(e) => {
          if (e.target instanceof HTMLInputElement) return;
          if (interactionsRef.current?.keyDown(e.key, { ctrl: e.ctrlKey || e.metaKey })) e.preventDefault();
        }}
      >
        <canvas ref={gridRef} data-layer="grid" style={canvasStyle} />
        <canvas ref={notesRef} data-layer="notes" style={canvasStyle} />
        <canvas
          ref={overlayRef}
          data-layer="overlay"
          style={{ ...canvasStyle, touchAction: 'none' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => interactionsRef.current?.cancel()}
        />
      </div>
    </div>
  );
}
