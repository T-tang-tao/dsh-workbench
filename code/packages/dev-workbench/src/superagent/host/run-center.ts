import type {
  AssignmentEnd, AssignmentStatus, EventView, ProjectOption, ReportState, RunCenterActions, RunCenterRunView,
  RunCenterSummary, RunCenterView, RunCenterWorkflowMetrics, RunDiagnosticSeverity, RunResourceView, SessionStatus, TicketStatus, WaitingOn,
} from '../shared/api.ts'
import type {
  AssignmentRecord, EvalRecord, EventRecord, IsolationRecord, ReportRecord, ReviewRecord, SessionRecord, TicketRecord,
} from './schema.ts'

import { resolveWorkflowRoute } from './workflow-route.ts'
import { assessWorkflow } from './workflow-metrics.ts'
import { redactEvidenceText } from '../../shared/evidence-redaction.ts'
import { stepAttemptCount } from './plan.ts'
import { matchesRunFilter } from '../shared/run-center-filters.ts'

const TERMINAL_TICKET_STATUSES = new Set<TicketStatus>(['COMPLETED', 'FAILED', 'CANCELLED'])
const ACTIVE_ASSIGNMENT_STATUSES = new Set<AssignmentStatus>(['DISPATCHING', 'RUNNING'])
const ACTIVE_SESSION_STATUSES = new Set<SessionStatus>(['STARTING', 'RUNNING'])
const TERMINAL_ASSIGNMENT_ENDS = new Set<AssignmentEnd>(['COMPLETED', 'FAILED', 'INTERRUPTED', 'CANCELLED', 'TIMEOUT'])

export interface RunCenterSource {
  tickets: readonly TicketRecord[]
  assignments: readonly AssignmentRecord[]
  sessions: readonly SessionRecord[]
  isolations: readonly IsolationRecord[]
  reports: readonly ReportRecord[]
  evals?: readonly EvalRecord[]
  reviews?: readonly ReviewRecord[]
  events: readonly EventRecord[]
  now?: string
}

/** Best-effort presentation redaction; the ledger must never be treated as a secret store. */
export const redactRunCenterText = redactEvidenceText

function at(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function duration(startedAt: string | undefined, endedAt: string | undefined, activeUntil?: string): number | undefined {
  const start = at(startedAt)
  if (start === undefined) return undefined
  const end = at(endedAt ?? activeUntil)
  if (end === undefined || end < start) return undefined
  return end - start
}

function eventView(event: EventRecord): EventView {
  return { eventId: event.eventId, ticketId: event.ticketId, at: event.at, type: event.type, message: redactRunCenterText(event.message) }
}

function resourceView(item: IsolationRecord | undefined): RunResourceView | undefined {
  if (!item) return undefined
  return {
    isolationId: item.isolationId,
    intent: item.intent,
    mode: item.mode,
    status: item.status,
    executionRoot: item.executionRoot,
    dataRoot: item.dataRoot,
    reportRoot: item.reportRoot,
    ...(item.port === undefined ? {} : { port: item.port }),
    createdAt: item.createdAt,
    ...(item.releasedAt ? { releasedAt: item.releasedAt } : {}),
    ...(item.releaseReason ? { releaseReason: redactRunCenterText(item.releaseReason) } : {}),
    ...(item.retainedOutputs ? { retainedOutputs: item.retainedOutputs } : {}),
  }
}

function waitingOn(ticket: TicketRecord, assignment: AssignmentRecord | undefined): WaitingOn {
  if (ticket.queuedRetry && ticket.queuedAt) return 'queue'
  if (ticket.status === 'REVIEW') return 'review'
  if (ticket.status === 'BLOCKED' || ticket.status === 'PAUSED') return 'human'
  if (ticket.status === 'READY' && ticket.queuedAt) return 'queue'
  if (assignment && ACTIVE_ASSIGNMENT_STATUSES.has(assignment.status)) return 'worker'
  if (ticket.status === 'CREATED' || ticket.status === 'PLANNING') return 'start'
  return 'none'
}

function actions(ticket: TicketRecord, assignment: AssignmentRecord | undefined, session: SessionRecord | undefined, attempts: number): RunCenterActions {
  if (ticket.queuedRetry && ticket.queuedAt) return { canCancel: true, canResume: false, canRetry: false }
  const activeTicket = ticket.status === 'READY' || ticket.status === 'ASSIGNED' || ticket.status === 'IN_PROGRESS'
  const active = activeTicket
    && (Boolean(ticket.queuedAt) || Boolean(assignment && (ACTIVE_ASSIGNMENT_STATUSES.has(assignment.status) || assignment.status === 'PENDING')) || Boolean(session && ACTIVE_SESSION_STATUSES.has(session.status)))
  const handoffPending = ticket.versionHandoff?.state === 'pending'
  const canResume = !handoffPending && !ticket.quarantine && ticket.status === 'PAUSED'
  const canRetry = !handoffPending && !ticket.quarantine && ['BLOCKED', 'REVIEW'].includes(ticket.status) && attempts < ticket.maxAttempts
  return { canCancel: active, canResume, canRetry }
}

function diagnostic(code: string, severity: RunDiagnosticSeverity, message: string) {
  return { code, severity, message: redactRunCenterText(message) }
}

function diagnostics(ticket: TicketRecord, assignment: AssignmentRecord | undefined, session: SessionRecord | undefined, report: ReportRecord | undefined, resource: IsolationRecord | undefined, current: boolean, attempts: number) {
  const result: RunCenterRunView['diagnostics'] = []
  // 停止状态是执行实体的事实，与 Ticket 的逻辑终态无关。
  const summary = ticket.quarantine && (
    ticket.quarantine.assignmentId === assignment?.assignmentId ||
    ticket.quarantine.sessionId === session?.sessionId
  ) ? ticket.quarantine : undefined
  const stops = [session?.stop, assignment?.stop, resource?.stop]
  const quarantined = stops.find(stop => stop?.state === 'quarantined')
  const stopPending = stops.some(stop => stop?.state === 'stop-pending') || summary?.state === 'stop-pending'
  const stopUnconfirmed = Boolean(quarantined || stopPending || summary?.state === 'quarantined')
  if (!current) {
    if (assignment?.status !== 'ENDED' || (session && ACTIVE_SESSION_STATUSES.has(session.status))) result.push(diagnostic('UNCORRELATED_ASSIGNMENT', 'warning', '非当前分派的结束状态待确认'))
    else if (assignment.endReason === 'FAILED' || assignment.endReason === 'TIMEOUT') result.push(diagnostic('FAILED', 'error', '历史分派失败结束'))
    else if (!stopUnconfirmed) result.push(diagnostic('TERMINAL', 'info', '历史分派已结束'))
  } else if (ticket.queuedAt && (ticket.status === 'READY' || ticket.queuedRetry)) result.push(diagnostic('QUEUED', 'info', ticket.queuedRetry ? '原 Assignment 重试正在排队' : '任务正在等待 Worker 槽位或项目写入租约释放'))
  else if (session && ACTIVE_SESSION_STATUSES.has(session.status)) result.push(diagnostic('RUNNING', 'info', '执行会话正在运行'))
  else if (assignment && assignment.status === 'DISPATCHING') result.push(diagnostic('DISPATCHING', 'info', 'Assignment 正在启动'))
  else if (ticket.status === 'PAUSED') result.push(diagnostic('PAUSED', 'warning', '任务已暂停，等待人工恢复'))
  else if (ticket.status === 'BLOCKED') result.push(diagnostic('BLOCKED', 'warning', ticket.blockedReason ?? '任务被阻塞，等待处理'))
  else if (ticket.status === 'FAILED' || assignment?.endReason === 'FAILED' || session?.status === 'FAILED') result.push(diagnostic('FAILED', 'error', '执行失败，需要检查错误并决定是否重试'))
  else if (TERMINAL_TICKET_STATUSES.has(ticket.status) || (assignment?.endReason && TERMINAL_ASSIGNMENT_ENDS.has(assignment.endReason))) result.push(diagnostic('TERMINAL', 'info', `执行已结束：${ticket.status}`))

  if (current && ['BLOCKED', 'REVIEW'].includes(ticket.status) && attempts >= ticket.maxAttempts) result.push(diagnostic('ATTEMPT_LIMIT', 'warning', `当前步骤已达最大执行次数 ${ticket.maxAttempts}`))
  if (current && ticket.blockedReason && ticket.status !== 'BLOCKED') result.push(diagnostic('BLOCKED_REASON', 'warning', ticket.blockedReason))
  if (session?.error) result.push(diagnostic('SESSION_ERROR', 'error', session.error))
  if (report?.unresolved.length) result.push(diagnostic('UNRESOLVED', 'warning', `未解决：${report.unresolved.join('；')}`))
  if (resource?.status === 'failed') result.push(diagnostic('RESOURCE_CLEANUP_FAILED', 'error', resource.releaseReason ?? '执行隔离资源清理失败'))
  if (resource?.status === 'leased' && resource.stop?.state === 'stop-confirmed' && resource.releaseReason) result.push(diagnostic('RESOURCE_CLEANUP_PENDING', 'warning', resource.releaseReason))
  if (stopPending) result.push(diagnostic('STOP_PENDING', 'warning', '执行正在停止，确认之前保留槽位与隔离'))
  if (quarantined || summary?.state === 'quarantined') {
    const reason = quarantined?.reason ?? summary?.reason ?? '旧执行状态未知'
    result.push(diagnostic('QUARANTINED', 'error', `停止未确认：${reason}；在宿主确认停止前，保留槽位与隔离`))
    const observed = quarantined?.observation?.state ?? summary?.lastObservation?.state
    if (!observed || observed === 'unknown') {
      result.push(diagnostic('RUNTIME_UNKNOWN', 'error', '宿主未提供可判定的停止状态，旧执行可能仍在运行'))
    }
  }
  return result
}

function latestFor<T>(items: readonly T[], getAt: (item: T) => string): T | undefined {
  return items.slice().sort((a, b) => getAt(a).localeCompare(getAt(b))).at(-1)
}
function assignmentSortKey(item: AssignmentRecord | undefined, ticket: TicketRecord): string {
  return item?.startedAt ?? item?.createdAt ?? ticket.updatedAt
}

function workflowMetrics(tickets: readonly TicketRecord[], source: RunCenterSource): RunCenterWorkflowMetrics[] {
  const groups = new Map<RunCenterWorkflowMetrics['kind'], { totals: RunCenterWorkflowMetrics; elapsed: number[]; tickets: TicketRecord[] }>()
  for (const ticket of tickets) {
    const kind = resolveWorkflowRoute(ticket.kind, undefined, ticket.workflowRisk).level
    let group = groups.get(kind)
    if (!group) {
      group = { totals: { kind, totalTickets: 0, terminalTickets: 0, completedTickets: 0, elapsedSampleCount: 0 }, elapsed: [], tickets: [] }
      groups.set(kind, group)
    }
    group.totals.totalTickets += 1
    group.tickets.push(ticket)
    if (TERMINAL_TICKET_STATUSES.has(ticket.status)) group.totals.terminalTickets += 1
    if (ticket.status !== 'COMPLETED') continue
    group.totals.completedTickets += 1
    const elapsed = duration(ticket.createdAt, ticket.completedAt)
    if (elapsed !== undefined) group.elapsed.push(elapsed)
  }
  return (['quick-fix', 'feature', 'full-project', 'specialized'] as const).flatMap(kind => {
    const group = groups.get(kind)
    if (!group) return []
    const elapsed = group.elapsed.sort((a, b) => a - b)
    const count = elapsed.length
    const median = count >= 3
      ? (elapsed[Math.floor((count - 1) / 2)] + elapsed[Math.floor(count / 2)]) / 2
      : undefined
    const assessments = source.evals !== undefined && source.reviews !== undefined
      ? assessWorkflow(group.tickets, { assignments: source.assignments, sessions: source.sessions, evals: source.evals, reviews: source.reviews })
      : undefined
    return [{
      ...group.totals, elapsedSampleCount: count, ...(median === undefined ? {} : { medianLeadTimeMs: median }),
      ...(assessments ? { assessments } : {}),
    }]
  })
}

export function buildRunCenter(project: ProjectOption, source: RunCenterSource): RunCenterView {
  const now = source.now ?? new Date().toISOString()
  const projectTickets = source.tickets.filter(ticket => ticket.projectId === project.id)
  const allEvents = source.events
    .filter(event => projectTickets.some(ticket => ticket.ticketId === event.ticketId))
    .map(eventView)
    .sort((left, right) => right.at.localeCompare(left.at))
  const runs: RunCenterRunView[] = []

  for (const ticket of projectTickets) {
    const assignments = source.assignments.filter(item => item.ticketId === ticket.ticketId)
    const ticketSessions = source.sessions.filter(item => item.ticketId === ticket.ticketId)
    const liveAssignment = !TERMINAL_TICKET_STATUSES.has(ticket.status)
      ? assignments.find(item => item.assignmentId === ticket.activeAssignmentId && item.status !== 'ENDED') : undefined
    // An ended Assignment is immutable history, even when the Ticket still references it.
    // A nonterminal Ticket without a live Assignment needs its own current status/action row.
    const ticketRuns: (AssignmentRecord | undefined)[] = [...assignments]
    if (!assignments.length || (!liveAssignment && !TERMINAL_TICKET_STATUSES.has(ticket.status))) ticketRuns.push(undefined)
    const attempts = stepAttemptCount(ticket, assignments)
    for (const assignment of ticketRuns) {
      const current = !assignment || assignment === liveAssignment
      const assignmentSessions = assignment ? ticketSessions.filter(item => item.assignmentId === assignment.assignmentId) : assignments.length ? [] : ticketSessions
      const currentSession = assignment?.currentSessionId
        ? assignmentSessions.find(item => item.sessionId === assignment.currentSessionId)
        : undefined
      const session = currentSession ?? latestFor(assignmentSessions, item => item.startedAt)
      const isolation = (session?.isolationId ? source.isolations.find(item => item.isolationId === session.isolationId) : undefined)
        ?? (assignment?.isolationId ? source.isolations.find(item => item.isolationId === assignment.isolationId) : undefined)
      const reports = source.reports.filter(item => item.ticketId === ticket.ticketId && (assignment ? item.assignmentId === assignment.assignmentId : assignments.length === 0))
      const report = latestFor(reports, item => item.createdAt)
      const events = current ? allEvents.filter(item => item.ticketId === ticket.ticketId).slice(0, 20) : [] // Ticket events have no Assignment identifier
      const startedAt = session?.startedAt ?? assignment?.startedAt
      const endedAt = session?.endedAt ?? assignment?.endedAt
      // 只有活动执行可用当前时间估算；历史缺结束记录不当作仍在执行。
      const executing = current && !TERMINAL_TICKET_STATUSES.has(ticket.status)
        && (session ? ACTIVE_SESSION_STATUSES.has(session.status) : !!assignment && ACTIVE_ASSIGNMENT_STATUSES.has(assignment.status))
      const durationMs = duration(startedAt, endedAt, executing ? now : undefined)
      const item: RunCenterRunView = {
        current,
        runId: assignment?.assignmentId ?? ticket.ticketId,
        ticketId: ticket.ticketId,
        projectId: ticket.projectId,
        title: ticket.title,
        stage: assignment?.stage ?? ticket.stage,
        ticketStatus: ticket.status,
        waitingOn: current ? waitingOn(ticket, assignment) : 'none',
        ...(assignment ? {
          assignmentId: assignment.assignmentId,
          assignmentStatus: assignment.status,
          ...(assignment.endReason ? { assignmentEndReason: assignment.endReason } : {}),
        } : {}),
        ...(session ? { sessionId: session.sessionId, sessionStatus: session.status } : {}),
        ...(isolation ? { isolationId: isolation.isolationId } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(endedAt ? { endedAt } : {}),
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(report ? { latestReport: { state: report.state as ReportState, summary: redactRunCenterText(report.summary), unresolved: report.unresolved.map(redactRunCenterText), createdAt: report.createdAt } } : {}),
        diagnostics: diagnostics(ticket, assignment, session, report, isolation, current, attempts),
        events,
        ...(isolation ? { resource: resourceView(isolation) } : {}),
        actions: current ? actions(ticket, assignment, session, attempts) : { canCancel: false, canResume: false, canRetry: false },
      }
      runs.push(item)
    }
  }

  runs.sort((left, right) => {
    const leftActive = left.actions.canCancel ? 1 : 0
    const rightActive = right.actions.canCancel ? 1 : 0
    return rightActive - leftActive || Number(right.current) - Number(left.current) || (right.startedAt ?? '').localeCompare(left.startedAt ?? '') || left.runId.localeCompare(right.runId)
  })

  const summary: RunCenterSummary = {
    total: runs.length,
    queued: runs.filter(item => item.waitingOn === 'queue').length,
    active: runs.filter(item => matchesRunFilter(item, 'active')).length,
    attention: runs.filter(item => matchesRunFilter(item, 'attention')).length,
    terminal: runs.filter(item => matchesRunFilter(item, 'terminal')).length,
    leasedResources: runs.filter(item => item.resource?.status === 'leased').length,
  }
  const revision = projectTickets.reduce((max, ticket) => Math.max(max, ticket.revision), 0)
  return { project, runs, events: allEvents, summary, workflowMetrics: workflowMetrics(projectTickets, source), revision, updatedAt: now }
}
