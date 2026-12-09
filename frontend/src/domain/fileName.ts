// File-name helpers shared by the MIDI export and the project file export. Pure, no imports.

/** `text` with every control character (code below 32, or 127) replaced by `replacement`. */
export const replaceControls = (text: string, replacement: string): string =>
  Array.from(text, (c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? replacement : c)).join('');

/**
 * A safe file name stem: no path or reserved characters, no leading dots, at most 80 characters.
 * Falls back to `fallback` when nothing is left.
 */
export function safeFileStem(name: string, fallback = 'loopmate-song'): string {
  const clean = replaceControls(name, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return clean || fallback;
}
