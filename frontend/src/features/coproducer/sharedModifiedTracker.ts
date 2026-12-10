// The app-wide modified tracker, wired to the real Project_Store and the decisions API.
// Created on first use and kept for the whole session, so leaving the studio does not lose it.
import { ApiRequestError, NotFoundError, modifyDecision } from '../../api/decisionsClient';
import { getState, subscribe } from '../../store/projectStore';
import { createModifiedTracker, type ModifiedTracker, type SendOutcome } from './modifiedTracker';

let shared: ModifiedTracker | null = null;

async function send(projectId: string, decisionId: string, summary: Parameters<typeof modifyDecision>[2]): Promise<SendOutcome> {
  try {
    await modifyDecision(projectId, decisionId, summary);
    return 'sent';
  } catch (e) {
    if (e instanceof NotFoundError) return 'gone'; // memory cleared or project deleted
    if (e instanceof ApiRequestError && e.status === 409) return 'gone'; // not an accepted decision
    return 'retry';
  }
}

export function getModifiedTracker(): ModifiedTracker {
  shared ??= createModifiedTracker({ store: { getState, subscribe }, send });
  return shared;
}
