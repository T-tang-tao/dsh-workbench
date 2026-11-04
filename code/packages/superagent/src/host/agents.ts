import type { AgentRecord } from './schema.ts'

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
]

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
  const enabled = agents.filter(agent => agent.enabled && agent.assignable)
  if (requested) return enabled.find(agent => agent.agentId === requested)
  const preferred = STAGE_AGENT[stage]
  const preferredAgent = enabled.find(agent => agent.agentId === preferred)
  if (preferredAgent) return preferredAgent
  const tag = STAGE_TAG[stage]
  return enabled.find(agent => agent.tags.includes(tag)) ?? enabled[0]
}
