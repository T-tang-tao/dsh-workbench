import type { WorkCreateRequest } from '../work/model.js'
import { scenarioRegistry } from './builtins.js'

export interface ScenarioWorkOptions {
  readonly entryId?: string
  readonly environment?: string
}

/** The Work origin records the scenario and optional owned entry card. The ordinary
 * project link and Host authorization remain authoritative. No execution is started. */
export function scenarioWorkPayload(scenarioId: string, projectId: string, intent: string, options: ScenarioWorkOptions = {}): Omit<WorkCreateRequest, 'idempotencyKey'> {
  const scenario = scenarioRegistry.get(scenarioId)
  const goal = intent.trim()
  if (!scenario?.launch || !projectId.trim() || !goal || goal.length > 5000) throw new Error('需要有效的场景、项目和工作目标（最多 5000 字）。')
  const card = options.entryId ? scenarioRegistry.taskEntry(scenarioId, options.entryId) : undefined
  if (options.entryId && !card) throw new Error('工作入口不属于当前场景。')
  if (card?.needsEnv && !options.environment?.trim()) throw new Error('该工作入口需要先选择测试环境。')
  return {
    title: ((card?.title ?? scenario.label) + '：' + goal).slice(0, 200),
    goal,
    description: [
      '研发场景：' + scenario.label,
      ...(card ? ['工作入口：' + card.title, '建议阶段：' + card.stages.join(' → ')] : []),
      ...(card?.needsEnv ? ['用户选择的测试环境：' + options.environment!.trim().slice(0, 256)] : []),
      '期望产物：' + (card?.expected ?? scenario.launch.expected).join('；'),
      '执行约束：' + scenario.launch.boundary,
      '工作类型建议：' + (card?.kind ?? (scenario.capabilities?.workflowKinds.filter(kind => kind !== 'technical-audit').join('、') || '由主控判断')),
      '以上为场景建议，实际计划、角色分配、权限及审核仍由现有 Work / SuperAgent 主控按原有规则决定。',
    ].join('\n'),
    priority: 'normal',
    origin: { kind: 'scenario', entry: card ? scenario.id + ':' + card.id : scenario.id, sourceType: 'project', sourceId: projectId },
  }
}
