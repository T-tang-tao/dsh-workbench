import type { AgentExtensionSet, AgentView } from '../../../superagent/shared/api.js'

/** Team canvas projection: identity/roles/relationships only. No Ticket, run or extension data here. */
export type TeamGroupId = 'delivery' | 'review' | 'other'
export type TeamMemberTone = 'blue' | 'amber' | 'green' | 'gray' | 'purple'

export interface TeamMemberView {
  agent: AgentView
  agentId: string
  displayName: string
  group: TeamGroupId
  role: string
  description: string
  tags: string[]
  statusLabel: string
  statusTone: TeamMemberTone
  collaboration: readonly [string, string][]
  boundary: string
  extensions?: AgentExtensionSet
}

export interface TeamGroupView {
  id: TeamGroupId
  label: string
  note: string
  members: TeamMemberView[]
}

export interface TeamCanvasView {
  orchestrator?: TeamMemberView
  groups: TeamGroupView[]
}

const ORCHESTRATOR = 'agent-orchestrator'
const DELIVERY_ORDER = ['agent-product', 'agent-uiux', 'agent-architect', 'agent-developer', 'agent-tester'] as const
const REVIEW_ORDER = ['agent-requirement-reviewer', 'agent-code-reviewer'] as const

const ROLE_COPY: Record<string, string> = {
  [ORCHESTRATOR]: '编排 · 分派 · UI 影响判定 · 汇总 · 请求验收',
  'agent-product': '需求分析 · 验收标准 · 产品文档',
  'agent-architect': '技术方案 · 模块边界 · 实施计划',
  'agent-developer': '实现代码 · 单测 · 报告证据',
  'agent-tester': '测试设计 · 用例 · 只读证据',
  'agent-requirement-reviewer': '独立审核需求与 AC · 只读',
  'agent-code-reviewer': '独立审核代码差异 · 只读',
  'agent-uiux': '按 UI 影响判定设计 · 原型 · 基线',
}

const BOUNDARY: Record<string, string> = {
  [ORCHESTRATOR]: '不可自动推送或合并；不替代人工验收；失败不会把 Ticket 状态改写成完成。',
  'agent-product': '不直接改 active 需求正文；需求保存与启用仍走 Workbench 需求版本服务与人工确认。',
  'agent-architect': '方案不替代代码评审；涉及 UI 影响时先请 UI/UX 判定。',
  'agent-developer': '不可自动推送或合并；交付需代码审核与人工验收。',
  'agent-tester': '不启动正式测试；用例通过不等于质量通过，正式执行仍由人工门禁。',
  'agent-requirement-reviewer': '只读；不改 Ticket 状态、不替人工确认需求；审核通过不等于验收通过。',
  'agent-code-reviewer': '只读；不改代码、不替人工验收；审核通过不等于交付完成。',
  'agent-uiux': '不直接改生产代码；设计基线必须经人工批准，原型与 Mock 不冒充已交付页面。SuperAgent 判定为 none 时不派发 UI/UX。',
}

const COLLAB: Record<string, readonly [string, string][]> = {
  [ORCHESTRATOR]: [
    ['派发给', '5 交付链（含条件 UI/UX） · 2 独立审核'],
    ['UI 影响', '需求后判定 none / minor / major / new；none 不派 UI'],
    ['收回', '阶段结果 · 审核结论 · 证据'],
    ['请求验收', '人工门禁（不在团队画布）'],
    ['不直接做', '写代码 · 正式测试 · 验收'],
  ],
  'agent-product': [
    ['上游', 'SuperAgent 派发目标与范围'],
    ['独立审核', '需求审核 Agent（只读）'],
    ['下游', 'UI 影响判定：需要 UI 则先交 UI/UX，否则交方案/架构'],
    ['汇总', 'SuperAgent'],
  ],
  'agent-architect': [
    ['上游', '产品/需求 Agent 的 AC 与范围'],
    ['下游', '开发 Agent 按计划实现'],
    ['上游', '产品/需求；需要 UI 时接已批准设计基线'],
    ['条件', 'SuperAgent 判定需要 UI 时才进入设计'],
    ['汇总', 'SuperAgent'],
  ],
  'agent-developer': [
    ['上游', '方案/架构 Agent 给出实施计划'],
    ['独立审核', '代码审核 Agent（只读）'],
    ['下游', '测试 Agent 接续用例与证据'],
    ['汇总', 'SuperAgent'],
  ],
  'agent-tester': [
    ['上游', '开发 Agent 的变更与证据'],
    ['独立审核', '代码审核 Agent（只读）'],
    ['人工', '正式测试由人工启动'],
    ['汇总', 'SuperAgent'],
  ],
  'agent-requirement-reviewer': [
    ['审核对象', '产品/需求 Agent'],
    ['输出', 'PASS / NEEDS_FIX / BLOCKED'],
    ['汇总', 'SuperAgent'],
    ['不参与', '建单、分派、写需求正文'],
  ],
  'agent-code-reviewer': [
    ['审核对象', '开发 Agent'],
    ['输出', 'PASS / NEEDS_FIX / BLOCKED'],
    ['返工', 'NEEDS_FIX 回到开发 Agent'],
    ['汇总', 'SuperAgent'],
  ],
  'agent-uiux': [
    ['触发', '需求完成后由 SuperAgent 判定 UI 影响'],
    ['需要时', '产出设计简报 / 原型 / 基线，等待人工批准'],
    ['交接', '批准基线交给方案/架构与开发'],
    ['不直接做', '写生产代码 / 自批基线'],
  ],
}

export function displayAgentName(agent: Pick<AgentView, 'agentId' | 'name'>): string {
  return agent.agentId === ORCHESTRATOR ? 'SuperAgent' : agent.name
}

function groupOf(agent: AgentView): TeamGroupId {
  if (agent.agentId === ORCHESTRATOR) return 'other'
  if ((DELIVERY_ORDER as readonly string[]).includes(agent.agentId)) return 'delivery'
  if ((REVIEW_ORDER as readonly string[]).includes(agent.agentId)) return 'review'
  return 'other'
}

function statusOf(agent: AgentView): { label: string; tone: TeamMemberTone } {
  if (!agent.enabled) return { label: '已停用', tone: 'gray' }
  if (agent.agentId === ORCHESTRATOR) return { label: '不可派发', tone: 'gray' }
  if ((REVIEW_ORDER as readonly string[]).includes(agent.agentId)) return { label: '独立审核', tone: 'amber' }
  if (agent.agentId === 'agent-uiux') return { label: '条件派发', tone: 'purple' }
  if (agent.assignable) return { label: '可派发', tone: 'green' }
  return { label: '不可派发', tone: 'gray' }
}

export function teamMemberOf(agent: AgentView, group: TeamGroupId, extensions?: AgentExtensionSet): TeamMemberView {
  const status = statusOf(agent)
  return {
    agent,
    agentId: agent.agentId,
    displayName: displayAgentName(agent),
    group,
    role: ROLE_COPY[agent.agentId] ?? agent.description,
    description: agent.agentId === 'agent-uiux'
      ? '按 SuperAgent 的 UI 影响判定执行设计：需要时产出设计简报、原型与基线；判定为 none 时不派发。'
      : agent.description,
    tags: agent.tags.slice(0, 3),
    statusLabel: status.label,
    statusTone: status.tone,
    collaboration: COLLAB[agent.agentId] ?? [],
    boundary: BOUNDARY[agent.agentId] ?? '资源状态与匹配需由 Host 提供；页面不推断。',
    ...(extensions ? { extensions } : {}),
  }
}

function ordered(agents: readonly AgentView[], ids: readonly string[]): AgentView[] {
  const byId = new Map(agents.map(agent => [agent.agentId, agent]))
  return ids.map(id => byId.get(id)).filter((agent): agent is AgentView => Boolean(agent))
}

export function teamCanvasView(agents: readonly AgentView[], extensionSets: readonly AgentExtensionSet[] = []): TeamCanvasView {
  const orchestratorAgent = agents.find(agent => agent.agentId === ORCHESTRATOR)
  const byAgent = new Map(extensionSets.map(item => [item.agentId, item]))
  const delivery = ordered(agents, DELIVERY_ORDER).map(agent => teamMemberOf(agent, 'delivery', byAgent.get(agent.agentId)))
  const review = ordered(agents, REVIEW_ORDER).map(agent => teamMemberOf(agent, 'review', byAgent.get(agent.agentId)))
  const known = new Set<string>([ORCHESTRATOR, ...DELIVERY_ORDER, ...REVIEW_ORDER])
  const other = agents.filter(agent => !known.has(agent.agentId)).map(agent => teamMemberOf(agent, 'other'))
  const groups: TeamGroupView[] = [
    { id: 'delivery', label: '交付链', note: '按阶段推进 · UI 由 SuperAgent 判定后条件插入', members: delivery },
    { id: 'review', label: '独立审核', note: '只读', members: review },
  ]
  if (other.length) groups.push({ id: 'other', label: '其他成员', note: '未分组', members: other })
  return {
    orchestrator: orchestratorAgent ? teamMemberOf(orchestratorAgent, 'other', byAgent.get(orchestratorAgent.agentId)) : undefined,
    groups,
  }
}
