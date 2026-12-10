// Decisions client (Req 11.1, 11.8, 17.8, 17.9). Saves what the user did with a suggestion, lists the
// project's decisions, and clears decision memory. The server computes features from the pattern.
import type { DecisionRecord, EditSummary, NewDecision } from '../domain/types';
import { getApiClient, type ApiClient } from './client';
import type { components } from './generated/schema';
import { call, need } from './httpCall';

export { AuthExpiredError } from './client';
export { ApiRequestError, NetworkError, NotFoundError } from './httpCall';

type WireDecision = components['schemas']['DecisionRecordOut'];
type WireCreate = components['schemas']['DecisionCreate'];

function mapDecision(w: WireDecision): DecisionRecord {
  return {
    id: w.id,
    projectId: w.projectId,
    suggestionId: w.suggestionId,
    layer: w.layer,
    outcome: w.outcome,
    provider: w.provider,
    features: w.features,
    editSummary: w.editSummary ?? null,
    createdAt: w.createdAt,
  };
}

/** Builds a decision with a fresh id and the current time. */
export function newDecision(fields: Omit<NewDecision, 'id' | 'createdAt'>): NewDecision {
  return { ...fields, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
}

const pick = (client?: ApiClient): ApiClient => (client ? client : getApiClient());

/**
 * Saves one decision. A 409 means this decision id is already stored (for example a retry after a
 * lost response), so it counts as saved and resolves with `{ alreadySaved: true }`.
 */
export async function createDecision(
  projectId: string,
  decision: NewDecision,
  client?: ApiClient,
): Promise<{ alreadySaved: boolean; record: DecisionRecord | null }> {
  const api = pick(client);
  let already = false;
  const body: WireCreate = {
    id: decision.id,
    suggestionId: decision.suggestionId,
    layer: decision.layer,
    outcome: decision.outcome,
    provider: decision.provider,
    pattern: decision.pattern as WireCreate['pattern'],
    citedDecisionIds: decision.citedDecisionIds,
    requestId: decision.requestId ?? null,
    createdAt: decision.createdAt,
  };
  const data = await call(
    () => api.POST('/api/v1/projects/{project_id}/decisions', { params: { path: { project_id: projectId } }, body }),
    (f) => {
      if (f.status === 409) already = true;
      return undefined;
    },
  ).catch((e: unknown) => {
    if (already) return undefined;
    throw e;
  });
  return { alreadySaved: already, record: data ? mapDecision(data) : null };
}

export async function listDecisions(projectId: string, limit?: number, client?: ApiClient): Promise<DecisionRecord[]> {
  const api = pick(client);
  const data = need(
    await call(() =>
      api.GET('/api/v1/projects/{project_id}/decisions', {
        params: { path: { project_id: projectId }, query: limit === undefined ? {} : { limit } },
      }),
    ),
  );
  return data.map(mapDecision);
}

/**
 * Marks an accepted decision as modified, with what the user changed (Req 11.2, P1).
 * A missing decision (for example after the memory was cleared) rejects with NotFoundError, and a decision
 * that was not accepted rejects with ApiRequestError 409.
 */
export async function modifyDecision(
  projectId: string,
  decisionId: string,
  editSummary: EditSummary,
  client?: ApiClient,
): Promise<DecisionRecord> {
  const api = pick(client);
  const data = need(
    await call(() =>
      api.PATCH('/api/v1/projects/{project_id}/decisions/{decision_id}', {
        params: { path: { project_id: projectId, decision_id: decisionId } },
        body: { editSummary },
      }),
    ),
  );
  return mapDecision(data);
}

/** Deletes every decision of the project (Clear decision memory). */
export async function clearDecisions(projectId: string, client?: ApiClient): Promise<void> {
  const api = pick(client);
  await call(() => api.DELETE('/api/v1/projects/{project_id}/decisions', { params: { path: { project_id: projectId } } }));
}
