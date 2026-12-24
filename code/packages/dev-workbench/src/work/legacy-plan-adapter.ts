import type { LegacyTicketSnapshot } from '../shared/ports.ts'
import type { Work, WorkTicketLink } from './model.ts'
import { projectLegacyTicketLinks } from './legacy-ticket-adapter.ts'

export interface LegacyStepProjection {
  legacyStepId: string
  order: number
  title: string
  stage: string
  agentId: string
  instruction: string
  role?: string
  reviewTarget?: string
  status?: string
  dependsOn: string[]
  readOnly: true
}

export interface LegacyStageProjection {
  name: string
  status: string
  assignmentId?: string
  readOnly: true
}

export interface LegacyAcceptanceProjection {
  acId: string
  text: string
  status: string
  readOnly: true
}

/** Compatibility view over one historical Ticket plan, not a persisted Plan / Step. */
export interface LegacyPlanProjection {
  legacyPlanId: string
  matchKind?: WorkTicketLink['matchKind']
  ticketId: string
  projectId: string
  ticketRevision: number
  title: string
  ticketStatus: string
  currentStage: string
  steps: LegacyStepProjection[]
  stages: LegacyStageProjection[]
  acceptance: LegacyAcceptanceProjection[]
  activeStepId?: string
  activeAssignmentId?: string
  readOnly: true
}

export function projectLegacyPlan(ticket: LegacyTicketSnapshot): LegacyPlanProjection {
  return {
    legacyPlanId: 'legacy-plan:' + ticket.ticketId,
    ticketId: ticket.ticketId,
    projectId: ticket.projectId,
    ticketRevision: ticket.revision,
    title: ticket.title,
    ticketStatus: ticket.status,
    currentStage: ticket.stage,
    steps: (ticket.plan ?? []).map((step, index) => ({
      legacyStepId: step.id,
      order: index + 1,
      title: step.title,
      stage: step.stage,
      agentId: step.agentId,
      instruction: step.instruction,
      ...(step.role ? { role: step.role } : {}),
      ...(step.reviewTarget ? { reviewTarget: step.reviewTarget } : {}),
      ...(step.status ? { status: step.status } : {}),
      dependsOn: [...(step.dependsOn ?? [])],
      readOnly: true,
    })),
    stages: (ticket.stages ?? []).map(stage => ({
      name: stage.name,
      status: stage.status,
      ...(stage.assignmentId ? { assignmentId: stage.assignmentId } : {}),
      readOnly: true,
    })),
    acceptance: (ticket.acceptance ?? []).map(item => ({
      acId: item.acId,
      text: item.text,
      status: item.status,
      readOnly: true,
    })),
    ...(ticket.activeStepId ? { activeStepId: ticket.activeStepId } : {}),
    ...(ticket.activeAssignmentId ? { activeAssignmentId: ticket.activeAssignmentId } : {}),
    readOnly: true,
  }
}

/** Project only Tickets already linked by the exact P2-005 source rules. */
export function projectLegacyPlans(work: Work, tickets: readonly LegacyTicketSnapshot[]): LegacyPlanProjection[] {
  const links = new Map(projectLegacyTicketLinks(work, tickets).map(link => [link.ticketId, link.matchKind]))
  return tickets
    .filter(ticket => links.has(ticket.ticketId))
    .map(ticket => ({ ...projectLegacyPlan(ticket), matchKind: links.get(ticket.ticketId) }))
    .sort((left, right) => left.ticketId.localeCompare(right.ticketId))
}
