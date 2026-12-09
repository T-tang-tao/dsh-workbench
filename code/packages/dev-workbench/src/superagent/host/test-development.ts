import type { PlanStep } from '../shared/api.ts'
import { TEST_DEVELOPMENT_AGENT } from './agents.ts'
import type { TicketRecord } from './schema.ts'

export const TEST_ASSET_TOOL = 'dsh_superagent_test_asset'

export function isTestDevelopmentStep(ticket: TicketRecord, step?: PlanStep): boolean {
  return ticket.kind === 'automation' && ticket.stage === 'development' && step?.stage === 'development'
    && step.role !== 'review' && step.agentId === TEST_DEVELOPMENT_AGENT.agentId
    && Boolean(ticket.scenarioComposition?.steps.some(scope =>
      scope.stepId === step.id && scope.agentId === TEST_DEVELOPMENT_AGENT.agentId
      && scope.preset === TEST_DEVELOPMENT_AGENT.preset && scope.scenarioIds.includes('testing')))
}
