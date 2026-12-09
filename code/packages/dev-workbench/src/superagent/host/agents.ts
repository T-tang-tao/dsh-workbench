import type { ReviewTargetKind } from '../shared/api.ts'
import type { AgentRecord } from './schema.ts'

/** Scoped to the confirmed testing automation development step. */
export const TEST_DEVELOPMENT_AGENT: AgentRecord = {
    agentId: 'agent-test-developer',
    name: '测试开发 Agent',
    description: '基于测试用例、接口、环境和测试数据编写自动化测试资产；不承担产品功能开发或正式测试授权',
    domain: 'testing',
    tags: ['testing', 'automation', 'test-data', 'assertions'],
    preset: 'dev-workbench',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  }

export const AGENT_SEEDS: AgentRecord[] = [
  {
    agentId: 'agent-orchestrator',
    name: '主控 Agent',
    description: '理解目标、创建与调度 Ticket、汇总结果并请求人工验收',
    domain: 'orchestration',
    tags: ['orchestration', 'planning', 'review'],
    preset: 'workbench-orchestrator',
    assignable: false,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-product',
    name: '产品/需求 Agent',
    description: '需求分析、验收标准与产品文档草稿',
    domain: 'product',
    tags: ['requirements', 'analysis', 'docs'],
    preset: 'requirement-engineer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-architect',
    name: '方案/架构 Agent',
    description: '技术方案、模块边界与实施计划',
    domain: 'architecture',
    tags: ['design', 'proposal', 'architecture'],
    preset: 'development-engineer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-developer',
    name: '开发 Agent',
    description: '按方案实现代码、补充单元测试并报告证据',
    domain: 'development',
    tags: ['development', 'implementation', 'code'],
    preset: 'development-engineer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-tester',
    name: '测试 Agent',
    description: '测试设计、用例与只读证据整理；不启动正式测试',
    domain: 'testing',
    tags: ['testing', 'cases', 'evidence'],
    preset: 'dev-workbench',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-requirement-reviewer',
    name: '需求审核 Agent',
    description: '独立审核需求文档与验收标准，输出结构化审核结论与问题清单',
    domain: 'review',
    tags: ['review', 'requirements'],
    preset: 'requirement-reviewer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-code-reviewer',
    name: '代码审核 Agent',
    description: '独立审核代码差异，检查功能、架构、安全与测试质量，输出结构化审核结论',
    domain: 'review',
    tags: ['review', 'code', 'quality', 'security'],
    preset: 'code-reviewer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
  {
    agentId: 'agent-uiux',
    name: 'UI/UX 设计工程师',
    description: '按 SuperAgent 的 UI 影响判定生成设计简报/UX/设计系统快照、隔离原型与 Mock，并产出开发交接',
    domain: 'product-ui-ux',
    tags: ['design', 'uiux', 'prototype'],
    preset: 'uiux-design-engineer',
    assignable: true,
    enabled: true,
    runtimeStatus: 'unknown',
  },
]

/** 审核目标由阶段决定：需求阶段审核需求，其余阶段审核代码。 */
export function reviewTargetFor(stage: string): 'requirement' | 'code' {
  return stage === 'requirements' ? 'requirement' : 'code'
}

/**
 * 步骤级审核目标：步骤显式指定时以步骤为准（delivery 的汇总审核是 integration），
 * 旧计划没有该字段时退回阶段推导，行为不变。
 */
export function stepReviewTarget(step: { stage: string; reviewTarget?: string }): ReviewTargetKind {
  const explicit = step.reviewTarget
  if (explicit === 'requirement' || explicit === 'code' || explicit === 'integration') return explicit
  return reviewTargetFor(step.stage)
}

export const REVIEWER_AGENT: Record<ReviewTargetKind, string> = {
  requirement: 'agent-requirement-reviewer',
  code: 'agent-code-reviewer',
  integration: 'agent-code-reviewer',
}

export const REVIEWER_PRESET: Record<'requirement' | 'code', string> = {
  requirement: 'requirement-reviewer',
  code: 'code-reviewer',
}

/** 计划步骤优先使用步骤指定 Agent；审核步骤固定使用对应审核 Agent 与 Preset。 */
export function pickAgentForStep(
  agents: AgentRecord[],
  step: { stage: string; role?: string; agentId?: string; reviewTarget?: string },
): AgentRecord | undefined {
  const enabled = agents.filter(agent => agent.enabled && agent.assignable && agent.agentId !== TEST_DEVELOPMENT_AGENT.agentId)
  if (step.role === 'review') {
    const target = stepReviewTarget(step)
    const preferred = REVIEWER_AGENT[target]
    const preset = REVIEWER_PRESET[target === 'requirement' ? 'requirement' : 'code']
    return enabled.find(agent => agent.agentId === preferred && agent.preset === preset)
  }
  if (step.agentId) {
    const explicit = enabled.find(agent => agent.agentId === step.agentId)
    if (explicit) return explicit
  }
  return pickAgent(agents, step.stage)
}

export const STAGE_AGENT: Record<string, string> = {
  analysis: 'agent-product',
  requirements: 'agent-product',
  design: 'agent-architect',
  development: 'agent-developer',
  testing: 'agent-tester',
  delivery: 'agent-developer',
}

export const STAGE_TAG: Record<string, string> = {
  analysis: 'analysis',
  requirements: 'requirements',
  design: 'design',
  development: 'development',
  testing: 'testing',
  delivery: 'implementation',
}

export function pickAgent(agents: AgentRecord[], stage: string, requested?: string): AgentRecord | undefined {
  const enabled = agents.filter(agent => agent.enabled && agent.assignable && agent.agentId !== TEST_DEVELOPMENT_AGENT.agentId)
  if (requested) return enabled.find(agent => agent.agentId === requested)
  const preferred = STAGE_AGENT[stage]
  const preferredAgent = enabled.find(agent => agent.agentId === preferred)
  if (preferredAgent) return preferredAgent
  const tag = STAGE_TAG[stage]
  return enabled.find(agent => agent.tags.includes(tag)) ?? enabled[0]
}
