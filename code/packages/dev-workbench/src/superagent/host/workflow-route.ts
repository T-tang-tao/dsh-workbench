import type { StageName } from '../shared/api.ts'

export const FULL_STAGES: readonly StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
type Route = 'quick-fix' | 'feature' | 'full-project' | 'specialized'
interface WorkflowRoute { level: Route; reason: string; stages: StageName[]; custom: boolean }

const REPAIR_STAGES: readonly StageName[] = ['analysis', 'development', 'testing', 'delivery']
const SPECIALIZED_STAGES = new Map<string, readonly StageName[]>([
  ['technical-audit', ['analysis']], ['analysis', ['analysis']], ['change', ['analysis']], ['research', ['analysis']],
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
export function resolveWorkflowRoute(kind?: string, explicitStages?: readonly StageName[]): WorkflowRoute {
  const route = template(kind?.trim() || 'requirement')
  const custom = !!explicitStages?.length
  const stages = [...(explicitStages?.length ? explicitStages : route.stages)]
  if (!stages.includes('analysis')) stages.unshift('analysis')
  return { ...route, stages, custom, reason: custom ? '沿用计划声明的阶段；不改变上下文、审核和权限要求。' : route.reason }
}
