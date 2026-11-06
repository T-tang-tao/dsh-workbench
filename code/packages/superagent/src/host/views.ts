/**
 * Read models for the board and ticket detail.
 *
 * These are pure projections over the ledger: no writes, no side effects, so
 * the service only has to decide *which* record to project.
 */
import type { DeliverableView, EvalGate, EvalView, ReviewView, TicketDetailView, TicketView, WaitingOn } from '../shared/api.ts'
import { contextOf, nextActionFor } from './context.ts'
import type { TicketRecord } from './schema.ts'
import type { Store } from './store.ts'

/** Derives what the ticket is waiting on; the stored status is never duplicated. */
export function waitingOn(ticket: TicketRecord, pendingApproval: boolean): WaitingOn {
  switch (ticket.status) {
    case 'READY':
      return pendingApproval ? 'approval' : ticket.queuedAt ? 'queue' : 'start'
    case 'ASSIGNED':
    case 'IN_PROGRESS':
      return 'worker'
    case 'REVIEW':
      return 'review'
    case 'BLOCKED':
    case 'PAUSED':
    case 'FAILED':
      return 'human'
    default:
      return 'none'
  }
}

export function ticketView(store: Store, ticket: TicketRecord, gate: EvalGate | undefined): TicketView {
  const context = contextOf(ticket)
  const pending = store.approvals(ticket.ticketId).filter(item => item.status === 'pending').length
  const nextAction = nextActionFor(ticket, context, { pendingApprovals: pending, gate })
  return {
    ticketId: ticket.ticketId,
    projectId: ticket.projectId,
    projectRoot: ticket.projectRoot,
    title: ticket.title,
    goal: ticket.goal,
    kind: ticket.kind,
    sourceKind: ticket.sourceKind,
    status: ticket.status,
    stage: ticket.stage,
    stages: ticket.stages,
    acceptance: ticket.acceptance,
    plan: ticket.plan,
    autonomy: ticket.autonomy,
    priority: ticket.priority,
    mode: 'async',
    attempt: ticket.attempt,
    maxAttempts: ticket.maxAttempts,
    parentTicketId: ticket.parentTicketId,
    dependsOn: ticket.dependsOn,
    activeAssignmentId: ticket.activeAssignmentId,
    activeStepId: ticket.activeStepId,
    queuedAt: ticket.queuedAt,
    waitingOn: waitingOn(ticket, pending > 0),
    latestEvalId: ticket.latestEvalId,
    latestDecision: ticket.latestDecision,
    revision: ticket.revision,
    createdBy: ticket.createdBy,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    completedAt: ticket.completedAt,
    blockedReason: ticket.blockedReason,
    links: ticket.links,
    origin: ticket.origin,
    importedStages: ticket.importedStages ?? [],
    contextStatus: context.status,
    contextMissing: context.missing,
    nextAction,
    pullRequest: ticket.pullRequest,
  }
}

export function ticketDetail(store: Store, ticket: TicketRecord, view: TicketView): TicketDetailView {
  const assignments = store.assignments(ticket.ticketId).map(item => ({ ...item }))
  const sessions = store.sessions(ticket.ticketId).map(item => ({ ...item }))
  const reports = store.reports(ticket.ticketId).map(item => ({ ...item }))
  const evalRecord = ticket.latestEvalId ? store.eval(ticket.latestEvalId) : undefined
  const policy = store.policy(`policy-${ticket.ticketId}-1`)
  return {
    ticket: view,
    assignments,
    sessions,
    reports,
    eval: evalRecord ? { ...evalRecord } as EvalView : undefined,
    policy: policy ? { ...policy } : undefined,
    mandates: store.mandates(ticket.ticketId).map(item => ({ ...item })),
    approvals: store.approvals(ticket.ticketId).map(item => ({ ...item })),
    deliverables: store.deliverables(ticket.ticketId).map(item => ({ ...item })) as DeliverableView[],
    reviews: store.reviews(ticket.ticketId).map(item => ({ ...item })) as ReviewView[],
    events: store.events(ticket.ticketId).map(item => ({ ...item })),
    messages: store.messages(ticket.ticketId).map(item => ({ ...item })),
    notifications: store.notifications(ticket.ticketId).map(item => ({ ...item })),
    context: contextOf(ticket),
  }
}
