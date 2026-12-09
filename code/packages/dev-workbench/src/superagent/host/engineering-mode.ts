import type { PlanStep, StageName } from '../shared/api.ts'
import { stepReviewTarget } from './agents.ts'

export function isDeepDevelopmentStep(step?: Pick<PlanStep, 'stage' | 'role' | 'engineeringMode'>): boolean {
  return step?.stage === 'development' && (step.role ?? 'execute') === 'execute' && step.engineeringMode === 'deep'
}

type DevelopmentStep = Pick<PlanStep, 'stage' | 'role' | 'engineeringMode'>

export function assertDevelopmentReviewMode(step: DevelopmentStep): void {
  if (step.engineeringMode === undefined) return
  if (step.engineeringMode !== 'standard' && step.engineeringMode !== 'deep') {
    throw new Error('工程审视模式只支持 standard 或 deep')
  }
  if (step.stage !== 'development' || (step.role ?? 'execute') !== 'execute') {
    throw new Error('工程审视模式只能应用于开发执行步骤')
  }
}

export function isDeepEngineeringDispatch(ticket: { stage: StageName; plan: readonly PlanStep[] }, current?: PlanStep): boolean {
  if (ticket.stage !== 'development' || !current || current.stage !== 'development') return false
  if ((current.role ?? 'execute') === 'execute') return isDeepDevelopmentStep(current)
  if (current.role !== 'review' || stepReviewTarget(current) !== 'code') return false
  // 只审已实际完成、排在本次审核前的开发步骤；不把后续或跳过的步骤算入。
  const index = ticket.plan.findIndex(step => step.id === current.id)
  return index >= 0 && ticket.plan.slice(0, index).some(step =>
    step.stage === 'development' && (step.role ?? 'execute') === 'execute'
    && step.engineeringMode === 'deep' && step.status === 'PASSED',
  )
}
