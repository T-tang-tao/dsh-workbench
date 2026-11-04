import type { StageName, TaskWorkflow, WorkflowNode } from '../shared/api.ts'
import { STAGE_LABEL, STAGE_ORDER, duration, statusClass } from './labels.ts'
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
  /** 折叠成一行时的摘要，如「2 次尝试 · 3 个产物 · 12m」。 */
  summary: string
}

const ACTIVE = ['IN_PROGRESS', 'RUNNING', 'STARTING']
const BLOCKED = ['BLOCKED', 'FAILED']
const REVIEW = ['REVIEW', 'NEEDS_REVIEW']
const DONE = ['PASSED', 'COMPLETED', 'IMPORTED']

function stageNodes(task: TaskWorkflow, stage: StageName): WorkflowNode[] {
  return task.nodes.filter(node => node.kind !== 'orchestrator' && node.stage === stage)
}

function stageState(task: TaskWorkflow, stage: StageName, index: number, nodes: WorkflowNode[]): RailState {
  if (nodes.some(node => BLOCKED.includes(node.status))) return 'bad'
  if (nodes.some(node => ACTIVE.includes(node.status))) return 'active'
  if (nodes.some(node => REVIEW.includes(node.status))) return 'warn'
  if (nodes.some(node => DONE.includes(node.status))) return 'ok'
  if (stage === task.currentStage) return 'active'
  return index < task.progress.passed ? 'ok' : 'muted'
}

const STATE_LABEL: Record<RailState, string> = {
  ok: '已完成', active: '执行中', warn: '待验收', bad: '阻塞', muted: '未开始',
}

/**
 * 阶段轨道：6 段固定顺序，每段带状态色、尝试次数与产物数。
 * 只回答「走到哪、卡在哪」，不重复协作图的「谁在做」。
 */
export function buildStageRail(task: TaskWorkflow): StageSegment[] {
  return STAGE_ORDER.map((stage, index) => {
    const nodes = stageNodes(task, stage)
    const state = stageState(task, stage, index, nodes)
    const attempt = nodes.reduce((max, node) => Math.max(max, node.attempt ?? 0), 0)
    const artifacts = nodes.reduce((sum, node) => sum + node.artifacts.length, 0)
    const durationMs = nodes.reduce((sum, node) => sum + (node.metrics?.durationMs ?? 0), 0)
    const parts = [
      attempt > 1 ? `第 ${attempt} 次尝试` : '',
      artifacts > 0 ? `${artifacts} 个产物` : '',
      durationMs > 0 ? duration(durationMs) : '',
    ].filter(Boolean)
    return {
      stage,
      label: STAGE_LABEL[stage],
      current: stage === task.currentStage,
      state,
      stateLabel: STATE_LABEL[state],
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
    const value = clip(text)
    if (!value || seen.has(value)) return
    seen.add(value)
    items.push({ tone, text: value, at })
  }

  if (task.ticket.blockedReason) push('bad', `阻塞：${task.ticket.blockedReason}`)
  if (task.pendingApprovals > 0) push('warn', `${task.pendingApprovals} 项审批等你处理`)
  if (task.context.status === 'missing') push('bad', `缺少上下文：${task.context.missing.join('；') || '当前阶段需要已有需求或方案'}`)
  if (task.context.status === 'stale') push('warn', `上下文已过期：${task.context.stale.join('；')}`)
  if (task.nextAction.kind === 'wait' || task.nextAction.kind === 'none') {
    push('muted', `等待：${task.nextAction.detail ?? task.nextAction.label}`)
  }
  if (task.lastEvent) push(statusClass(task.lastEvent.type) as RailState, task.lastEvent.message, task.lastEvent.at)

  return items.slice(0, RECENT_MAX)
}
