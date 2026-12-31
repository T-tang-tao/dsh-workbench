/**
 * Read models for the board and ticket detail.
 *
 * These are pure projections over the ledger: no writes, no side effects, so
 * the service only has to decide *which* record to project.
 */
import type { DeliverableView, EvalGate, EvalView, ProjectPolicy, ReviewDispatchMode, ReviewView, TicketDetailView, TicketView, WaitingOn } from '../shared/api.ts'
import { stepReviewTarget } from './agents.ts'
import { contextOf, nextActionFor } from './context.ts'
import { nextPendingStep, stepAttemptCount } from './plan.ts'
import { formalTestingBlocker } from './testing-step.ts'
import { collectPendingResidualRisks } from './residual-risks.ts'
import type { DeliverableRecord, ReportRecord, SessionRecord, TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

/** Derives what the ticket is waiting on; the stored status is never duplicated. */
export function waitingOn(ticket: TicketRecord, pendingApproval: boolean): WaitingOn {
  if (ticket.queuedAt && ticket.queuedRetry) return pendingApproval ? 'approval' : 'queue'
  switch (ticket.status) {
    case 'READY':
      return pendingApproval ? 'approval' : ticket.queuedAt ? 'queue' : 'start'
    case 'ASSIGNED':
    case 'IN_PROGRESS':
      return 'worker'
    case 'REVIEW':
      return pendingApproval ? 'approval' : ticket.queuedAt ? 'queue' : 'review'
    case 'BLOCKED':
    case 'PAUSED':
    case 'FAILED':
      return 'human'
    default:
      return 'none'
  }
}

/**
 * Legacy records can be terminal while a stage, plan step or active pointer is
 * still RUNNING. A read model must let the terminal Ticket status win: otherwise
 * the board shows “cancelled” and “executing” at the same time. This projection
 * fixes presentation only; it never invents approval evidence or rewrites the ledger.
 */
export function projectExecutionState(ticket: TicketRecord): TicketRecord {
  if (ticket.status !== 'COMPLETED' && ticket.status !== 'FAILED' && ticket.status !== 'CANCELLED') return ticket
  const stageStatus = ticket.status === 'COMPLETED' ? 'PASSED' : ticket.status
  const planStatus = ticket.status === 'COMPLETED' ? 'PASSED' : ticket.status
  return {
    ...ticket,
    activeAssignmentId: undefined,
    activeStepId: undefined,
    queuedAt: undefined,
    reviewDispatchRequestedAt: undefined,
    stages: ticket.stages.map(stage => stage.status === 'RUNNING' || stage.status === 'REVIEW'
      ? { ...stage, status: stageStatus, assignmentId: undefined }
      : stage),
    plan: ticket.plan.map(step => step.status === 'RUNNING'
      ? { ...step, status: planStatus }
      : step),
  }
}

/** Terminal tickets have no current step; display only the last explicit persisted step's attempts. */
function projectedStepAttempt(ticket: TicketRecord, store: Store): number | undefined {
  const assignments = store.assignments(ticket.ticketId)
  if (!['COMPLETED', 'FAILED', 'CANCELLED'].includes(ticket.status)) return stepAttemptCount(ticket, assignments)
  const latest = assignments.filter(row => row.stage === ticket.stage).sort((a, b) => b.attempt - a.attempt)[0]
  if (!latest?.stepId || !ticket.plan.some(step => step.id === latest.stepId && step.stage === ticket.stage)) return undefined
  return stepAttemptCount({ ...ticket, activeStepId: latest.stepId }, assignments.filter(row => row.stepId === latest.stepId && row.stage === ticket.stage))
}

export function ticketView(store: Store, ticket: TicketRecord, gate: EvalGate | undefined, policy?: ProjectPolicy): TicketView {
  const projected = projectExecutionState(ticket)
  const context = contextOf(projected)
  const pending = store.approvals(projected.ticketId).filter(item => item.status === 'pending').length
  const nextStep = nextPendingStep(projected)
  const reviewMode: ReviewDispatchMode | undefined = !policy || nextStep?.role !== 'review'
    ? undefined
    : stepReviewTarget(nextStep) === 'requirement'
      ? policy.requirementReviewMode
      : policy.codeReviewMode
  const proposedAction = nextActionFor(projected, context, { pendingApprovals: pending, gate, reviewMode })
  const formalBlocker = projected.stage === 'testing' && proposedAction.kind === 'review' ? formalTestingBlocker(projected, store.assignments(projected.ticketId), store.evals(projected.ticketId)) : undefined
  const pendingReport = store.reports(ticket.ticketId).some(report => report.receipt?.terminal && !report.receipt.complete && !report.receipt.conflict)
  const handoff=projected.versionHandoff
  const received=handoff?.state==='confirmed' && !!handoff.confirmedAt && store.isolations(projected.ticketId).some(row=>
    row.createdAt>=handoff.confirmedAt! && row.gitScope?.repository===handoff.repository && row.gitScope.branch===handoff.branch)
  const handoffAction=handoff?.state==='pending'
    ? {kind:'provide-context' as const,label:'确认远端交接检查点',detail:'交接未确认，禁止派发。'}
    : handoff?.state==='confirmed' && projected.status==='BLOCKED' && !received
      ? {kind:'retry' as const,label:'开始接手',detail:'远端检查点已核实，等待接手人明确启动。'} : undefined
  const nextAction = pendingReport ? { kind: 'wait' as const, label: '等待汇报恢复', detail: '汇报已登记，正在恢复成果与判定写入。' }
    : ticket.creationReceipt && !ticket.creationReceipt.complete
    ? { kind: 'wait' as const, label: '等待建单恢复', detail: projected.blockedReason }
    : handoffAction ?? (formalBlocker ? { kind: 'retry' as const, label: '复核正式测试', detail: formalBlocker } : proposedAction)
  return {
    ticketId: projected.ticketId,
    projectId: projected.projectId,
    projectRoot: projected.projectRoot,
    ...(projected.versionTarget ? { versionTarget: projected.versionTarget } : {}),
    ...(projected.versionHandoff ? { versionHandoff: projected.versionHandoff } : {}),
    title: projected.title,
    goal: projected.goal,
    kind: projected.kind,
    sourceKind: projected.sourceKind,
    ...(projected.scenarioComposition ? { scenarioComposition: projected.scenarioComposition } : {}),
    ...(projected.workflowRisk ? { workflowRisk: projected.workflowRisk } : {}),
    status: projected.status,
    stage: projected.stage,
    stages: projected.stages,
    acceptance: projected.acceptance,
    plan: projected.plan,
    autonomy: projected.autonomy,
    priority: projected.priority,
    mode: 'async',
    attempt: projected.attempt,
    stepAttempt: projectedStepAttempt(projected, store),
    maxAttempts: projected.maxAttempts,
    parentTicketId: projected.parentTicketId,
    dependsOn: projected.dependsOn,
    activeAssignmentId: projected.activeAssignmentId,
    activeStepId: projected.activeStepId,
    queuedAt: projected.queuedAt,
    reviewDispatchRequestedAt: projected.reviewDispatchRequestedAt,
    waitingOn: waitingOn(projected, pending > 0),
    latestEvalId: projected.latestEvalId,
    latestDecision: projected.latestDecision,
    revision: projected.revision,
    createdBy: projected.createdBy,
    createdAt: projected.createdAt,
    updatedAt: projected.updatedAt,
    completedAt: projected.completedAt,
    blockedReason: projected.blockedReason,
    links: projected.links,
    origin: projected.origin,
    importedStages: projected.importedStages ?? [],
    contextStatus: context.status,
    contextMissing: context.missing,
    nextAction,
    pullRequest: projected.pullRequest,
  }
}

/** Project only confirmed receipt provenance; legacy/direct or conflicting evidence stays unbound. */
export function projectDeliverables(deliverables: readonly DeliverableRecord[], reports: readonly ReportRecord[], sessions: readonly SessionRecord[]): DeliverableView[] {
  const sessionById = new Map(sessions.map(item => [item.sessionId, item]))
  const claims = new Map<string, { report: ReportRecord; artifact: DeliverableRecord }[]>()
  for (const report of reports) {
    if (!report.receipt?.complete || report.receipt.conflict) continue
    const session = sessionById.get(report.sessionId)
    if (!session || session.ticketId !== report.ticketId || session.assignmentId !== report.assignmentId) continue
    for (const artifact of report.receipt.artifacts) {
      if (artifact.ticketId !== report.ticketId || artifact.assignmentId !== report.assignmentId) continue
      const list = claims.get(artifact.deliverableId) ?? []
      list.push({ report, artifact })
      claims.set(artifact.deliverableId, list)
    }
  }
  return deliverables.map(item => {
    const matching = claims.get(item.deliverableId)
    if (matching?.length !== 1) return { ...item }
    const { report, artifact } = matching[0]
    if (artifact.ticketId !== item.ticketId || artifact.assignmentId !== item.assignmentId || artifact.version !== item.version) return { ...item }
    return { ...item, sourceReportId: report.reportId, sourceSessionId: report.sessionId }
  })
}

export function ticketDetail(store: Store, ticket: TicketRecord, view: TicketView): TicketDetailView {
  const assignments = store.assignments(ticket.ticketId).map(item => ({ ...item }))
  // In-session read inventory is internal; only cited evidence belongs in the report view.
  const storedSessions = store.sessions(ticket.ticketId)
  const firstEvidenceIndex = Math.max(0, storedSessions.length - 64)
  const sessions = storedSessions.map(({ integrationDirectory: _integrationDirectory, auditReads: _auditReads, testAssetReviewFiles: _testAssetReviewFiles, toolEvidence, testAssetWrites, ...item }, index) =>
    index < firstEvidenceIndex ? item : { ...item, toolEvidence, testAssetWrites })
  const storedReports = store.reports(ticket.ticketId)
  const reports = storedReports.map(({ receipt, ...item }) => ({
    ...item,
    ...(receipt ? { receiptState: receipt.complete ? 'applied' as const : receipt.conflict ? 'conflict' as const : 'pending' as const, receiptError: receipt.conflict } : {}),
  }))
  const candidateEval = ticket.latestEvalId ? store.eval(ticket.latestEvalId) : undefined
  const evalRecord = candidateEval?.ticketId === ticket.ticketId ? { ...candidateEval } : undefined
  if (evalRecord) delete evalRecord.integrationDirectory
  const settledEvals = store.evals(ticket.ticketId)
  const policy = store.policy(`policy-${ticket.ticketId}-1`)
  return {
    ticket: view,
    assignments,
    sessions,
    reports,
    eval: evalRecord ? { ...evalRecord } as EvalView : undefined,
    evalHistory: settledEvals.filter(item => item.evalId !== evalRecord?.evalId)
      .map(({ evalId, ticketId, assignmentId, gate, checks, summary, createdAt }) => ({ evalId, ticketId, assignmentId, gate, checks, summary, createdAt })),
    qualityHistory: settledEvals.flatMap(item => item.formalQuality && (item.formalQuality.source !== 'none' || item.formalQuality.status !== 'not-run')
      ? [{ assignmentId: item.assignmentId, recordedAt: item.createdAt, result: item.formalQuality }]
      : []).sort((left, right) => right.recordedAt.localeCompare(left.recordedAt)).slice(0, 6),
    policy: policy ? { ...policy } : undefined,
    mandates: store.mandates(ticket.ticketId).map(item => ({ ...item })),
    approvals: store.approvals(ticket.ticketId).map(item => ({ ...item })),
    deliverables: projectDeliverables(store.deliverables(ticket.ticketId), storedReports, storedSessions),
    reviews: store.reviews(ticket.ticketId).map(item => ({ ...item })) as ReviewView[],
    events: store.events(ticket.ticketId).map(item => ({ ...item })),
    messages: store.messages(ticket.ticketId).map(item => ({ ...item })),
    notifications: store.notifications(ticket.ticketId).map(item => ({ ...item })),
    context: contextOf(ticket),
    pendingResidualRisks: collectPendingResidualRisks(ticket, storedReports, assignments),
  }
}
