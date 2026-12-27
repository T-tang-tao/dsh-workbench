import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import type { StageName, TaskWorkflow, TicketStatus, WorkflowNode } from '../shared/api.ts'
import { STAGE_LABEL, STAGE_ORDER, duration, failureText, relativeTime, statusClass, taskTypeLabel } from './labels.ts'
import { RECENT_MAX, clip } from './fold.ts'

/** 阶段轨道一段的状态色；与 labels.statusClass 的返回值同一套。 */
export type RailState = 'ok' | 'active' | 'warn' | 'bad' | 'muted'

export interface StageSegment {
  stage: StageName
  label: string
  /** 当前阶段（与 task.currentStage 一致）。 */
  current: boolean
  state: RailState
  /** 已完成 / 执行中 / 待验收 / 阻塞 / 未开始。 */
  stateLabel: string
  attempt: number
  artifacts: number
  durationMs?: number
  nodes: WorkflowNode[]
  /** 折叠成一行时的摘要，如「2 次派工 · 3 个产物 · 12m」。 */
  summary: string
}

const ACTIVE = ['IN_PROGRESS', 'RUNNING', 'STARTING']
const BLOCKED = ['BLOCKED', 'FAILED']
const REVIEW = ['REVIEW', 'NEEDS_REVIEW']
const DONE = ['PASSED', 'COMPLETED', 'IMPORTED']
const TERMINAL_TICKET = ['COMPLETED', 'FAILED', 'CANCELLED']

export function isTerminalTaskStatus(status: TicketStatus): boolean {
  return TERMINAL_TICKET.includes(status)
}

function stageNodes(task: TaskWorkflow, stage: StageName): WorkflowNode[] {
  return task.nodes.filter(node => node.kind !== 'orchestrator' && node.stage === stage)
}

function stageState(task: TaskWorkflow, stage: StageName, index: number, nodes: WorkflowNode[]): RailState {
  if (nodes.some(node => node.status === 'CANCELLED')) return 'bad'
  if (task.ticket.status === 'CANCELLED' && stage === task.currentStage) return 'bad'
  if (nodes.some(node => BLOCKED.includes(node.status))) return 'bad'
  if (nodes.some(node => ACTIVE.includes(node.status))) return 'active'
  if (nodes.some(node => REVIEW.includes(node.status))) return 'warn'
  if (nodes.some(node => DONE.includes(node.status))) return 'ok'
  if (stage === task.currentStage && task.ticket.status !== 'READY') return 'active'
  return index < task.progress.passed ? 'ok' : 'muted'
}

const RECORDED_STATE: Record<TaskWorkflow['ticket']['stages'][number]['status'], RailState> = {
  PENDING: 'muted', READY: 'muted', RUNNING: 'active', REVIEW: 'warn',
  PASSED: 'ok', FAILED: 'bad', SKIPPED: 'muted', CANCELLED: 'bad',
}

const STATE_LABEL: Record<RailState, string> = {
  ok: '已完成', active: '执行中', warn: '待验收', bad: '阻塞', muted: '未开始',
}

/**
 * 阶段轨道：6 段固定顺序，每段带状态色、尝试次数与产物数。
 * 只回答「走到哪、卡在哪」，不重复协作图的「谁在做」。
 */
export function buildStageRail(task: TaskWorkflow, plannedOnly = false): StageSegment[] {
  const savedStages = task.ticket.stages ?? []
  const stages = plannedOnly ? savedStages.map(item => item.name) : STAGE_ORDER
  return stages.map((stage, index) => {
    const nodes = stageNodes(task, stage)
    const savedStatus = savedStages.find(item => item.name === stage)?.status
    const recorded = plannedOnly ? savedStatus : undefined
    const paused = task.ticket.status === 'PAUSED' && stage === task.currentStage
    const projected = paused ? 'muted' : recorded ? RECORDED_STATE[recorded] : stageState(task, stage, index, nodes)
    const importedOnly = projected === 'ok' && nodes.length > 0 && nodes.every(node =>
      node.imported && node.status === 'IMPORTED' && !node.attempt && !(node.attempts?.length))
    const state = importedOnly ? 'muted' : projected
    const cancelled = task.ticket.status === 'CANCELLED' && stage === task.currentStage
      || nodes.some(node => node.status === 'CANCELLED')
    const attempt = nodes.reduce((max, node) => Math.max(max, node.attempt ?? 0), 0)
    const artifacts = nodes.reduce((sum, node) => sum + node.artifacts.length, 0)
    const durationMs = nodes.reduce((sum, node) => sum + (node.metrics?.durationMs ?? 0), 0)
    const parts = [
      attempt > 1 ? `${attempt} 次派工` : '',
      artifacts > 0 ? `${artifacts} 个${importedOnly ? '导入资产' : '产物'}` : '',
      durationMs > 0 ? duration(durationMs) : '',
    ].filter(Boolean)
    return {
      stage,
      label: STAGE_LABEL[stage],
      current: !isTerminalTaskStatus(task.ticket.status) && stage === task.currentStage,
      state,
      stateLabel: paused ? '已暂停' : recorded === 'SKIPPED' ? '已跳过' : cancelled || recorded === 'CANCELLED' ? '已取消' : importedOnly ? '历史导入' : savedStatus === 'READY' && state === 'muted' ? '待执行' : STATE_LABEL[state],
      attempt,
      artifacts,
      durationMs: durationMs > 0 ? durationMs : undefined,
      nodes,
      // 没有尝试/产物/耗时时留空：状态词已经在 stateLabel 里，重复一遍会变成「已完成 · 已完成」。
      summary: parts.join(' · '),
    }
  })
}

/**
 * 展开一段时只列真正跑过的节点：占位节点也有 roleLabel 与「0 消息 · 0 工具」，
 * 把它当执行记录会让空阶段看起来像跑过。
 */
export function activeNodes(nodes: WorkflowNode[]): WorkflowNode[] {
  return nodes.filter(node =>
    node.imported ||
    (node.metrics?.messages ?? 0) > 0 ||
    (node.metrics?.toolCalls ?? 0) > 0 ||
    node.artifacts.length > 0 ||
    Boolean(node.summary))
}

export interface RecentItem {
  tone: RailState
  /** 有事件时间时显示时钟，其它合并项没有时间。 */
  at?: string
  text: string
}

/**
 * 「最近发生」最多 3 条，按「先看起来卡住的、再等你动手的、最后一条事件」合并；
 * 不为了凑数重复同一句话。
 */
export function recentItems(task: TaskWorkflow): RecentItem[] {
  const items: RecentItem[] = []
  const seen = new Set<string>()
  const push = (tone: RailState, text: string, at?: string): void => {
    const value = clip(redactEvidenceText(text))
    if (!value || seen.has(value)) return
    seen.add(value)
    items.push({ tone, text: value, at })
  }

  if (task.ticket.blockedReason) push('bad', `阻塞：${failureText(task.ticket.blockedReason)}`)
  if (task.pendingApprovals > 0) push('warn', `${task.pendingApprovals} 项审批等你处理`)
  if (task.context.status === 'missing') push('bad', `缺少上下文：${task.context.missing.join('；') || '当前阶段需要已有需求或方案'}`)
  if (task.context.status === 'stale') push('warn', `上下文已过期：${task.context.stale.join('；')}`)
  if (task.nextAction.kind === 'wait' || task.nextAction.kind === 'none') {
    push('muted', `等待：${task.nextAction.detail ?? task.nextAction.label}`)
  }
  if (task.lastEvent) push(statusClass(task.lastEvent.type) as RailState, task.lastEvent.message, task.lastEvent.at)

  return items.slice(0, RECENT_MAX)
}

export type TaskGroupKey = 'ready' | 'review' | 'running' | 'blocked' | 'done'

/** 待办分组：先「等你动」再「跑着」再「卡住」最后「已结束」，已完成默认折叠。 */
export function taskGroup(status: TicketStatus): TaskGroupKey {
  if (status === 'READY') return 'ready'
  if (['REVIEW', 'PAUSED'].includes(status)) return 'review'
  if (['BLOCKED', 'FAILED'].includes(status)) return 'blocked'
  if (['COMPLETED', 'CANCELLED'].includes(status)) return 'done'
  return 'running'
}

export const TASK_GROUPS: { key: TaskGroupKey; label: string }[] = [
  { key: 'ready', label: '待启动' },
  { key: 'review', label: '待处理' },
  { key: 'running', label: '进行中' },
  { key: 'blocked', label: '阻塞' },
  { key: 'done', label: '已结束' },
]

/**
 * 任务卡固定三层：标题 / 类型 + 相对时间 / 下一步 + 阶段。
 * 类型与下一步是同一措辞时只出现一次，避免「分析验收 · 验收分析 · 分析」三连重复。
 */
export interface TaskCardView {
  ticketId: string
  title: string
  type: string
  /** 与 type 相同时省略，卡片不再重复同一句话。 */
  action?: string
  /** 动作已经带了阶段词（如「重试需求」）时省略，避免第三行出现两次「需求」。 */
  stage?: string
  updated: string
}

export function taskCardView(task: TaskWorkflow): TaskCardView {
  const type = taskTypeLabel(task)
  const raw = (task.nextAction.label ?? '').trim()
  const action = raw && !sameWording(raw, type) ? raw : undefined
  const stage = STAGE_LABEL[task.currentStage]
  // 第三行只承接一条信息：动作已经带上工作类型（「验收测试设计」）或阶段（「重试需求」）时，
  // 就不再追加一个会被读成第二层类型的阶段名。
  const lead = action ?? type
  const stageRedundant = !!action && (action.includes(type) || (!!stage && action.includes(stage)))
  return {
    ticketId: task.ticket.ticketId,
    title: task.ticket.title,
    type,
    action,
    stage: stage && !stageRedundant && !lead.includes(stage) ? stage : undefined,
    updated: relativeTime(task.ticket.updatedAt),
  }
}

/** 「分析验收」与「验收分析」是同一句话换了语序，卡片上不必出现两遍。 */
function sameWording(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  return a.length === b.length && [...a].sort().join('') === [...b].sort().join('')
}

export interface TaskGroupView {
  key: TaskGroupKey
  label: string
  items: TaskWorkflow[]
}

/** 搜索与分组是纯投影：看板只负责画，不再在组件里复制一份过滤逻辑。 */
export function visibleTaskGroups(tasks: TaskWorkflow[], query: string): TaskGroupView[] {
  const keyword = query.trim().toLowerCase()
  const matched = keyword
    ? tasks.filter(task => `${task.ticket.title} ${task.ticket.ticketId} ${task.ticket.goal} ${taskTypeLabel(task)}`.toLowerCase().includes(keyword))
    : tasks
  return TASK_GROUPS.map(group => ({
    key: group.key,
    label: group.label,
    items: matched.filter(task => taskGroup(task.ticket.status) === group.key),
  }))
}
