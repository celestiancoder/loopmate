// [56.7] Small text helpers shared by the song card, the song page and the publish panel.
import { PITCH_CLASS_NAMES } from '../../theory/chords';

/** "C major", "F# minor". */
export function keyLabel(key: number, scale: 'major' | 'natural_minor'): string {
  const name = PITCH_CLASS_NAMES[key] ?? '?';
  return `${name} ${scale === 'major' ? 'major' : 'minor'}`;
}

/** "120 BPM · C major · 4 bars" */
export function songFacts(song: { bpm: number; key: number; scale: 'major' | 'natural_minor'; loopBars: number }): string {
  return `${song.bpm} BPM · ${keyLabel(song.key, song.scale)} · ${song.loopBars} ${song.loopBars === 1 ? 'bar' : 'bars'}`;
}

/** A date and time in the user's own format, for "Published ..." lines. */
export function formatWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Shown when a guest presses Like or opens the publish panel (Req 26.7). */
export const GUEST_LIKE = 'Liking needs a real account. Use Keep my work in the banner above to create one.';
export const GUEST_PUBLISH = 'Publishing needs a real account. Use Keep my work in the banner above to create one.';
