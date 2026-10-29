import type { AgentContext } from './agent.js'

/** 开发任务是从方案、影响分析与版本测试计划派生出来的只读视图，不新增台账。 */
export interface DevTaskInput {
  proposals: readonly string[]
  plans: readonly string[]
  analyses: readonly string[]
}

/** 交给 Agent 拆解开发任务：沿用 requirement-engineer 预设，先给草稿再落盘。 */
export function devTask(input: DevTaskInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const scope = [
    input.proposals.length ? `已采纳方案 ${input.proposals.join('、')}` : '',
    input.plans.length ? `版本测试计划 ${input.plans.join('、')}` : '',
    input.analyses.length ? `提交影响分析 ${input.analyses.join('、')}` : '',
  ].filter(Boolean).join('；')
  return {
    preset: 'requirement-engineer',
    mode: 'create',
    proposal: true,
    requirementIds: input.proposals.length ? [...input.proposals] : undefined,
    sources: [...input.proposals, ...input.plans, ...input.analyses],
    planId: input.plans[0],
    analysisId: input.analyses[0],
    objective: `拆解开发任务：基于${scope || '当前项目方案与测试计划'}，产出可派单的开发任务清单`,
    expected: [
      '读取来源方案与计划原文，明确每个任务的来源ID，不虚构需求或方案',
      '按模块拆分任务：目标、改动点、依赖、影响的需求与用例、验收要点、预估顺序',
      '标注风险与不确定点，缺设计或契约时先提问题而不是直接写实现',
      '只把任务清单输出到对话供确认，确认后再落盘到项目既有方案或计划中',
      '不改 active 需求、不伪造用例、不调整 traceability 阈值',
    ],
  }
}
