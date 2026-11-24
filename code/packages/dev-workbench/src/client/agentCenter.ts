import type {
  AgentView, CapabilityAvailability, CapabilityHealth, CapabilityType, CapabilityView, ProjectConventions,
  PromptSection, PromptSections, PromptStateView, SavePromptsInput,
} from '../shared/api.js'
import { POLICY_REVIEW_MODES, reviewAgent } from '../superagent/client/policy.js'

export { RUNTIME_STATUS_LABEL } from '../superagent/client/policy.js'

export type { AgentCenterBoard, AgentCenterService, AgentCenterTeam } from '../superagent/client/agentCenter.js'

/**
 * Agent 中心的只读投影。
 *
 * 页面只做展示与筛选，所有判定（四桶归属、分组顺序、约定齐备性、Reviewer 绑定、提示词段落）
 * 都在这里用纯函数表达，便于单测；不读全局状态、不发请求、不写任何数据。
 */

/* ---------- 词表：与 Host 枚举一一对应，未知值原样显示 ---------- */

export const CAPABILITY_TYPE_LABEL: Record<CapabilityType, string> = {
  agent: 'Agent',
  tool: '工具',
  test_engine: '测试引擎',
  git_executor: 'Git 执行器',
  command_executor: '命令执行器',
  human: '人',
  external_service: '外部服务',
}

export const CAPABILITY_GROUP_LABEL = {
  agent: 'Agent',
  tool: '工具',
  test_engine: '测试引擎',
  other: '其他',
} as const

export type CapabilityGroupKey = keyof typeof CAPABILITY_GROUP_LABEL

export const AVAILABILITY_LABEL: Record<CapabilityAvailability, string> = {
  available: '可用',
  unavailable: '不可用',
  unknown: '未知',
}

export const HEALTH_LABEL: Record<CapabilityHealth, string> = {
  healthy: '健康',
  degraded: '降级',
  unhealthy: '不健康',
  unknown: '未知',
}

/** 来源（owner）是 Host 侧字符串；已知值翻译，未知值原样显示。 */
export const OWNER_LABEL: Record<string, string> = {
  superagent: 'SuperAgent',
  'test-workbench': '工作台工具',
  'python-runtime': 'Python Runtime',
}

export const PROMPT_SOURCE_LABEL: Record<'default' | 'panel' | 'tool', string> = {
  default: '内置默认',
  panel: '看板',
  tool: '工具',
}

export const PROMPT_SECTION_LABEL: Record<PromptSection, string> = {
  communication: '沟通方式',
  ticketScope: 'Ticket 范围',
  delivery: '交付要求',
}

export const PROMPT_SECTION_MAX = 4000
export const PROMPT_HISTORY_LIMIT = 3

export function ownerLabel(owner: string): string { return OWNER_LABEL[owner] || owner || '未知来源' }

export function typeLabel(type: string): string {
  return CAPABILITY_TYPE_LABEL[type as CapabilityType] || type || '未知类型'
}

/* ---------- 能力目录：四桶互斥 + 分组 + 筛选 ---------- */

export type CapabilityBucket = 'available' | 'attention' | 'unknown'

/**
 * 四桶口径（互斥，求和等于总数）：不可用或降级/不健康 → 需要关注；其余可用性/健康未知 → 状态未知；
 * 其余 → 可用。优先级固定，保证同一能力只计入一桶。
 */
export function capabilityBucket(item: Pick<CapabilityView, 'availability' | 'health'>): CapabilityBucket {
  if (item.availability === 'unavailable' || item.health === 'degraded' || item.health === 'unhealthy') return 'attention'
  if (item.availability === 'unknown' || item.health === 'unknown') return 'unknown'
  return 'available'
}

export interface CapabilityBuckets {
  total: number
  available: number
  attention: number
  unknown: number
}

export function summarizeCapabilities(list: readonly CapabilityView[]): CapabilityBuckets {
  const buckets: CapabilityBuckets = { total: list.length, available: 0, attention: 0, unknown: 0 }
  for (const item of list) buckets[capabilityBucket(item)] += 1
  return buckets
}

export function capabilityGroup(type: string): CapabilityGroupKey {
  return type === 'agent' || type === 'tool' || type === 'test_engine' ? type : 'other'
}

const GROUP_ORDER: readonly CapabilityGroupKey[] = ['agent', 'tool', 'test_engine', 'other']

export interface CapabilityGroup {
  key: CapabilityGroupKey
  label: string
  items: CapabilityView[]
}

/** 组顺序固定；空组不渲染。组内保持 Host 的 capabilityId 排序，不重排。 */
export function groupCapabilities(list: readonly CapabilityView[]): CapabilityGroup[] {
  return GROUP_ORDER
    .map(key => ({ key, label: CAPABILITY_GROUP_LABEL[key], items: list.filter(item => capabilityGroup(item.type) === key) }))
    .filter(group => group.items.length > 0)
}

export interface CapabilityFilter {
  query: string
  type: string
  availability: string
  health: string
  owner: string
}

export const EMPTY_CAPABILITY_FILTER: CapabilityFilter = { query: '', type: '', availability: '', health: '', owner: '' }

function matchesQuery(item: CapabilityView, query: string): boolean {
  const text = query.trim().toLowerCase()
  if (!text) return true
  return [item.name, item.capabilityId, item.description, ...item.supportedTasks]
    .some(value => value?.toLowerCase().includes(text))
}

/** 多条件 AND；空条件表示不筛选。未知枚举值按原值精确匹配，不做静默丢弃。 */
export function filterCapabilities(list: readonly CapabilityView[], filter: CapabilityFilter): CapabilityView[] {
  return list.filter(item => (
    matchesQuery(item, filter.query)
    && (!filter.type || item.type === filter.type)
    && (!filter.availability || item.availability === filter.availability)
    && (!filter.health || item.health === filter.health)
    && (!filter.owner || item.owner === filter.owner)
  ))
}

export function capabilityOwners(list: readonly CapabilityView[]): string[] {
  return [...new Set(list.map(item => item.owner).filter(Boolean))].sort()
}

export function capabilityTypes(list: readonly CapabilityView[]): CapabilityType[] {
  return [...new Set(list.map(item => item.type))].sort()
}

/** Agent 能力的「可派发」由 Host 写进 requiredPermissions；没有该语义时返回 undefined，不显示徽标。 */
export function assignableOf(item: CapabilityView): boolean | undefined {
  return item.type === 'agent' ? item.requiredPermissions.includes('session:create') : undefined
}

/* ---------- 团队与规则 ---------- */

export interface TeamCounts {
  members: number
  assignable: number
  busy: number
}

export function teamCounts(agents: readonly AgentView[]): TeamCounts {
  const enabled = agents.filter(agent => agent.enabled)
  return {
    members: agents.length,
    assignable: enabled.filter(agent => agent.assignable).length,
    busy: enabled.filter(agent => agent.runtimeStatus === 'busy').length,
  }
}

export interface ReviewerBinding {
  key: string
  label: string
  agentId: string
  preset: string
  name?: string
  bound: boolean
}

/** 审核模式的固定 Reviewer 绑定：按 agentId + preset + enabled + assignable 判定，不把静态常量当成已绑定。 */
export function reviewerBindings(agents: readonly AgentView[]): ReviewerBinding[] {
  return POLICY_REVIEW_MODES.map(item => {
    const agent = reviewAgent(item, [...agents])
    return {
      key: item.key,
      label: item.label,
      agentId: item.agentId,
      preset: item.preset,
      ...(agent ? { name: agent.name } : {}),
      bound: Boolean(agent),
    }
  })
}

export interface ConventionRow {
  path: string
  present: boolean
}

/** 项目约定三件套：`conventions` 缺省时返回 undefined（页面写「未检查」，不得当成齐备）。 */
export function conventionRows(conventions: ProjectConventions | undefined): ConventionRow[] | undefined {
  if (!conventions) return undefined
  const present = new Set(conventions.present)
  return conventions.checked.map(path => ({ path, present: present.has(path) }))
}

/* ---------- 团队提示词 ---------- */

export interface PromptSectionRow {
  key: PromptSection
  label: string
  text: string
}

export function promptSectionRows(sections: PromptSections | undefined): PromptSectionRow[] {
  const value = sections ?? { communication: '', ticketScope: '', delivery: '' }
  return (Object.keys(PROMPT_SECTION_LABEL) as PromptSection[]).map(key => ({
    key,
    label: PROMPT_SECTION_LABEL[key],
    text: value[key] ?? '',
  }))
}

/** 历史按 revision 倒序，只列最近几个；旧版本只读。 */
export function promptHistoryRows(state: PromptStateView | undefined, limit = PROMPT_HISTORY_LIMIT): PromptStateView['history'] {
  if (!state) return []
  return [...state.history].sort((left, right) => right.revision - left.revision).slice(0, limit)
}

/** 三段中第一段超出上限时的可读原因；空段允许。 */
export function promptLengthError(sections: PromptSections): string | undefined {
  for (const row of promptSectionRows(sections)) {
    if (row.text.length > PROMPT_SECTION_MAX) return `${row.label}超过 ${PROMPT_SECTION_MAX} 字符（${row.text.length}）`
  }
  return undefined
}

export interface PromptSavePlan {
  input: SavePromptsInput
  dirty: boolean
}

/** 保存载荷：`baseRevision` 取当前版本，任何一段变化即为脏；来源固定 panel。 */
export function promptSavePlan(draft: PromptSections, current: PromptStateView | undefined): PromptSavePlan {
  const base = current?.current.sections
  const dirty = !base || (Object.keys(PROMPT_SECTION_LABEL) as PromptSection[]).some(key => (base[key] ?? '') !== (draft[key] ?? ''))
  return { input: { baseRevision: current?.current.revision, sections: draft, source: 'panel' }, dirty }
}
