import { randomUUID } from 'node:crypto'
import type { LegacySuperagentExecutionSnapshot } from '../shared/ports.ts'
import type { Run, RunEvidenceRef, RunStatus } from './model.ts'

export interface SuperagentRunProjection {
  targetStatus?: RunStatus
  assignmentId?: string
  sessionId?: string
  startedAt?: string
  endedAt?: string
  errorSummary?: string
  evidence: {
    evidenceId: string
    kind: 'log' | 'report' | 'eval' | 'review'
    sourceSystem: 'superagent'
    sourceId: string
    locator: string
    title: string
    createdAt: string
    metadata: RunEvidenceRef['metadata']
  }[]
}

function failureStatus(session: LegacySuperagentExecutionSnapshot['sessions'][number] | undefined): RunStatus | undefined {
  return session?.status === 'FAILED' ? 'failed'
    : session?.status === 'TIMED_OUT' ? 'timed_out'
      : session?.status === 'INTERRUPTED' ? 'interrupted'
        : session?.status === 'CANCELLED' ? 'canceled' : undefined
}
/** Translate the SuperAgent ledger into Run facts without copying source content or mutating Ticket records. */
export function projectSuperagentRun(run: Run, snapshot: LegacySuperagentExecutionSnapshot): SuperagentRunProjection {
  if (!run.ticketId || snapshot.ticket.ticketId !== run.ticketId) return { evidence: [] }

  const boundSession = run.sessionId ? snapshot.sessions.find(item => item.sessionId === run.sessionId) : undefined
  const boundAssignmentId = run.assignmentId ?? boundSession?.assignmentId
  // 已绑定的一次执行不能因为快照缺项而偷换成同一 Ticket 的新一轮执行。
  if (run.sessionId && !boundAssignmentId) return { evidence: [] }
  const assignment = boundAssignmentId
    ? snapshot.assignments.find(item => item.assignmentId === boundAssignmentId)
    : (snapshot.ticket.activeAssignmentId
        ? snapshot.assignments.find(item => item.assignmentId === snapshot.ticket.activeAssignmentId)
        : undefined) ?? (['COMPLETED', 'FAILED', 'CANCELLED'].includes(snapshot.ticket.status) ? snapshot.assignments.at(-1) : undefined)
  if (boundAssignmentId && !assignment) return { evidence: [] }

  // A retry can reuse an Assignment. Never rebind an existing Run to its newer Session.
  if (run.sessionId && (!boundSession || boundSession.assignmentId !== assignment?.assignmentId)) return { evidence: [] }
  if (boundSession && assignment?.currentSessionId && assignment.currentSessionId !== run.sessionId) {
    // A refresh may have missed the original failure before another Session was launched.
    // Only settle a still-active Run from that exact old Session, never the new Assignment state.
    const targetStatus = failureStatus(boundSession)
    if (!targetStatus || !['queued', 'starting', 'running'].includes(run.status)) return { evidence: [] }
    return {
      targetStatus,
      ...(!run.startedAt && boundSession.startedAt ? { startedAt: boundSession.startedAt } : {}),
      ...(!run.endedAt && boundSession.endedAt ? { endedAt: boundSession.endedAt } : {}),
      ...(boundSession.error ? { errorSummary: boundSession.error } : {}),
      evidence: [],
    }
  }

  const claimedSessionId = assignment?.currentSessionId
    ?? (assignment && boundSession?.assignmentId === assignment.assignmentId ? boundSession?.sessionId : undefined)
  const sessionEntry = claimedSessionId ? snapshot.sessions.find(item => item.sessionId === claimedSessionId) : undefined
  const session = sessionEntry?.assignmentId === assignment?.assignmentId ? sessionEntry : undefined
  const sessionId = sessionEntry && !session ? undefined : claimedSessionId
  let targetStatus: RunStatus | undefined
  if (assignment?.status === 'ENDED') {
    const endReason = assignment.endReason ?? ''
    targetStatus = endReason === 'COMPLETED' ? 'succeeded'
      : endReason === 'FAILED' ? 'failed'
        : endReason === 'INTERRUPTED' ? 'interrupted'
          : endReason === 'CANCELLED' ? 'canceled'
            : endReason === 'TIMEOUT' ? 'timed_out'
              : undefined
  }
  const sessionFailure = failureStatus(session)
  if (!targetStatus && sessionFailure) {
    targetStatus = sessionFailure
  } else if (!targetStatus && (assignment?.status === 'RUNNING' || session?.status === 'RUNNING')) {
    targetStatus = 'running'
  } else if (!targetStatus && (assignment?.status === 'DISPATCHING' || session?.status === 'STARTING')) {
    targetStatus = 'starting'
  } else if (!targetStatus && !assignment && ['FAILED', 'CANCELLED', 'BLOCKED'].includes(snapshot.ticket.status)) {
    targetStatus = snapshot.ticket.status === 'CANCELLED' ? 'canceled'
      : snapshot.ticket.status === 'FAILED' ? 'failed' : 'rejected'
  }

  const existingEvidence = new Set(run.evidenceRefs.map(item => item.kind + ':' + item.sourceId))
  const evidence: SuperagentRunProjection['evidence'] = []
  const trace = assignment?.scenarioExecution
  const sessionTrace = session?.scenarioExecution
  if (assignment?.startedAt && session && trace && sessionTrace
    && trace.planFingerprint === sessionTrace.planFingerprint && trace.stepId === sessionTrace.stepId
    && trace.agentId === sessionTrace.agentId && trace.preset === sessionTrace.preset
    && JSON.stringify(trace.scenarioIds) === JSON.stringify(sessionTrace.scenarioIds)
    && !existingEvidence.has('log:' + session.sessionId)) {
    evidence.push({
      evidenceId: randomUUID(), kind: 'log', sourceSystem: 'superagent', sourceId: session.sessionId,
      locator: `superagent://tickets/${run.ticketId}/sessions/${session.sessionId}`,
      title: '场景任务派发记录', createdAt: assignment.startedAt,
      metadata: { ticketId: run.ticketId, assignmentId: assignment.assignmentId, sessionId: session.sessionId, ...trace },
    })
  }
  for (const report of snapshot.reports) {
    if (!assignment || !session || report.assignmentId !== assignment.assignmentId || report.sessionId !== session.sessionId) continue
    const key = 'report:' + report.reportId
    if (existingEvidence.has(key)) continue
    evidence.push({
      evidenceId: randomUUID(), kind: 'report', sourceSystem: 'superagent',
      sourceId: report.reportId, locator: 'superagent://tickets/' + run.ticketId + '/reports/' + report.reportId,
      title: 'SuperAgent Report (' + report.state + ')', createdAt: report.createdAt,
      metadata: { ...(run.ticketId ? { ticketId: run.ticketId } : {}), assignmentId: report.assignmentId, sessionId: report.sessionId, state: report.state },
    })
  }
  // Legacy Eval carries only an Assignment ID, so it cannot distinguish retries.
  const singleSession = session && !snapshot.sessions.some(item =>
    item.assignmentId === session.assignmentId && item.sessionId !== session.sessionId)
  if (singleSession && snapshot.eval && assignment && snapshot.eval.assignmentId === assignment.assignmentId && !existingEvidence.has('eval:' + snapshot.eval.evalId)) {
    evidence.push({
      evidenceId: randomUUID(), kind: 'eval', sourceSystem: 'superagent',
      sourceId: snapshot.eval.evalId, locator: 'superagent://tickets/' + run.ticketId + '/evals/' + snapshot.eval.evalId,
      title: 'SuperAgent Eval', createdAt: snapshot.eval.createdAt,
      metadata: { ...(run.ticketId ? { ticketId: run.ticketId } : {}), assignmentId: snapshot.eval.assignmentId },
    })
  }
  for (const review of snapshot.reviews) {
    if (!assignment || !session || review.assignmentId !== assignment.assignmentId || review.sessionId !== session.sessionId) continue
    if (existingEvidence.has('review:' + review.reviewId)) continue
    evidence.push({
      evidenceId: randomUUID(), kind: 'review', sourceSystem: 'superagent',
      sourceId: review.reviewId, locator: 'superagent://tickets/' + run.ticketId + '/reviews/' + review.reviewId,
      title: 'SuperAgent Review (' + review.result + ')', createdAt: review.createdAt,
      metadata: { ...(run.ticketId ? { ticketId: run.ticketId } : {}), assignmentId: review.assignmentId, sessionId: review.sessionId, result: review.result },
    })
  }

  const currentTerminal = ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(run.status)
  if (currentTerminal) targetStatus = undefined
  return {
    ...(targetStatus ? { targetStatus } : {}),
    ...(assignment?.assignmentId ? { assignmentId: assignment.assignmentId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(!run.startedAt && (session?.startedAt || assignment?.startedAt) ? { startedAt: session?.startedAt ?? assignment?.startedAt } : {}),
    ...(!run.endedAt && (session?.endedAt || assignment?.endedAt) ? { endedAt: session?.endedAt ?? assignment?.endedAt } : {}),
    ...(session?.error ? { errorSummary: session.error } : {}),
    evidence,
  }
}
