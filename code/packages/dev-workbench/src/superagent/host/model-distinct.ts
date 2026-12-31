import type { ReviewTargetKind } from '../shared/api.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from './schema.ts'

export interface RawModelSelection {
  provider?: string
  model?: string
  reasoningEffort?: string
}

/**
 * Canonical model identifier: `<provider>/<model>` (lowercase, trimmed), ignoring
 * `reasoningEffort` so the same underlying model at different reasoning levels
 * is still recognized as the same model.
 */
export function normalizeModelId(raw?: string | RawModelSelection | null): string | undefined {
  if (raw === null || raw === undefined) return undefined
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase()
    return trimmed.length > 0 ? trimmed : undefined
  }
  if (typeof raw === 'object') {
    const model = typeof raw.model === 'string' ? raw.model.trim().toLowerCase() : ''
    if (!model) return undefined
    const provider = typeof raw.provider === 'string' ? raw.provider.trim().toLowerCase() : ''
    return provider ? `${provider}/${model}` : model
  }
  return undefined
}

export interface ModelDistinctness {
  status: 'distinct' | 'same' | 'unknown'
  executor?: string
  reviewer?: string
}

export function modelsAreDistinct(executorModelId?: string, reviewerModelId?: string): ModelDistinctness {
  const executor = normalizeModelId(executorModelId)
  const reviewer = normalizeModelId(reviewerModelId)
  if (!executor || !reviewer) {
    return { status: 'unknown', executor, reviewer }
  }
  return {
    status: executor === reviewer ? 'same' : 'distinct',
    executor,
    reviewer,
  }
}

function sessionModelForAssignment(
  assignment: AssignmentRecord,
  sessionsById: ReadonlyMap<string, SessionRecord>,
  sessions: readonly SessionRecord[],
): string | undefined {
  if (assignment.currentSessionId) {
    const current = normalizeModelId(sessionsById.get(assignment.currentSessionId)?.modelId)
    if (current) return current
  }
  for (let i = assignment.sessionIds.length - 1; i >= 0; i -= 1) {
    const candidate = normalizeModelId(sessionsById.get(assignment.sessionIds[i])?.modelId)
    if (candidate) return candidate
  }
  const matching = sessions
    .filter(item => item.assignmentId === assignment.assignmentId && normalizeModelId(item.modelId))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return normalizeModelId(matching[0]?.modelId)
}

function latestNonReviewModel(
  candidates: readonly AssignmentRecord[],
  sessionsById: ReadonlyMap<string, SessionRecord>,
  sessions: readonly SessionRecord[],
): string | undefined {
  const sorted = [...candidates]
    .filter(item => item.role !== 'review')
    .sort((a, b) => b.attempt - a.attempt || b.createdAt.localeCompare(a.createdAt))
  for (const assignment of sorted) {
    const model = sessionModelForAssignment(assignment, sessionsById, sessions)
    if (model) return model
  }
  return undefined
}

/**
 * Resolves the execution session's Host-recorded model ID to compare against a
 * Reviewer's model ID. Always inspects non-review assignments in the current
 * stage first; for `integration` review in `delivery`, falls back to the latest
 * prior execution stage when `delivery` itself had no recorded execution model.
 */
export function resolveExecutionModelId(
  ticket: Pick<TicketRecord, 'stage'>,
  assignments: readonly AssignmentRecord[],
  sessions: readonly SessionRecord[],
  target: ReviewTargetKind,
): string | undefined {
  const sessionsById = new Map(sessions.map(item => [item.sessionId, item]))
  const sameStage = assignments.filter(item => item.stage === ticket.stage)
  const direct = latestNonReviewModel(sameStage, sessionsById, sessions)
  if (direct) return direct
  if (target === 'integration') {
    return latestNonReviewModel(assignments, sessionsById, sessions)
  }
  return undefined
}
