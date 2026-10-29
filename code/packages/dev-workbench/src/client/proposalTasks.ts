import type { AgentContext } from './agent.js'

/** 方案类型：新增模块，或在现有模块上迭代。 */
export type ProposalKind = 'new-module' | 'iterate'

export interface ProposalTaskInput {
  title: string
  description: string
  moduleId?: string
  kind?: ProposalKind
  linkedRequirementIds?: string[]
  linkedFeedbackIds?: string[]
  moduleOptions?: string[]
}

const KIND_LABELS: Record<ProposalKind, string> = {
  'new-module': '新增模块',
  iterate: '迭代现有模块',
}

/** 方案审阅交给 Agent 的完整载荷；页面与单测共用同一份定义。 */
export function proposalTask(input: ProposalTaskInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const requirementIds = input.linkedRequirementIds || []
  const feedbackIds = input.linkedFeedbackIds || []
  const scope = requirementIds.length || feedbackIds.length
    ? [...requirementIds.map(id => `需求 ${id}`), ...feedbackIds.map(id => `反馈 ${id}`)].join('、')
    : '（未指定，按标题与描述定位）'
  return {
    preset: 'requirement-engineer',
    proposal: true,
    proposalKind: input.kind,
    moduleId: input.moduleId,
    mode: 'create',
    intent: input.description,
    moduleOptions: input.moduleOptions,
    requirementIds: requirementIds.length ? requirementIds : undefined,
    linkedRequirementIds: requirementIds,
    linkedFeedbackIds: feedbackIds,
    sources: feedbackIds.map(id => `反馈 ${id}`),
    objective: `审阅方案：针对${scope}判定应新增模块还是迭代现有模块，产出实施计划与影响范围`,
    expected: [
      `先读目标模块 README、现有需求与关联反馈，判定是「新增模块」还是「迭代现有模块」并给出依据${input.kind ? `（页面初判：${KIND_LABELS[input.kind]}，可以推翻并说明理由）` : ''}`,
      '产出实施计划：目标、非目标、步骤、依赖、风险、验收要点，步骤要能直接派给开发',
      '列出影响范围：受影响模块、需求、功能用例、自动化资产，以及是否需要新增模块目录',
      '第一轮只把方案草稿输出到对话，用户确认后才调用 dsh_dev_create_proposal 落盘为 status: draft，并回填关联需求与反馈',
      '不修改 active 需求、不伪造用例、不调整 traceability 阈值；方案不进入覆盖率分母',
    ],
  }
}
