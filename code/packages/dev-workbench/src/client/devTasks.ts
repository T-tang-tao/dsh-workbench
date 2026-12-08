import type { AgentContext } from './agent.js'
import { renderClientPrompt } from './clientPromptCatalog.js'
import { developmentHandoffs } from '../scenarios/definitions/development.js'

/** 开发任务是从方案、影响分析与版本测试计划派生出来的只读视图，不新增台账。 */
export interface DevTaskInput {
  proposals: readonly string[]
  plans: readonly string[]
  analyses: readonly string[]
}

/**
 * 页面刷新期间保留上一次快照：刷新会先清缓存再重读，中间会出现一次空值，
 * 直接渲染会把统计与列表闪成假零（FB-20261031-050）。proposals / devTasks 两个页面共用。
 */
export function keepWhileLoading<T>(current: T | undefined, previous: T | undefined, busy: boolean): T | undefined {
  if (current !== undefined) return current
  return busy ? previous : undefined
}

/** 交给 Agent 拆解开发任务：只读派生任务清单，不新建需求台账（规格 docs/modules/workbench-cockpit.md「侧栏与子导航结构通则」开发任务条目）。 */
export function devTask(input: DevTaskInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const scope = [
    input.proposals.length ? `已采纳方案 ${input.proposals.join('、')}` : '',
    input.plans.length ? `版本测试计划 ${input.plans.join('、')}` : '',
    input.analyses.length ? `提交影响分析 ${input.analyses.join('、')}` : '',
  ].filter(Boolean).join('；')
  const [objective, ...expected] = renderClientPrompt(developmentHandoffs.tasks.prompt, {
    scope: scope || '当前项目方案与测试计划',
  })
  return {
    preset: developmentHandoffs.tasks.preset,
    // devTasks 标记让 buildAgentPrompt 走「拆解开发任务」模式，不再套用「新建需求」的写作模式与台账要求。
    devTasks: true,
    sources: [...input.proposals, ...input.plans, ...input.analyses],
    planId: input.plans[0],
    analysisId: input.analyses[0],
    objective,
    expected,
  }
}
