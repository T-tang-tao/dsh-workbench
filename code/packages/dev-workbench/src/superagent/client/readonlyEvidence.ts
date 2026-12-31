import type { ReportView } from '../shared/api.js'
import { controlBoardScope, resolveImmersiveConversationTarget } from './controlBoardScope.js'
import type { SuperagentSnapshot } from './store.js'

export type WorkerEvidenceSource = {
  activeTicketId: string
  subscribe: (listener: () => void) => () => void
  snapshot: () => SuperagentSnapshot
}

export type WorkerEvidence = {
  ticketId: string
  ticketTitle: string
  sessionId: string
  assignmentId?: string
  role?: string
  agent?: string
  attempt?: number
  status?: string
  availability: 'verified' | 'unverified'
  expectedOutput?: string
  reports: Pick<ReportView, 'reportId' | 'summary' | 'state' | 'evidence' | 'unresolved' | 'residualRisks' | 'residualRiskDeclared' | 'createdAt' | 'receiptState'>[]
}

/** An evidence projection, not a native transcript or a grant to use the session. */
export function resolveWorkerEvidence(input: {
  controllerSessionId: string
  targetSessionId: string
  activeTicketId: string
  snapshot: SuperagentSnapshot
}): WorkerEvidence | undefined {
  const { controllerSessionId, targetSessionId, activeTicketId, snapshot } = input
  if (targetSessionId === controllerSessionId || snapshot.selectedTicketId !== activeTicketId ||
      resolveImmersiveConversationTarget(input) !== targetSessionId) return undefined
  const task = (snapshot.workflow ?? snapshot.board)?.tasks?.find(item => item.ticket.ticketId === activeTicketId)
  if (!task) return undefined
  const node = task.nodes.find(item => item.kind !== 'orchestrator' &&
    (item.sessionId === targetSessionId || item.attempts?.some(attempt => attempt.sessionId === targetSessionId)))
  if (!node) return undefined
  const attempts = (node.attempts ?? []).filter(item => item.sessionId === targetSessionId)
  if (attempts.length > 1) return undefined
  const attempt = attempts[0]
  const base: WorkerEvidence = {
    ticketId: task.ticket.ticketId, ticketTitle: task.ticket.title, sessionId: targetSessionId,
    assignmentId: attempt?.assignmentId, role: attempt?.roleLabel,
    agent: attempt?.agentName ?? attempt?.agentId, status: attempt?.status, attempt: attempt?.attempt,
    availability: 'unverified', reports: [],
  }
  const detail = snapshot.detail
  if (!detail || detail.ticket.ticketId !== task.ticket.ticketId || detail.ticket.projectId !== snapshot.projectId ||
      detail.ticket.projectRoot !== task.ticket.projectRoot || detail.ticket.revision !== task.ticket.revision) return base
  const sessions = detail.sessions.filter(item => item.sessionId === targetSessionId && item.ticketId === base.ticketId)
  if (sessions.length !== 1 || (attempt && sessions[0].assignmentId !== attempt.assignmentId)) return base
  const session = sessions[0]
  const assignments = detail.assignments.filter(item => item.assignmentId === session.assignmentId &&
    item.ticketId === base.ticketId && item.sessionIds.includes(targetSessionId) && item.agentId === session.agentId)
  if (assignments.length !== 1) return base
  const assignment = assignments[0]
  return { ...base, assignmentId: assignment.assignmentId, status: session.status,
    expectedOutput: assignment.expectedOutput, availability: 'verified',
    reports: detail.reports.filter(item => item.ticketId === base.ticketId && item.assignmentId === assignment.assignmentId &&
      item.sessionId === targetSessionId).map(item => ({ reportId: item.reportId, summary: item.summary,
        state: item.state, evidence: item.evidence, unresolved: item.unresolved,
        ...(item.residualRisks !== undefined ? { residualRisks: item.residualRisks } : {}),
        ...(item.residualRiskDeclared !== undefined ? { residualRiskDeclared: item.residualRiskDeclared } : {}),
        createdAt: item.createdAt, receiptState: item.receiptState })),
  }
}

export type WorkSessionDirectorySource = {
  subscribe: (listener: () => void) => () => void
  snapshot: () => SuperagentSnapshot
  open: (ticketId: string, sessionId: string) => void
}

export type DirectoryFilter = 'all' | 'failed' | 'waiting' | 'artifact' | 'history'
export type DirectoryEntry = {
  ticketId: string; ticketTitle: string; nodeTitle: string; sessionId: string;
  role?: string; agent?: string; stage?: string; attempt?: number; status?: string;
  startedAt?: string; endedAt?: string; hasArtifact: boolean
}

/** No inferred session identities or synthetic counts; duplicate ownership is not a directory entry. */
export function workSessionDirectory(controllerSessionId: string, snapshot: SuperagentSnapshot, query = '', filter: DirectoryFilter = 'all'): DirectoryEntry[] {
  const scope = controlBoardScope(controllerSessionId)
  const source = snapshot.workflow ?? snapshot.board
  if (scope?.kind !== 'work' || !source || source.project.id !== snapshot.projectId) return []
  const needle = query.trim().toLowerCase()
  const entries: DirectoryEntry[] = []
  for (const task of source.tasks ?? []) {
    if (task.ticket.projectId !== snapshot.projectId || !task.ticket.links.some(link => link.kind === 'work' && link.id === scope.workId)) continue
    for (const node of task.nodes) {
      if (node.kind === 'orchestrator') continue
      const attempts = node.attempts ?? []
      const ids = new Set([...attempts.map(attempt => attempt.sessionId), node.sessionId].filter((id): id is string => Boolean(id)))
      for (const sessionId of ids) {
        if (resolveImmersiveConversationTarget({ controllerSessionId, targetSessionId: sessionId, snapshot, activeTicketId: task.ticket.ticketId }) !== sessionId) continue
        const matches = attempts.filter(attempt => attempt.sessionId === sessionId)
        if (matches.length > 1) continue
        const attempt = matches[0]
        const detail = snapshot.detail
        const sameDetail = detail?.ticket.ticketId === task.ticket.ticketId && detail.ticket.projectId === snapshot.projectId &&
          detail.ticket.projectRoot === task.ticket.projectRoot && detail.ticket.revision === task.ticket.revision
        const hasArtifact = Boolean(sameDetail && detail?.deliverables?.some(item => item.ticketId === task.ticket.ticketId &&
          item.sourceSessionId === sessionId && detail.reports.some(report => report.ticketId === task.ticket.ticketId &&
            report.sessionId === sessionId && report.assignmentId === item.assignmentId && report.reportId === item.sourceReportId &&
            (!attempt || report.assignmentId === attempt.assignmentId) && report.receiptState === 'applied')))
        const entry: DirectoryEntry = { ticketId: task.ticket.ticketId, ticketTitle: task.ticket.title, nodeTitle: node.title,
          sessionId, role: attempt?.roleLabel ?? node.roleLabel, agent: attempt?.agentName ?? attempt?.agentId ?? node.agentName,
          stage: node.stage, attempt: attempt?.attempt, status: attempt?.status ?? node.status, startedAt: attempt?.startedAt, endedAt: attempt?.endedAt,
          hasArtifact }
        if (filter === 'failed' && !['FAILED','BLOCKED','TIMED_OUT','INTERRUPTED'].includes(entry.status ?? '')) continue
        if (filter === 'waiting' && task.ticket.waitingOn !== 'human' && !['REVIEW','BLOCKED','PAUSED'].includes(entry.status ?? '')) continue
        if (filter === 'artifact' && !entry.hasArtifact) continue
        if (filter === 'history' && !entry.endedAt && !['FAILED','COMPLETED','ENDED','CANCELLED','PASSED','INTERRUPTED'].includes(entry.status ?? '')) continue
        if (needle && ![entry.ticketId,entry.ticketTitle,entry.nodeTitle,entry.role,entry.agent,entry.stage,entry.sessionId].some(value=>value?.toLowerCase().includes(needle))) continue
        entries.push(entry)
      }
    }
  }
  return entries.sort((a,b)=>(b.startedAt ?? '').localeCompare(a.startedAt ?? '') || a.sessionId.localeCompare(b.sessionId))
}
