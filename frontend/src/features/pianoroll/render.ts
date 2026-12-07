// Piano roll canvas drawing. Three stacked canvases:
//   1. grid layer: in-scale row shading plus beat and bar lines
//   2. notes layer
//   3. overlay layer: playhead and drag rectangle
// Every function takes a 2D context and a Viewport, so tests can use a recording fake context.
// Only rows and ticks inside the viewport are drawn.
import { PPQ, barTicks } from '../../domain/ticks';
import type { Note, PitchClass, ScaleId } from '../../domain/types';
import { isInScale } from '../../theory/scales';
import { CANVAS_COLOURS, TRACK_COLOURS } from '../../ui/theme';

export const MAX_PITCH = 127;
export const MAX_DEVICE_PIXEL_RATIO = 2;

/** The subset of CanvasRenderingContext2D the piano roll uses. */
export type DrawContext = Pick<
  CanvasRenderingContext2D,
  'fillStyle' | 'strokeStyle' | 'lineWidth' | 'fillRect' | 'strokeRect' | 'clearRect' | 'setTransform'
> &
  /** Optional: only the ghost outline uses it, and a context without it just draws a solid outline. */
  Partial<Pick<CanvasRenderingContext2D, 'setLineDash'>>;

/** What part of the roll is visible, in CSS pixels, and how it maps to ticks and pitches. */
export interface Viewport {
  /** canvas size in CSS pixels */
  width: number;
  height: number;
  /** tick at the left edge */
  scrollTick: number;
  /** rows scrolled from the top; row 0 is pitch 127 */
  scrollRow: number;
  pxPerTick: number;
  rowHeight: number;
  key: PitchClass;
  scale: ScaleId;
}

/** Canvas colours from the shared theme (src/ui/theme.ts). `note` is the default note colour;
 *  the piano roll passes the selected track's layer colour to drawNotes instead. */
export const COLORS = {
  background: CANVAS_COLOURS.background,
  inScaleRow: CANVAS_COLOURS.inScaleRow,
  rootRow: CANVAS_COLOURS.rootRow,
  beatLine: CANVAS_COLOURS.beatLine,
  barLine: CANVAS_COLOURS.barLine,
  note: TRACK_COLOURS.melody,
  noteSelected: CANVAS_COLOURS.noteSelected,
  playhead: CANVAS_COLOURS.playhead,
  dragFill: CANVAS_COLOURS.dragFill,
  dragStroke: CANVAS_COLOURS.dragStroke,
} as const;

export const BEAT_LINE_WIDTH = 1;
export const BAR_LINE_WIDTH = 2;

/** Canvas pixel scale: the device ratio, never above 2 and never below 1. */
export const cappedDevicePixelRatio = (dpr: number): number =>
  Number.isFinite(dpr) && dpr > 1 ? Math.min(dpr, MAX_DEVICE_PIXEL_RATIO) : 1;

/** Sizes a canvas backing store for sharp drawing and scales the context to CSS pixels. */
export const setupCanvas = (
  canvas: { width: number; height: number },
  ctx: Pick<CanvasRenderingContext2D, 'setTransform'>,
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): number => {
  const ratio = cappedDevicePixelRatio(devicePixelRatio);
  canvas.width = Math.round(cssWidth * ratio);
  canvas.height = Math.round(cssHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ratio;
};

export const tickToX = (tick: number, vp: Viewport): number => (tick - vp.scrollTick) * vp.pxPerTick;
/**
 * Scroll row that brings a set of pitches into view. Returns the current row when they are already
 * fully visible, centres the range otherwise, and aligns the top when the range is taller than the view.
 */
export function revealScrollRow(
  pitches: readonly number[],
  currentRow: number,
  viewHeight: number,
  rowHeight: number,
): number {
  if (pitches.length === 0) return currentRow;
  const visibleRows = viewHeight / rowHeight;
  const maxRow = Math.max(0, MAX_PITCH + 1 - visibleRows);
  const top = MAX_PITCH - Math.max(...pitches);
  const bottom = MAX_PITCH - Math.min(...pitches) + 1;
  if (top >= currentRow && bottom <= currentRow + visibleRows) return currentRow;
  const wanted = bottom - top >= visibleRows ? top : (top + bottom) / 2 - visibleRows / 2;
  return Math.min(maxRow, Math.max(0, wanted));
}

export const xToTick = (x: number, vp: Viewport): number => x / vp.pxPerTick + vp.scrollTick;
/** Top edge of the row for a pitch. */
export const pitchToY = (pitch: number, vp: Viewport): number =>
  (MAX_PITCH - pitch - vp.scrollRow) * vp.rowHeight;
export const yToPitch = (y: number, vp: Viewport): number =>
  MAX_PITCH - Math.floor(y / vp.rowHeight + vp.scrollRow);

export interface VisibleRange {
  tickStart: number;
  tickEnd: number;
  /** lowest pitch with any visible pixel, clamped to 0 */
  pitchLow: number;
  /** highest pitch with any visible pixel, clamped to 127 */
  pitchHigh: number;
}

export const visibleRange = (vp: Viewport): VisibleRange => ({
  tickStart: vp.scrollTick,
  tickEnd: vp.scrollTick + vp.width / vp.pxPerTick,
  pitchLow: Math.max(0, Math.floor(MAX_PITCH - vp.scrollRow - vp.height / vp.rowHeight) + 1),
  pitchHigh: Math.min(MAX_PITCH, Math.ceil(MAX_PITCH + 1 - vp.scrollRow) - 1),
});

/** Layer 1: background, in-scale row shading, beat and bar lines. */
export const drawGrid = (ctx: DrawContext, vp: Viewport): void => {
  ctx.clearRect(0, 0, vp.width, vp.height);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, vp.width, vp.height);

  const range = visibleRange(vp);
  for (let pitch = range.pitchLow; pitch <= range.pitchHigh; pitch++) {
    if (!isInScale(pitch, vp.key, vp.scale)) continue;
    ctx.fillStyle = (pitch - vp.key) % 12 === 0 ? COLORS.rootRow : COLORS.inScaleRow;
    ctx.fillRect(0, pitchToY(pitch, vp), vp.width, vp.rowHeight);
  }

  const firstBeat = Math.max(0, Math.ceil(range.tickStart / PPQ));
  const lastBeat = Math.floor(range.tickEnd / PPQ);
  for (let beat = firstBeat; beat <= lastBeat; beat++) {
    const tick = beat * PPQ;
    const isBar = tick % barTicks === 0;
    const lineWidth = isBar ? BAR_LINE_WIDTH : BEAT_LINE_WIDTH;
    ctx.fillStyle = isBar ? COLORS.barLine : COLORS.beatLine;
    ctx.fillRect(tickToX(tick, vp) - lineWidth / 2, 0, lineWidth, vp.height);
  }
};

/** Layer 2: notes that overlap the viewport, in `noteColour` (the track's layer colour). */
export const drawNotes = (
  ctx: DrawContext,
  vp: Viewport,
  notes: readonly Note[],
  selectedIds: ReadonlySet<string> = new Set(),
  noteColour: string = COLORS.note,
): void => {
  ctx.clearRect(0, 0, vp.width, vp.height);
  const range = visibleRange(vp);
  for (const note of notes) {
    const end = note.startTick + note.durationTick;
    if (end < range.tickStart || note.startTick > range.tickEnd) continue;
    if (note.pitch < range.pitchLow || note.pitch > range.pitchHigh) continue;
    ctx.fillStyle = selectedIds.has(note.id) ? COLORS.noteSelected : noteColour;
    ctx.fillRect(
      tickToX(note.startTick, vp),
      pitchToY(note.pitch, vp),
      note.durationTick * vp.pxPerTick,
      vp.rowHeight,
    );
  }
};

/** A note a Suggestion would add. Drawn faded and never hit-tested (Req 8.26). */
export type GhostNote = Pick<Note, 'pitch' | 'startTick' | 'durationTick'>;

/** Fill opacity of a ghost note (about 35 percent, design.md "Ghost_Preview"). */
export const GHOST_ALPHA = 0.35;
const GHOST_DASH: readonly number[] = [4, 3];

/** `#rrggbb` as `rgba(r, g, b, alpha)`. */
export const withAlpha = (hex: string, alpha: number): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

/**
 * Layer 2, after the real notes: ghost notes in the track's layer colour at about 35 percent opacity,
 * with a 1 px dashed outline, so they look different from real notes (Req 8.26).
 */
export const drawGhostNotes = (
  ctx: DrawContext,
  vp: Viewport,
  notes: readonly GhostNote[],
  colour: string,
): void => {
  if (notes.length === 0) return;
  const range = visibleRange(vp);
  ctx.setLineDash?.([...GHOST_DASH]);
  ctx.lineWidth = 1;
  for (const note of notes) {
    const end = note.startTick + note.durationTick;
    if (end < range.tickStart || note.startTick > range.tickEnd) continue;
    if (note.pitch < range.pitchLow || note.pitch > range.pitchHigh) continue;
    const x = tickToX(note.startTick, vp);
    const y = pitchToY(note.pitch, vp);
    const w = note.durationTick * vp.pxPerTick;
    ctx.fillStyle = withAlpha(colour, GHOST_ALPHA);
    ctx.fillRect(x, y, w, vp.rowHeight);
    ctx.strokeStyle = colour;
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), vp.rowHeight - 1);
  }
  ctx.setLineDash?.([]);
};

export interface DragRect {
  startTick: number;
  endTick: number;
  /** pitch rows, inclusive */
  pitchA: number;
  pitchB: number;
}

/** Layer 3: playhead line and optional drag rectangle. Cheap enough to run every frame. */
export const drawOverlay = (
  ctx: DrawContext,
  vp: Viewport,
  playheadTick: number | null,
  dragRect: DragRect | null = null,
): void => {
  ctx.clearRect(0, 0, vp.width, vp.height);
  if (dragRect) {
    const x1 = tickToX(Math.min(dragRect.startTick, dragRect.endTick), vp);
    const x2 = tickToX(Math.max(dragRect.startTick, dragRect.endTick), vp);
    const top = pitchToY(Math.max(dragRect.pitchA, dragRect.pitchB), vp);
    const bottom = pitchToY(Math.min(dragRect.pitchA, dragRect.pitchB), vp) + vp.rowHeight;
    ctx.fillStyle = COLORS.dragFill;
    ctx.fillRect(x1, top, x2 - x1, bottom - top);
    ctx.strokeStyle = COLORS.dragStroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, top, x2 - x1, bottom - top);
  }
  if (playheadTick !== null) {
    const x = tickToX(playheadTick, vp);
    if (x >= 0 && x <= vp.width) {
      ctx.fillStyle = COLORS.playhead;
      ctx.fillRect(x - 1, 0, 2, vp.height);
    }
  }
};
