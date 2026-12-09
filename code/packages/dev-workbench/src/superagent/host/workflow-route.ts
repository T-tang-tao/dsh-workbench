import type { PlanStep, StageName, StageState, WorkflowRisk } from '../shared/api.ts'
import { stepReviewTarget } from './agents.ts'

export const FULL_STAGES: readonly StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
type Route = 'quick-fix' | 'feature' | 'full-project' | 'specialized'
export interface WorkflowRoute { level: Route; reason: string; stages: StageName[]; custom: boolean; riskUpgrade?: true; needsPlanConfirmation?: true }

const REPAIR_STAGES: readonly StageName[] = ['analysis', 'development', 'testing', 'delivery']
const SPECIALIZED_STAGES = new Map<string, readonly StageName[]>([
  ['technical-audit', ['analysis']], ['analysis', ['analysis']], ['change', ['analysis']], ['research', ['analysis']],
  ['release-plan', ['analysis']],
  ['document', ['analysis', 'requirements', 'delivery']],
  ['refactor', ['design', 'development', 'testing', 'delivery']],
  ['config', REPAIR_STAGES],
  ['test-design', ['analysis', 'testing']], ['test-run', ['analysis', 'testing']],
  ['automation', ['analysis', 'development', 'testing']], ['ui-design', ['design']],
])

function template(kind: string): Omit<WorkflowRoute, 'stages' | 'custom'> & { stages: readonly StageName[] } {
  if (kind === 'bug' || kind === 'defect') return { level: 'quick-fix', reason: '沿用既有需求与方案，保留开发、测试和交付。', stages: REPAIR_STAGES }
  if (kind === 'feature') return { level: 'feature', reason: '功能变更保留需求、设计、开发、测试和交付。', stages: FULL_STAGES }
  const specialized = SPECIALIZED_STAGES.get(kind)
  if (specialized) return { level: 'specialized', reason: '沿用专用任务类型的阶段，不自动扩大范围。', stages: specialized }
  return { level: 'full-project', reason: '完整需求或未识别类型，保守采用全流程。', stages: FULL_STAGES }
}

export function stagesFor(kind: string): StageName[] {
  return [...template(kind).stages]
}

/** Same stage order for the read-only draft and Ticket creation; no change to context, review or policy gates. */
export function resolveWorkflowRoute(kind?: string, explicitStages?: readonly StageName[], risk?: WorkflowRisk): WorkflowRoute {
  const route = template(kind?.trim() || 'requirement')
  if (risk === 'high' && (route.level === 'quick-fix' || route.level === 'feature')) {
    const incompatible = !!explicitStages?.length
      && (explicitStages.length !== FULL_STAGES.length || explicitStages.some((item, index) => item !== FULL_STAGES[index]))
    return {
      level: 'full-project', reason: '已确认高风险，需走完整需求、方案、开发、测试和交付，不跳过审核与授权。',
      stages: [...FULL_STAGES], custom: false, riskUpgrade: true,
      ...(incompatible ? { needsPlanConfirmation: true } : {}),
    }
  }
  const custom = !!explicitStages?.length
  const stages = [...(explicitStages?.length ? explicitStages : route.stages)]
  if (!stages.includes('analysis')) stages.unshift('analysis')
  return { ...route, stages, custom, reason: custom ? '沿用计划声明的阶段；不改变上下文、审核和权限要求。' : route.reason }
}

// High-risk upgrades cannot keep a nominal stage while removing its worker or independent reviewer.
export function assertUpgradedWorkflow(plan: readonly PlanStep[], stages: readonly StageState[]): void {
  for (const stage of stages) {
    if (stage.status === 'PASSED') continue
    const steps = plan.filter(step => step.stage === stage.name)
    const lastExecution = steps.reduce((index, step, current) => step.role !== 'review' ? current : index, -1)
    if (lastExecution < 0) throw new Error(`高风险计划必须为 ${stage.name} 保留执行步骤`)
    const required = stage.name === 'requirements' ? 'requirement'
      : stage.name === 'development' ? 'code' : stage.name === 'delivery' ? 'integration' : undefined
    if (required && !steps.slice(lastExecution + 1).some(step => step.role === 'review' && stepReviewTarget(step) === required)) {
      throw new Error(`高风险计划必须在 ${stage.name} 执行之后保留独立审核`)
    }
  }
}
