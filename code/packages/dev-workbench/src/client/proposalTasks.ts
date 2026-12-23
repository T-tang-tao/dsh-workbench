import type { AgentContext } from './agent.js'
import { renderClientPrompt } from './clientPromptCatalog.js'
import { developmentHandoffs } from '../scenarios/definitions/development.js'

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

/** 编号输入框的解析口径：逗号（中英文）与空白都算分隔符。 */
export function splitIds(value: string): string[] {
  return value.split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
}

/**
 * 台账里不存在的编号；自由文本不能冒充需求/反馈编号，否则可追溯性会被污染。
 * 关联可省略；只要填了编号，就必须能在当前项目台账中找到。
 */
export function unknownIds(value: string, known: readonly string[]): string[] {
  const existing = new Set(known)
  return splitIds(value).filter(id => !existing.has(id))
}

/** 方案审阅交给 Agent 的完整载荷；页面与单测共用同一份定义。 */
export function proposalTask(input: ProposalTaskInput): Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext> {
  const requirementIds = input.linkedRequirementIds || []
  const feedbackIds = input.linkedFeedbackIds || []
  const scope = requirementIds.length || feedbackIds.length
    ? [...requirementIds.map(id => `需求 ${id}`), ...feedbackIds.map(id => `反馈 ${id}`)].join('、')
    : '（未指定，按标题与描述定位）'
  const [objective, ...expected] = renderClientPrompt(developmentHandoffs.proposal.prompt, {
    scope,
    kindHint: input.kind ? `（页面初判：${KIND_LABELS[input.kind]}，可以推翻并说明理由）` : '',
  })
  return {
    preset: developmentHandoffs.proposal.preset,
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
    objective,
    expected,
  }
}
