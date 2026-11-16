import type { AgentContext } from './agent.js'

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
  return {
    preset: 'requirement-engineer',
    // devTasks 标记让 buildAgentPrompt 走「拆解开发任务」模式，不再套用「新建需求」的写作模式与台账要求。
    devTasks: true,
    sources: [...input.proposals, ...input.plans, ...input.analyses],
    planId: input.plans[0],
    analysisId: input.analyses[0],
    objective: `拆解开发任务：基于${scope || '当前项目方案与测试计划'}，产出可派单的开发任务清单；只读派生，清单不写入 requirements.yaml 或 proposals.yaml`,
    expected: [
      '读取来源方案与计划原文，明确每个任务的来源ID，不虚构需求或方案',
      '按模块拆分任务：目标、改动点、依赖、影响的需求与用例、验收要点、预估顺序',
      '标注风险与不确定点，缺设计或契约时先提问题而不是直接写实现',
      '只把任务清单输出到对话供确认，确认后再落盘到既有方案或计划文档，不新建需求台账、不写 requirements.yaml',
      '不改 active 需求、不伪造用例、不调整 traceability 阈值',
    ],
  }
}
