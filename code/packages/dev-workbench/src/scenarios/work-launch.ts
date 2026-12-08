import type { WorkCreateRequest } from '../work/model.js'
import { scenarioRegistry } from './builtins.js'

/** The Work origin records the scenario, while the ordinary project link and Host
 * authorization remain authoritative. A scenario never grants execution rights. */
export function scenarioWorkPayload(scenarioId: string, projectId: string, intent: string): Omit<WorkCreateRequest, 'idempotencyKey'> {
  const scenario = scenarioRegistry.get(scenarioId)
  const goal = intent.trim()
  if (!scenario?.launch || !projectId.trim() || !goal || goal.length > 5000) throw new Error('需要有效的场景、项目和工作目标（最多 5000 字）。')
  return {
    title: (scenario.label + '：' + goal).slice(0, 200),
    goal,
    description: [
      '研发场景：' + scenario.label,
      '期望产物：' + scenario.launch.expected.join('；'),
      '执行约束：' + scenario.launch.boundary,
      '工作类型建议：' + (scenario.capabilities?.workflowKinds.filter(kind => kind !== 'technical-audit').join('、') || '由主控判断'),
      '以上为场景建议，实际计划、角色分配、权限及审核仍由现有 Work / SuperAgent 决定。',
    ].join('\n'),
    priority: 'normal',
    origin: { kind: 'scenario', entry: scenario.id, sourceType: 'project', sourceId: projectId },
  }
}
