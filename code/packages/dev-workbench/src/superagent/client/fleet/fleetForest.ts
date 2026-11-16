/**
 * Fleet 编队视图的数据整形层。
 *
 * 只把 TaskWorkflow + TicketDetailView 重排成界面要的形状：谱系森林、协作任务、
 * 泳道时间点、事件流。全部是只读派生，不读 DSH 会话日志、不加远程方法、不改 schema，
 * 也不碰 token / 成本 / 上下文计量（那些是后续「统计」阶段的事）。
 */
import type {
  StageName, TaskWorkflow, TicketDetailView, WorkflowEdge, WorkflowNode,
} from '../../shared/api.ts'
import type { SuperagentStore } from '../store.ts'
import type { SuperagentServices } from '../session.ts'
import type { FleetFocus } from './focus.ts'
import { PLAN_STATUS_LABEL, STAGE_ORDER, statusClass } from '../labels.ts'
import { clip } from '../fold.ts'

/* ---------- §13 渐进加载与布局常量（集中一处，组件不各自拍数字） ---------- */
export const LANE_HEIGHT = 68
export const TASK_LANE_HEIGHT = 40
export const POINT_PITCH = 32
export const GRAPH_OVERSCAN = 320
export const WORK_SEGMENT_MAX = 10
export const EVENT_VIRTUALIZE_AT = 60
export const MESSAGES_MAX = 80
export const MESSAGE_TEXT_MAX = 400
export const PROMPT_TEXT_MAX = 1600
export const REPLY_TEXT_MAX = 300
export const DETAIL_CONCURRENCY = 4
export const DETAIL_REFRESH_MS = 750

/** §12 看板内布局切换：enhanced 是编队交互，compact 回退原生扇形 WorkflowTree。 */

/** §15 子视图统一 props：数据只来自 TaskWorkflow + store.snapshot().detail。 */
export interface FleetProps {
  task: TaskWorkflow
  store: SuperagentStore
  services: SuperagentServices
  selectedNodeId: string | null
  /** 选中节点的显式聚焦映射（见 focus.ts）；由看板统一换算，各面板共用同一份。 */
  focus?: FleetFocus
  onFocus: (id: string | null) => void
  onOpenConversation?: (sessionId: string) => void
  onOpenRecord?: () => void
  onProvide?: () => void
  onOpenTaskConversation?: () => void
}

export function fleetDetail(store: SuperagentStore): TicketDetailView | undefined {
  return store.snapshot().detail
}

/** 与主工作树 WorkflowTree 的 executed 判定一致：只回答「谁真的在做、做到哪」。 */
export function nodeHasRecord(node: WorkflowNode): boolean {
  return node.imported
    || Boolean(node.sessionId)
    || ['IN_PROGRESS', 'RUNNING', 'REVIEW', 'BLOCKED', 'FAILED', 'PASSED', 'COMPLETED'].includes(node.status)
    || (node.attempt ?? 0) > 0
    || (node.metrics?.messages ?? 0) > 0
}

/**
 * 只有阶段仍处于 RUNNING / REVIEW 时才把最近一次异角色 Assignment 标成「当前」。
 * 终态节点可以保留历史审核记录，但不能继续显示「当前：审核」。
 */
export function currentActorLabel(node: WorkflowNode): string | undefined {
  const last = node.attempts?.at(-1)
  if (!last || (node.status !== 'RUNNING' && node.status !== 'REVIEW')) return undefined
  if (last.roleLabel === node.roleLabel) return undefined
  return `${last.roleLabel} · ${last.agentName ?? last.agentId}`
}

/* ---------- §7 Agent 谱系森林 ---------- */

/** 血缘连线只用现有 --sa-* 色值，不新造颜色。 */
const FAMILY_HUES = ['var(--sa-accent)', 'var(--sa-ok)', 'var(--sa-warn)', 'var(--sa-line-strong)']

export interface FleetNode {
  nodeId: string
  node: WorkflowNode
  depth: number
  parentId: string | null
  children: FleetNode[]
  familyHue: string
  edgeKind?: WorkflowEdge['kind']
  edgeLabel?: string
  /** 该节点的重试记录文案；重试不生成第二张卡，只在原卡上标记。 */
  retryLabels: string[]
  hasReport: boolean
  live: boolean
  imported: boolean
  next: boolean
}

export interface FleetForest {
  roots: FleetNode[]
  flat: FleetNode[]
  byId: Map<string, FleetNode>
  levels: FleetNode[][]
}

/** 与 WorkflowTree.nextStageNode 同判定，隔离在整形层避免和 BoardPanel 循环引用。 */
function nextStageNodeId(task: TaskWorkflow): string | undefined {
  const kind = task.nextAction.kind
  if (kind === 'none' || kind === 'wait') return undefined
  return task.nodes.find(node => node.kind !== 'orchestrator'
    && !node.imported
    && node.stage === task.currentStage
    && !['PASSED', 'CANCELLED'].includes(node.status))?.nodeId
}

/**
 * 把 buildTaskWorkflow() 的边重排成谱系树：
 * - dispatch / import 边定父子（真实数据是 orchestrator → stage → stage 链）；
 * - retry 自环不生成新卡，只作为原节点的重试标记，避免同一阶段出现两张「执行中」；
 * - report 只作标记，不改层级；
 * - 按 STAGE_ORDER 排兄弟顺序，levels 供窄面板折成整齐行。
 */
export function buildFleetForest(task: TaskWorkflow): FleetForest {
  const orchestrator = task.nodes.find(node => node.kind === 'orchestrator')
  const stageNodes = task.nodes.filter(node => node.kind !== 'orchestrator')
  const parentEdge = new Map<string, WorkflowEdge>()
  for (const edge of task.edges) {
    if ((edge.kind === 'dispatch' || edge.kind === 'import') && !parentEdge.has(edge.to)) {
      parentEdge.set(edge.to, edge)
    }
  }
  const reportSources = new Set(task.edges.filter(edge => edge.kind === 'report').map(edge => edge.from))
  const retryEdges = task.edges.filter(edge => edge.kind === 'retry')
  const nextId = nextStageNodeId(task)

  const byId = new Map<string, FleetNode>()
  const all: FleetNode[] = []

  const make = (node: WorkflowNode, parentId: string | null, edge?: WorkflowEdge): FleetNode => ({
    nodeId: node.nodeId,
    node,
    depth: 0,
    parentId,
    children: [],
    familyHue: FAMILY_HUES[0],
    edgeKind: edge?.kind,
    edgeLabel: edge?.label,
    retryLabels: [],
    hasReport: reportSources.has(node.nodeId),
    live: statusClass(node.status) === 'active',
    imported: Boolean(node.imported),
    next: node.nodeId === nextId,
  })

  if (orchestrator) {
    const root = make(orchestrator, null)
    all.push(root)
    byId.set(root.nodeId, root)
  }
  for (const node of stageNodes) {
    const edge = parentEdge.get(node.nodeId)
    const parentId = edge?.from ?? (orchestrator ? 'orchestrator' : null)
    const item = make(node, parentId, edge)
    all.push(item)
    byId.set(item.nodeId, item)
  }
  for (const edge of retryEdges) {
    const source = byId.get(edge.from)
    if (!source) continue
    source.retryLabels.push(clip(edge.label ?? '重试', 60))
  }

  const depthCache = new Map<string, number>()
  const depthOf = (id: string, guard = new Set<string>()): number => {
    const cached = depthCache.get(id)
    if (cached !== undefined) return cached
    if (guard.has(id)) return 0
    guard.add(id)
    const item = byId.get(id)
    const value = item?.parentId && byId.has(item.parentId) ? 1 + depthOf(item.parentId, guard) : 0
    depthCache.set(id, value)
    return value
  }

  const stageIndex = (item: FleetNode): number => {
    const index = item.node.stage ? STAGE_ORDER.indexOf(item.node.stage) : -1
    return index < 0 ? 99 : index
  }
  const sortChildren = (list: FleetNode[]): void => {
    list.sort((a, b) => stageIndex(a) - stageIndex(b) || a.nodeId.localeCompare(b.nodeId))
  }

  for (const item of all) {
    item.depth = depthOf(item.nodeId)
    item.familyHue = FAMILY_HUES[item.depth % FAMILY_HUES.length]
    if (item.parentId && byId.has(item.parentId)) byId.get(item.parentId)!.children.push(item)
  }
  for (const item of all) sortChildren(item.children)

  const roots = all.filter(item => !item.parentId || !byId.has(item.parentId))
  sortChildren(roots)
  const flat: FleetNode[] = []
  const seen = new Set<string>()
  const visit = (item: FleetNode): void => {
    if (seen.has(item.nodeId)) return
    seen.add(item.nodeId)
    flat.push(item)
    for (const child of item.children) visit(child)
  }
  for (const root of roots) visit(root)
  for (const item of all) if (!seen.has(item.nodeId)) visit(item)

  const maxDepth = flat.reduce((max, item) => Math.max(max, item.depth), 0)
  const levels: FleetNode[][] = Array.from({ length: maxDepth + 1 }, () => [])
  for (const item of flat) levels[item.depth]?.push(item)

  return { roots, flat, byId, levels }
}

/** hover / 选中时点亮自身 + 整条父链 + 全部后代。 */
export function neighborhoodOf(forest: FleetForest, id: string | null): Set<string> {
  const set = new Set<string>()
  if (!id) return set
  let current = forest.byId.get(id)
  while (current) {
    set.add(current.nodeId)
    current = current.parentId ? forest.byId.get(current.parentId) : undefined
  }
  const walk = (node: FleetNode): void => {
    for (const child of node.children) { set.add(child.nodeId); walk(child) }
  }
  const start = forest.byId.get(id)
  if (start) walk(start)
  return set
}

/* ---------- §9 协作任务 Kanban ---------- */

export type WorkStatus = 'in_progress' | 'pending' | 'completed'

export interface FleetWorkItem {
  id: string
  subject: string
  description: string
  status: WorkStatus
  statusLabel: string
  ownerId?: string
  ownerName?: string
  blockedBy: string[]
  writeScopes: string[]
  warnings: string[]
  ready: boolean
  kind: 'ticket' | 'plan' | 'agent'
  stage?: StageName
  finalReport?: string
}

function workStatusOf(status: string | undefined): WorkStatus {
  if (!status) return 'pending'
  const tone = statusClass(status)
  if (tone === 'ok') return 'completed'
  if (tone === 'active' || tone === 'warn') return 'in_progress'
  return 'pending'
}

/** 卡模型对齐 FleetTeamTask：字段从 TicketView / PlanStep / detail 就地映射，不实现写范围校验。 */
export function buildFleetWorkItems(task: TaskWorkflow, detail?: TicketDetailView): FleetWorkItem[] {
  const items: FleetWorkItem[] = []
  const agentName = new Map<string, string>()
  for (const node of task.nodes) if (node.agentId) agentName.set(node.agentId, node.agentName ?? node.roleLabel)
  const finalReport = detail?.reports.at(-1)?.summary

  items.push({
    id: task.ticket.ticketId,
    subject: task.ticket.title,
    description: task.ticket.goal,
    status: workStatusOf(task.ticket.status),
    statusLabel: '任务',
    ownerId: 'orchestrator',
    ownerName: '主控 Agent',
    blockedBy: task.ticket.dependsOn ?? [],
    writeScopes: (detail?.deliverables ?? []).slice(0, 4).map(item => item.name),
    warnings: [],
    ready: false,
    kind: 'ticket',
    finalReport: finalReport ? clip(finalReport, REPLY_TEXT_MAX) : undefined,
  })

  for (const step of task.ticket.plan ?? []) {
    const status = step.status
    items.push({
      id: step.id,
      subject: step.title,
      description: step.instruction,
      status: workStatusOf(status),
      statusLabel: PLAN_STATUS_LABEL[status ?? ''] ?? (status ?? '未开始'),
      ownerId: step.agentId,
      ownerName: agentName.get(step.agentId) ?? step.agentId,
      blockedBy: step.dependsOn ?? [],
      writeScopes: step.instruction ? [clip(step.instruction, 60)] : [],
      warnings: [],
      ready: (status ?? 'PENDING') === 'PENDING' && (step.dependsOn ?? []).length === 0,
      kind: 'plan',
      stage: step.stage,
    })
  }
  return items
}

/** 聚焦任务时沿 blockedBy 做 BFS，点亮整条前置依赖链。 */
export function pulseDependencyChainOf(items: FleetWorkItem[], id: string | null): Set<string> {
  const set = new Set<string>()
  if (!id) return set
  const byId = new Map<string, FleetWorkItem>(items.map(item => [item.id, item] as [string, FleetWorkItem]))
  const queue = [id]
  while (queue.length > 0) {
    const key = queue.shift()!
    if (set.has(key)) continue
    set.add(key)
    for (const dep of byId.get(key)?.blockedBy ?? []) queue.push(dep)
  }
  return set
}

export interface FleetWorkGroup {
  ownerId: string
  ownerName: string
  items: FleetWorkItem[]
}

/** 按 owner 分组，未认领置底。 */
export function pulseWorkGroupsOf(items: FleetWorkItem[]): FleetWorkGroup[] {
  const groups = new Map<string, FleetWorkGroup>()
  for (const item of items) {
    const key = item.ownerId ?? ''
    let group = groups.get(key)
    if (!group) {
      group = { ownerId: key, ownerName: item.ownerName ?? '未认领', items: [] }
      groups.set(key, group)
    }
    group.items.push(item)
  }
  const list = [...groups.values()]
  list.sort((a, b) =>
    (a.ownerId === '' ? 1 : 0) - (b.ownerId === '' ? 1 : 0) || a.ownerName.localeCompare(b.ownerName))
  return list
}

/** 任务编号对 id 稳定哈希取两位，同号跨泳道代表同一任务。 */
export function stableTaskNo(key: string): number {
  let hash = 2166136261
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (Math.abs(hash) % 90) + 10
}

/* ---------- §8 协作泳道 ---------- */

export type TimelineKind = 'message' | 'delegation' | 'report' | 'event' | 'approval'

export interface FleetTimelineItem {
  id: string
  laneId: string
  at: string
  kind: TimelineKind
  label: string
  text: string
  /** 未截断正文，供触屏浮层显示全文。 */
  full?: string
  tone: string
  taskId: string
}

export interface FleetLane {
  laneId: string
  name: string
  roleLabel: string
  model: string
  items: FleetTimelineItem[]
  quiet: boolean
}

/** 合并 events / messages / reports / approvals / 分派边，按时间排序，只读不改状态。 */
export function buildFleetTimeline(task: TaskWorkflow, detail?: TicketDetailView, forest?: FleetForest): FleetLane[] {
  const safeForest = forest ?? buildFleetForest(task)
  const lanes: FleetLane[] = safeForest.flat.map(item => ({
    laneId: item.nodeId,
    name: item.node.roleLabel,
    roleLabel: item.node.roleLabel,
    model: item.node.stage ?? '',
    items: [],
    quiet: false,
  }))
  const laneById = new Map(lanes.map(lane => [lane.laneId, lane]))
  const orchestratorLane = laneById.get('orchestrator') ?? lanes[0]

  const assignmentLane = new Map<string, string>()
  for (const assignment of detail?.assignments ?? []) {
    const target = safeForest.flat.find(item => item.node.stage === assignment.stage)
    assignmentLane.set(assignment.assignmentId, target?.nodeId ?? 'orchestrator')
  }
  const laneOf = (assignmentId?: string): string =>
    (assignmentId ? assignmentLane.get(assignmentId) : undefined) ?? orchestratorLane?.laneId ?? 'orchestrator'

  const push = (item: Omit<FleetTimelineItem, 'laneId'> & { assignmentId?: string }): void => {
    const lane = laneById.get(laneOf(item.assignmentId)) ?? orchestratorLane
    if (!lane) return
    lane.items.push({
      id: item.id, laneId: lane.laneId, at: item.at, kind: item.kind, label: item.label,
      text: item.text, full: item.full ?? item.text, tone: item.tone, taskId: item.taskId,
    })
  }

  for (const event of detail?.events ?? []) {
    push({ id: `e-${event.eventId}`, at: event.at, kind: 'event', label: event.type,
      text: clip(event.message, 160), full: event.message, tone: 'muted', taskId: task.ticket.ticketId })
  }
  for (const message of detail?.messages ?? []) {
    push({ id: `m-${message.messageId}`, at: message.createdAt, kind: 'message', label: message.form,
      text: clip(message.summary, 160), full: message.summary, tone: 'active', taskId: task.ticket.ticketId, assignmentId: message.assignmentId })
  }
  for (const report of detail?.reports ?? []) {
    push({ id: `r-${report.reportId}`, at: report.createdAt, kind: 'report', label: report.state,
      text: clip(report.summary, 160), full: report.summary,
      tone: statusClass(report.state === 'ready' ? 'REVIEW' : report.state === 'failed' ? 'FAILED' : 'PASSED'),
      taskId: task.ticket.ticketId, assignmentId: report.assignmentId })
  }
  for (const approval of detail?.approvals ?? []) {
    push({ id: `a-${approval.approvalId}`, at: approval.createdAt, kind: 'approval', label: approval.operation,
      text: clip(`${approval.tool} · ${approval.reason}`, 160), full: `${approval.tool} · ${approval.reason}`, tone: statusClass(approval.status),
      taskId: task.ticket.ticketId, assignmentId: approval.assignmentId })
  }
  for (const edge of task.edges) {
    if (edge.kind !== 'dispatch' && edge.kind !== 'import') continue
    const lane = laneById.get(edge.to) ?? orchestratorLane
    if (!lane) continue
    lane.items.push({
      id: `d-${edge.from}-${edge.to}`, laneId: lane.laneId, at: task.updatedAt,
      kind: 'delegation', label: edge.label ?? '分派', text: clip(edge.label ?? '分派', 160),
      tone: edge.kind === 'import' ? 'muted' : 'active', taskId: task.ticket.ticketId,
    })
  }

  for (const lane of lanes) {
    lane.items.sort((a, b) => a.at.localeCompare(b.at))
    lane.items = lane.items.slice(0, MESSAGES_MAX)
    lane.quiet = lane.items.length === 0
  }
  return lanes
}

/* ---------- §10 事件检查流 ---------- */

export type FleetEventKind = 'message' | 'report' | 'delegation' | 'approval'

/** 事件行的结构化归属：供聚焦匹配用，不再靠正文包含 ID 猜关联（报告 F1）。 */
export interface FleetEventRefs {
  assignmentIds?: string[]
  sessionIds?: string[]
  agentIds?: string[]
  stage?: StageName
}

export interface FleetEventItem {
  id: string
  seq: number
  at: string
  kind: FleetEventKind
  typeLabel: string
  text: string
  full: string
  actor?: string
  sessionId?: string
  refs?: FleetEventRefs
}

function compactRefs(refs: FleetEventRefs): FleetEventRefs | undefined {
  const entries = Object.entries(refs).filter(([, value]) => {
    if (value === undefined) return false
    return Array.isArray(value) ? value.length > 0 : true
  })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

/** 把会话家族里产生的消息 / 汇报 / 委派汇到同一条可筛选流，按时间倒序。 */
export function buildFleetEvents(task: TaskWorkflow, detail?: TicketDetailView): FleetEventItem[] {
  const rows: Omit<FleetEventItem, 'seq'>[] = []
  for (const event of detail?.events ?? []) rows.push({
    id: `e-${event.eventId}`, at: event.at, kind: 'message', typeLabel: event.type,
    text: clip(event.message, 160), full: event.message,
  })
  for (const message of detail?.messages ?? []) rows.push({
    id: `m-${message.messageId}`, at: message.createdAt, kind: 'message', typeLabel: message.form,
    text: clip(message.summary, 160), full: message.summary,
    refs: compactRefs({ assignmentIds: message.assignmentId ? [message.assignmentId] : undefined }),
  })
  for (const report of detail?.reports ?? []) rows.push({
    id: `r-${report.reportId}`, at: report.createdAt, kind: 'report', typeLabel: `汇报 · ${report.state}`,
    text: clip(report.summary, 160), full: report.summary, sessionId: report.sessionId,
    refs: compactRefs({
      assignmentIds: report.assignmentId ? [report.assignmentId] : undefined,
      sessionIds: report.sessionId ? [report.sessionId] : undefined,
    }),
  })
  for (const review of detail?.reviews ?? []) rows.push({
    id: `v-${review.reviewId}`, at: review.createdAt, kind: 'report', typeLabel: `审核 · ${review.result}`,
    text: clip(review.summary, 160), full: review.summary, actor: review.reviewerAgentId,
    refs: compactRefs({
      assignmentIds: review.assignmentId ? [review.assignmentId] : undefined,
      sessionIds: review.sessionId ? [review.sessionId] : undefined,
      agentIds: review.reviewerAgentId ? [review.reviewerAgentId] : undefined,
      stage: review.stage,
    }),
  })
  for (const approval of detail?.approvals ?? []) rows.push({
    id: `a-${approval.approvalId}`, at: approval.createdAt, kind: 'approval', typeLabel: `审批 · ${approval.status}`,
    text: clip(`${approval.tool} · ${approval.reason}`, 160), full: `${approval.tool} · ${approval.reason}`,
    sessionId: approval.sessionId,
    refs: compactRefs({
      assignmentIds: approval.assignmentId ? [approval.assignmentId] : undefined,
      sessionIds: approval.sessionId ? [approval.sessionId] : undefined,
    }),
  })
  const nodeById = new Map(task.nodes.map(node => [node.nodeId, node] as [string, WorkflowNode]))
  for (const edge of task.edges) {
    if (edge.kind === 'dispatch' || edge.kind === 'import' || edge.kind === 'retry') {
      // 委派 / 导入 / 重试记录归属到目标节点所在阶段。
      const target = nodeById.get(edge.to.replace(/#retry$/, ''))
      rows.push({
        id: `d-${edge.from}-${edge.to}-${edge.kind}`, at: task.updatedAt, kind: 'delegation',
        typeLabel: edge.label ?? edge.kind, text: clip(`${edge.from} → ${edge.to}`, 160),
        full: `${edge.from} → ${edge.to} · ${edge.label ?? edge.kind}`,
        refs: compactRefs({ stage: target?.stage }),
      })
    }
  }
  rows.sort((a, b) => b.at.localeCompare(a.at))
  const capped = rows.slice(0, 200)
  return capped.map((row, index) => ({ ...row, seq: index + 1 }))
}
