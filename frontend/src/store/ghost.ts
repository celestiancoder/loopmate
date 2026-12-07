// Ghost_Preview (Req 8.26 to 8.28, P1). The ghost is DERIVED from the selected Suggestion and the Project.
// It is never written to the Project_Store: no action, no undo entry, no version change.
// The piano roll and the drum grid only read it.
import type { CandidatePattern, ProjectDocument, Suggestion } from '../domain/types';
import { useProjectStore } from './projectStore';
import { resolveTargetTrack } from './selectors';
import { useSuggestionsStore } from './suggestionsStore';

export interface Ghost {
  /** The Track the Suggestion would be added to. */
  trackId: string;
  pattern: CandidatePattern;
}

interface SuggestionsView {
  suggestions: readonly Suggestion[];
  selectedId: string | null;
}

/** The ghost for the selected Suggestion, or null when nothing is selected or there is no target Track. */
export function selectGhost(suggestions: SuggestionsView, project: { doc: ProjectDocument }): Ghost | null {
  const selected = suggestions.suggestions.find((s) => s.id === suggestions.selectedId);
  if (!selected) return null;
  const target = resolveTargetTrack(project.doc, selected.layer);
  return target ? { trackId: target.id, pattern: selected.pattern } : null;
}

/**
 * React hook: the ghost pattern that belongs on `trackId`, or null. It returns the Suggestion's own
 * `pattern` object (a stable reference), so a component re-renders only when the ghost really changes.
 */
export function useGhostPattern(trackId: string | null): CandidatePattern | null {
  const selected = useSuggestionsStore((s) => s.suggestions.find((x) => x.id === s.selectedId) ?? null);
  const targetId = useProjectStore((s) => (selected ? (resolveTargetTrack(s.doc, selected.layer)?.id ?? null) : null));
  return selected && targetId !== null && targetId === trackId ? selected.pattern : null;
}
