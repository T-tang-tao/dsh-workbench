import type { PlanStep } from '../shared/api.ts'
import { REVIEWER_AGENT, REVIEWER_PRESET, stepReviewTarget } from './agents.ts'
import type { TicketRecord } from './schema.ts'

export function isProfessionalReviewEntry(entry: string | undefined, kind: string): boolean {
  return entry === 'review' && kind === 'change'
}

/** Candidate v1 generated a product-analysis step for this entry. Reconfirm it before dispatch. */
export function hasLegacyProfessionalReviewPlan(ticket: TicketRecord): boolean {
  if (!isProfessionalReviewEntry(ticket.scenarioComposition?.entry, ticket.kind) || ticket.plan.length !== 1) return false
  const [step] = ticket.plan
  return step.id === 'step-analysis' && step.stage === 'analysis' && step.role === 'execute'
    && step.agentId === 'agent-product' && step.instruction === ticket.goal && !step.dependsOn?.length
}

export function isProfessionalReviewStep(step: PlanStep | undefined): boolean {
  return step?.stage === 'analysis' && step.role === 'review'
    && step.agentId === REVIEWER_AGENT.code && stepReviewTarget(step) === 'code'
}

export function isProfessionalReviewGitRead(ticket: TicketRecord, step: PlanStep | undefined, op: unknown): boolean {
  const snapshot = ticket.scenarioComposition
  return isProfessionalReviewEntry(snapshot?.entry, ticket.kind) && ticket.stage === 'analysis'
    && isProfessionalReviewStep(step) && (op === 'status' || op === 'log' || op === 'diff')
    && Boolean(snapshot?.steps.some(scope => scope.stepId === step?.id && scope.agentId === REVIEWER_AGENT.code
      && scope.preset === REVIEWER_PRESET.code && scope.scenarioIds.includes('review')))
}
