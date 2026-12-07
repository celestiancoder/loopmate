// "What is this?" help for the Suggestion_Card (Req 8.29, P1). Static data, no network, no LLM.
// Terms are matched as whole words, ignoring case, so "Bass" matches but "bassoon" does not.
import raw from './glossary.json';

export interface GlossaryEntry {
  term: string;
  aliases: string[];
  explanation: string;
}

/** Each explanation must stay at most this many words (Req 8.29). A test checks it. */
export const MAX_EXPLANATION_WORDS = 25;

export const GLOSSARY: readonly GlossaryEntry[] = raw;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One regex per entry, built once. A word boundary here means "not next to a letter or digit",
// and an optional plural "s" is allowed ("chords", "hi-hats").
const MATCHERS: readonly { entry: GlossaryEntry; regex: RegExp }[] = GLOSSARY.map((entry) => {
  const names = [entry.term, ...entry.aliases].map(escapeRegExp).join('|');
  return { entry, regex: new RegExp(`(?<![\\p{L}\\p{N}])(?:${names})s?(?![\\p{L}\\p{N}])`, 'iu') };
});

/** The glossary entries whose term or alias appears in `text`, in glossary order, each at most once. */
export function findTerms(text: string): GlossaryEntry[] {
  return MATCHERS.filter(({ regex }) => regex.test(text)).map(({ entry }) => entry);
}
