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
  if (assignment.status !== 'ENDED' || assignment.endReason !== 'COMPLETED') return undefined
  const sessionId = assignment.currentSessionId ?? assignment.sessionIds.at(-1)
  const session = sessionId
    ? sessionsById.get(sessionId)
    : sessions.filter(item => item.assignmentId === assignment.assignmentId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  if (session?.assignmentId !== assignment.assignmentId || session.status !== 'SUCCEEDED') return undefined
  return normalizeModelId(session.modelId)
}

function latestExecution(candidates: readonly AssignmentRecord[]): AssignmentRecord | undefined {
  return [...candidates]
    .filter(item => item.role !== 'review')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.attempt - a.attempt)[0]
}

/**
 * Resolves the execution session's Host-recorded model ID to compare against a
 * Reviewer's model ID. Always inspects non-review assignments in the current
 * stage first; for `integration` review in `delivery`, falls back to the latest
 * prior execution stage only when `delivery` has no execution assignment.
 */
export function resolveExecutionModelId(
  ticket: Pick<TicketRecord, 'stage'>,
  assignments: readonly AssignmentRecord[],
  sessions: readonly SessionRecord[],
  target: ReviewTargetKind,
): string | undefined {
  const sessionsById = new Map(sessions.map(item => [item.sessionId, item]))
  const direct = latestExecution(assignments.filter(item => item.stage === ticket.stage))
  // Unknown on the latest executor remains unknown, never a prior attempt's model.
  if (direct) return sessionModelForAssignment(direct, sessionsById, sessions)
  if (target === 'integration') {
    const prior = latestExecution(assignments.filter(item => item.stage !== ticket.stage))
    if (prior) return sessionModelForAssignment(prior, sessionsById, sessions)
  }
  return undefined
}
