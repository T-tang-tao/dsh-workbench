import { redactEvidenceText } from '../../../shared/evidence-redaction.js'
import type {
  AssignmentView, BoardTicketView, BoardView, ProjectOption, SessionView, StageName, TaskWorkflow, TicketDetailView, TicketStatus, TicketView,
  WorkflowAttempt, WorkflowEdge, WorkflowNode,
} from '../../../superagent/shared/api.ts'
import { buildFleetForest, buildFleetEvents, type FleetEventItem, type FleetNode } from '../../../superagent/client/fleet/fleetForest.js'
import { buildStageRail, type StageSegment } from '../../../superagent/client/model.js'
import {
  NODE_STATUS_LABEL, STAGE_LABEL, STAGE_ORDER, STATUS_LABEL, WAITING_ON_LABEL, failureText, relativeTime, statusPhrase,
  taskTypeLabel, time,
} from '../../../superagent/client/labels.js'

/**
 * Agent Center 的纯投影层：把 BoardView / ProjectWorkflow / TicketDetailView 整理成页面模型。
 *
 * 本文件不发请求、不写状态、不造数据：
 * - 所有统计字段都能回溯到 Host 返回的 Board/Ticket/Assignment/Session；
 * - Worker 口径见 `mergeWorkspaceHealth()`：`workers` 是 Host 全局值，只能取一次，不按项目相加；
 * - 完成/取消/失败分开计数，失败在解决前仍进活动画布的待处理集合；
 * - 依赖只来自 `dependsOn` / `parentTicketId`，不从标题或先后顺序推断。
 */

export type AgentCenterView = 'overview' | 'scenarios' | 'canvas' | 'run-center'
export type ActivityBucket = 'attention' | 'running' | 'queued' | 'paused' | 'ready' | 'planning' | 'unknown' | 'history'
export type HistoryStatus = Extract<TicketStatus, 'COMPLETED' | 'CANCELLED' | 'FAILED'>

export interface ProjectFleetSummary {
  project: ProjectOption
  board?: BoardView
  /** 读取失败时的原因；有 board 时表示最近一次刷新失败但保留了旧快照。 */
  error?: string
  /** 旧快照标记：失败后保留的上一次成功数据。 */
  stale?: boolean
}

export interface ProjectCounts {
  total: number
  /** 活动集合：total - completed - cancelled（失败仍算活动/待处理）。 */
  active: number
  running: number
  queued: number
  review: number
  blocked: number
  paused: number
  ready: number
  failed: number
  completed: number
  cancelled: number
  pendingApprovals: number
  /** 待人工处理：review + blocked + paused（与 BoardStats.attention 同口径）。 */
  attention: number
}

export interface ProjectCurrentWork {
  ticketId: string
  title: string
  statusLabel: string
  stageLabel: string
  agentName?: string
  sessionId?: string
  nextAction?: string
  waitingLabel?: string
  updatedAt: string
}

export type ProjectHealthLevel = 'ok' | 'attention' | 'bad' | 'unknown'

export interface ProjectSummaryView {
  projectId: string
  name: string
  root: string
  error?: string
  stale: boolean
  updatedAt?: string
  counts?: ProjectCounts
  health?: NonNullable<BoardView['health']>
  level: ProjectHealthLevel
  reasons: string[]
  current?: ProjectCurrentWork
  /** 跨项目检索用：项目名/路径与本项目全部 Ticket 标题/编号（有上限），只读投影。 */
  searchText?: string
}

export interface WorkspaceHealthView {
  projects: number
  failedProjects: number
  tickets: number
  runningSlots: number
  occupiedSlots?: number
  maxSlots: number
  queue: number
  pendingHuman: number
  pendingApprovals: number
  failed: number
  effectsFailed: number
  updatedAt?: string
  stale: boolean
  /** 各项目上报的全局 workers 不一致：Host 数据异常，页面提示而不是任选一个。 */
  workerMismatch: boolean
}

export type OverviewSort = 'risk' | 'recent' | 'name' | 'favorite'

const STATUS_RANK: Partial<Record<TicketStatus, number>> = {
  IN_PROGRESS: 0, ASSIGNED: 1, REVIEW: 2, BLOCKED: 3, PAUSED: 4, FAILED: 5, READY: 6, CREATED: 7, PLANNING: 8,
}

const HISTORY_STATUS_LABEL: Record<HistoryStatus, string> = {
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  FAILED: '失败',
}

export function isHistoryStatus(status: TicketStatus): status is HistoryStatus {
  return status === 'COMPLETED' || status === 'CANCELLED' || status === 'FAILED'
}

/* ---------- 项目摘要 ---------- */

export function countsOfBoard(board: BoardView): ProjectCounts {
  const tickets = board.tickets.map(item => item.ticket)
  const completed = tickets.filter(ticket => ticket.status === 'COMPLETED').length
  const cancelled = tickets.filter(ticket => ticket.status === 'CANCELLED').length
  const failed = tickets.filter(ticket => ticket.status === 'FAILED').length
  const ready = tickets.filter(ticket => ticket.status === 'READY' && !ticket.queuedAt).length
  const pendingApprovals = board.tickets.reduce((sum, item) => sum + item.pendingApprovals, 0)
  return {
    total: board.stats.total,
    active: Math.max(0, board.stats.total - completed - cancelled),
    running: board.stats.running,
    queued: board.stats.queued,
    review: board.stats.review,
    blocked: board.stats.blocked,
    paused: board.stats.paused,
    ready,
    failed,
    completed,
    cancelled,
    pendingApprovals,
    attention: board.stats.attention,
  }
}

// 只使用当前真实任务统计。读取失败或全局投递故障不等于项目有人工待办。
export function projectNeedsHuman(view: ProjectSummaryView): boolean {
  const { counts, error, stale } = view
  return !error && !stale && !!counts && (counts.attention > 0 || counts.pendingApprovals > 0 || counts.failed > 0)
}

function healthReasons(counts: ProjectCounts, health?: NonNullable<BoardView['health']>): string[] {
  const reasons: string[] = []
  if (counts.blocked > 0) reasons.push(`${counts.blocked} 个需求阻塞`)
  if (counts.failed > 0) reasons.push(`${counts.failed} 个需求失败`)
  if (health && health.effectsFailed > 0) reasons.push(`${health.effectsFailed} 条投递失败`)
  if (counts.attention > 0) reasons.push(`${counts.attention} 个需求待人工处理`)
  if (counts.pendingApprovals > 0) reasons.push(`${counts.pendingApprovals} 项审批待处理`)
  return reasons
}

function healthLevel(counts: ProjectCounts, health?: NonNullable<BoardView['health']>): ProjectHealthLevel {
  if (counts.blocked > 0 || counts.failed > 0 || (health && health.effectsFailed > 0)) return 'bad'
  if (counts.attention > 0 || counts.pendingApprovals > 0) return 'attention'
  return 'ok'
}

function currentWorkOfBoard(board: BoardView): ProjectCurrentWork | undefined {
  const candidates = board.tickets
    .filter(item => item.ticket.status !== 'COMPLETED' && item.ticket.status !== 'CANCELLED')
    .sort((left, right) => {
      const rank = (STATUS_RANK[left.ticket.status] ?? 9) - (STATUS_RANK[right.ticket.status] ?? 9)
      return rank !== 0 ? rank : right.ticket.updatedAt.localeCompare(left.ticket.updatedAt)
    })
  const item = candidates[0]
  if (!item) return undefined
  const ticket = item.ticket
  return {
    ticketId: ticket.ticketId,
    title: ticket.title,
    statusLabel: STATUS_LABEL[ticket.status] ?? '状态待核实',
    stageLabel: STAGE_LABEL[ticket.stage],
    updatedAt: ticket.updatedAt,
    ...(item.activeAgent ? { agentName: item.activeAgent.name, sessionId: item.activeAgent.sessionId } : {}),
    ...(item.nextAction?.label ? { nextAction: item.nextAction.label } : {}),
    ...(ticket.waitingOn ? { waitingLabel: WAITING_ON_LABEL[ticket.waitingOn] } : {}),
  }
}

export function summarizeProject(row: ProjectFleetSummary): ProjectSummaryView {
  const base: ProjectSummaryView = {
    projectId: row.project.id,
    name: row.project.name,
    root: row.project.projectRoot,
    stale: Boolean(row.stale),
    level: 'unknown',
    reasons: [],
  }
  if (!row.board) {
    return { ...base, ...(row.error ? { error: row.error } : {}), reasons: row.error ? [row.error] : ['看板未返回内容'] }
  }
  const counts = countsOfBoard(row.board)
  const level = healthLevel(counts, row.board.health)
  const current = currentWorkOfBoard(row.board)
  const searchText = [
    row.project.id, row.project.name, row.project.projectRoot,
    ...row.board.tickets.slice(0, 120).flatMap(item => [item.ticket.ticketId, item.ticket.title]),
  ].join(' ')
  return {
    ...base,
    ...(row.error ? { error: row.error } : {}),
    ...(row.board.updatedAt ? { updatedAt: row.board.updatedAt } : {}),
    counts,
    ...(row.board.health ? { health: row.board.health } : {}),
    level,
    reasons: row.error ? [row.error, ...healthReasons(counts, row.board.health)] : healthReasons(counts, row.board.health),
    ...(current ? { current } : {}),
    searchText,
  }
}

export function overviewSort(views: readonly ProjectSummaryView[], sort: OverviewSort, favorites: readonly string[] = []): ProjectSummaryView[] {
  const rank = (view: ProjectSummaryView): number => {
    if (view.level === 'bad') return 0
    if (view.error) return 1
    if (view.level === 'attention') return 2
    if (view.counts && view.counts.running > 0) return 3
    if (view.counts && view.counts.total > 0) return 4
    return 5
  }
  const sorted = [...views]
  sorted.sort((left, right) => {
    if (sort === 'name') return left.name.localeCompare(right.name) || left.projectId.localeCompare(right.projectId)
    if (sort === 'recent') {
      const leftAt = left.updatedAt ?? ''
      const rightAt = right.updatedAt ?? ''
      return rightAt.localeCompare(leftAt) || left.name.localeCompare(right.name)
    }
    if (sort === 'favorite') {
      const leftFav = favorites.includes(left.projectId) ? 0 : 1
      const rightFav = favorites.includes(right.projectId) ? 0 : 1
      if (leftFav !== rightFav) return leftFav - rightFav
    }
    return rank(left) - rank(right) || (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '') || left.name.localeCompare(right.name)
  })
  return sorted
}

/**
 * 全局运行口径：
 * - `workers` / `maxWorkers` / `effects*` 是 Host 全局值（board() 每次都返回同一份），只取一次；
 * - `queue` 由 Host 按项目计算，可以相加；
 * - 失败/陈旧不写成 0：`failedProjects` 单列，`stale` 表示保留的是旧快照。
 */
export function mergeWorkspaceHealth(views: readonly ProjectSummaryView[]): WorkspaceHealthView {
  let tickets = 0
  let queue = 0
  let pendingHuman = 0
  let pendingApprovals = 0
  let failed = 0
  let effectsFailed = 0
  let maxSlots = 0
  let runningSlots = 0
  let occupiedSlots: number | undefined
  const occupancyReports = new Set<number>()
  let updatedAt: string | undefined
  let stale = false
  let failedProjects = 0
  const workerReports = new Set<number>()
  for (const view of views) {
    if (view.stale) stale = true
    if (view.error) {
      failedProjects += 1
      // 读取失败的项目不参与全局合计；保留的旧快照只在项目卡上显示，不冒充当前数据。
      continue
    }
    if (view.counts) {
      tickets += view.counts.total
      pendingHuman += view.counts.attention
      pendingApprovals += view.counts.pendingApprovals
      failed += view.counts.failed
    }
    if (view.health) {
      queue += view.health.queue
      effectsFailed = Math.max(effectsFailed, view.health.effectsFailed)
      maxSlots = Math.max(maxSlots, view.health.maxWorkers)
      runningSlots = Math.max(runningSlots, view.health.workers)
      workerReports.add(view.health.workers)
      if (typeof view.health.occupiedWorkers === 'number') {
        occupiedSlots = Math.max(occupiedSlots ?? 0, view.health.occupiedWorkers)
        occupancyReports.add(view.health.occupiedWorkers)
      }
    }
    if (view.updatedAt && (!updatedAt || view.updatedAt > updatedAt)) updatedAt = view.updatedAt
  }
  return {
    projects: views.length,
    failedProjects,
    tickets,
    runningSlots,
    ...(occupiedSlots !== undefined ? { occupiedSlots } : {}),
    maxSlots,
    queue,
    pendingHuman,
    pendingApprovals,
    failed,
    effectsFailed,
    ...(updatedAt ? { updatedAt } : {}),
    stale,
    workerMismatch: workerReports.size > 1 || occupancyReports.size > 1,
  }
}

/* ---------- 活动画布 ---------- */

export const ACTIVITY_GROUP_ORDER: readonly ActivityBucket[] = ['attention', 'unknown', 'running', 'queued', 'paused', 'planning', 'ready']

export const ACTIVITY_GROUP_LABEL: Record<ActivityBucket, string> = {
  attention: '待处理与异常',
  running: '进行中',
  queued: '排队中',
  paused: '已暂停',
  ready: '待启动',
  planning: '未派工 / 规划中',
  unknown: '状态待核实',
  history: '历史记录',
}

/** 活动集合只由真实状态和排队标记决定；COMPLETED/CANCELLED 一律进历史。 */
export function activityBucket(ticket: TicketView): ActivityBucket {
  if (ticket.status === 'COMPLETED' || ticket.status === 'CANCELLED') return 'history'
  if (ticket.status === 'PAUSED') return 'paused'
  if (ticket.status === 'BLOCKED' || ticket.status === 'FAILED') return 'attention'
  if (!['CREATED','PLANNING','READY','ASSIGNED','IN_PROGRESS','REVIEW'].includes(ticket.status)) return 'unknown'
  if (ticket.queuedAt || ticket.waitingOn === 'queue') return 'queued'
  if (ticket.status === 'READY') return 'ready'
  if (ticket.status === 'REVIEW') return 'attention'
  if (ticket.status === 'ASSIGNED') return 'queued'
  if (ticket.status === 'CREATED' || ticket.status === 'PLANNING') return 'planning'
  if (ticket.status === 'IN_PROGRESS') return ticket.activeAssignmentId ? 'running' : 'unknown'
  return 'unknown'
}

export interface PodParticipant {
  agentId: string
  name: string
  roles: string[]
  stages: StageName[]
  attempts: number
  sessionIds: string[]
  current: boolean
}

export interface PodExecutor {
  agentId: string
  name: string
  roleLabel: string
  stage?: StageName
  status: string
  sessionId?: string
  assignmentId?: string
}

export interface PodNodeView {
  nodeId: string
  title: string
  roleLabel: string
  stage?: StageName
  stageLabel?: string
  status: string
  statusLabel: string
  agentName?: string
  sessionId?: string
  attempt?: number
  retryCount: number
  next: boolean
  imported: boolean
  live: boolean
  canOpenSession: boolean
  metrics?: WorkflowNode['metrics']
  conflicts: string[]
}

export interface PodEdgeView {
  from: string
  to: string
  kind: WorkflowEdge['kind']
  label?: string
}

export interface PodGraphView {
  nodes: PodNodeView[]
  edges: PodEdgeView[]
  hasSession: boolean
}

export interface AttentionItem {
  tone: 'bad' | 'warn' | 'info'
  text: string
}

export interface TicketPodView {
  ticket: TicketView
  task: TaskWorkflow
  bucket: ActivityBucket
  typeLabel: string
  statusLabel: string
  statusPhrase: string
  waitingLabel?: string
  queuePosition?: number
  pendingApprovals: number
  progress: { passed: number; total: number; percent: number }
  stages: StageSegment[]
  graph: PodGraphView
  participants: PodParticipant[]
  currentExecutor?: PodExecutor
  attention: AttentionItem[]
  conflicts: string[]
  dependencyIds: string[]
  updatedLabel: string
  lastActivity?: { at: string; type: string; message: string }
}

const ACTIVE_ATTEMPT = new Set(['RUNNING', 'DISPATCHING'])
const ACTIVE_NODE = new Set(['IN_PROGRESS', 'RUNNING'])

function stageOf(node: WorkflowNode): StageName | undefined {
  return node.stage
}

/** Canonical matching for actual Assignment-bound Session evidence. Never follow a foreign ticket or agent. */
export function boundAssignmentSessions(assignment: AssignmentView, sessions: ReadonlyMap<string, SessionView>, ticketId: string): SessionView[] {
  if (assignment.ticketId !== ticketId) return []
  return [...new Set(assignment.sessionIds ?? [])].flatMap(id => {
    const session = sessions.get(id)
    return session && session.ticketId === ticketId && session.assignmentId === assignment.assignmentId && session.agentId === assignment.agentId ? [session] : []
  })
}

export function participantsOf(task: TaskWorkflow, detail?: TicketDetailView): PodParticipant[] {
  const verified = detail?.ticket.ticketId === task.ticket.ticketId && detail.ticket.projectId === task.ticket.projectId ? detail : undefined
  const assignments = verified ? new Map(verified.assignments.filter(a => a.ticketId === task.ticket.ticketId).map(a => [a.assignmentId, a])) : undefined
  const sessions = verified ? new Map(verified.sessions.filter(s => s.ticketId === task.ticket.ticketId).map(s => [s.sessionId, s])) : undefined
  const byAgent = new Map<string, PodParticipant>()
  for (const node of task.nodes) {
    if (node.kind === 'orchestrator') continue
    for (const attempt of node.attempts ?? []) {
      if (attempt.status === 'PENDING') continue
      const key = attempt.agentId || `node:${node.nodeId}`
      const item = byAgent.get(key) ?? {
        agentId: attempt.agentId,
        name: attempt.agentName ?? attempt.agentId,
        roles: [],
        stages: [],
        attempts: 0,
        sessionIds: [],
        current: false,
      }
      if (!item.roles.includes(attempt.roleLabel)) item.roles.push(attempt.roleLabel)
      const stage = stageOf(node)
      if (stage && !item.stages.includes(stage)) item.stages.push(stage)
      item.attempts += 1
      if (verified && assignments && sessions) {
        const assignment = assignments.get(attempt.assignmentId)
        if (assignment?.agentId === attempt.agentId) {
          for (const session of boundAssignmentSessions(assignment, sessions, task.ticket.ticketId)) {
            if (!item.sessionIds.includes(session.sessionId)) item.sessionIds.push(session.sessionId)
          }
        }
      } else if (attempt.sessionId && !item.sessionIds.includes(attempt.sessionId)) item.sessionIds.push(attempt.sessionId)
      if (ACTIVE_ATTEMPT.has(attempt.status)) item.current = true
      byAgent.set(key, item)
    }
  }
  return [...byAgent.values()].sort((left, right) => (left.current === right.current ? left.name.localeCompare(right.name) : left.current ? -1 : 1))
}

/** 当前执行者只认活动 Assignment；没有就返回 undefined，页面显示「当前没有 Worker 执行」。 */
export function executorOf(task: TaskWorkflow, boardTicket?: BoardTicketView): PodExecutor | undefined {
  const activeAssignmentId = task.ticket.activeAssignmentId
  let best: { attempt: WorkflowAttempt; node: WorkflowNode } | undefined
  for (const node of task.nodes) {
    if (node.kind === 'orchestrator') continue
    for (const attempt of node.attempts ?? []) {
      if (!ACTIVE_ATTEMPT.has(attempt.status)) continue
      if (!best) { best = { attempt, node }; continue }
      if (activeAssignmentId && attempt.assignmentId === activeAssignmentId) { best = { attempt, node }; continue }
      const left = attempt.startedAt ?? ''
      const right = best.attempt.startedAt ?? ''
      if (left > right) best = { attempt, node }
    }
  }
  if (best) {
    return {
      agentId: best.attempt.agentId,
      name: best.attempt.agentName ?? best.attempt.agentId,
      roleLabel: best.attempt.roleLabel || best.node.roleLabel,
      ...(best.node.stage ? { stage: best.node.stage } : {}),
      status: best.attempt.status,
      ...(best.attempt.sessionId ? { sessionId: best.attempt.sessionId } : {}),
      assignmentId: best.attempt.assignmentId,
    }
  }
  // 看板 activeAgent 也是 Host 真实数据：工作流节点没带 attempt 时用它补当前执行者，不伪造角色。
  const active = boardTicket?.activeAgent
  if (!active) return undefined
  const node = task.nodes.find(item => item.sessionId === active.sessionId)
  return {
    agentId: active.agentId,
    name: active.name,
    roleLabel: node?.roleLabel ?? '执行',
    ...(node?.stage ? { stage: node.stage } : {}),
    status: 'RUNNING',
    sessionId: active.sessionId,
  }
}

export function conflictsOf(task: TaskWorkflow, executor?: PodExecutor): string[] {
  const items: string[] = []
  if (['ASSIGNED', 'IN_PROGRESS'].includes(task.ticket.status) && !executor) {
    items.push('执行状态待同步：Ticket 处于执行中，但没有活动的 Assignment/Session')
  }
  for (const node of task.nodes) {
    if (node.kind === 'orchestrator' || !ACTIVE_NODE.has(node.status)) continue
    const activeAttempt = (node.attempts ?? []).some(attempt => ACTIVE_ATTEMPT.has(attempt.status))
    if (!activeAttempt && !node.sessionId) {
      items.push(`阶段「${node.title || STAGE_LABEL[node.stage as StageName] || node.nodeId}」状态待同步：没有活动的 Assignment/Session`)
    }
  }
  return items
}

export function attentionItems(task: TaskWorkflow): AttentionItem[] {
  const items: AttentionItem[] = []
  if (task.ticket.blockedReason) items.push({ tone: 'bad', text: `阻塞：${redactEvidenceText(failureText(task.ticket.blockedReason))}` })
  if (task.ticket.status === 'FAILED') {
    const reason = redactEvidenceText(failureText(task.ticket.blockedReason)) || (task.lastEvent ? redactEvidenceText(task.lastEvent.message) : undefined)
    items.push({ tone: 'bad', text: reason ? `失败：${reason}` : '执行失败，等待重试或终止' })
  }
  if (task.pendingApprovals > 0) items.push({ tone: 'warn', text: `${task.pendingApprovals} 项审批等你处理` })
  if (task.ticket.status === 'REVIEW') items.push({ tone: 'warn', text: `待验收：${STAGE_LABEL[task.ticket.stage]}阶段已交付` })
  if (task.ticket.status === 'PAUSED') items.push({ tone: 'warn', text: '任务已暂停，等你恢复' })
  if (task.context.status === 'missing') items.push({ tone: 'bad', text: `缺少上下文：${task.context.missing.join('；') || '当前阶段需要已有需求或方案'}` })
  if (task.context.status === 'stale') items.push({ tone: 'warn', text: `上下文已过期：${task.context.stale.join('；')}` })
  const seen = new Set<string>()
  return items.filter(item => {
    if (seen.has(item.text)) return false
    seen.add(item.text)
    return true
  }).slice(0, 6)
}

export function buildPodGraph(task: TaskWorkflow): PodGraphView {
  const forest = buildFleetForest(task)
  const nodes = forest.flat
    .filter(item => item.node.kind !== 'orchestrator')
    .map((item): PodNodeView => podNodeOf(item, task))
  const nodeIds = new Set(nodes.map(node => node.nodeId))
  const edges: PodEdgeView[] = []
  const seen = new Set<string>()
  for (const edge of task.edges) {
    if (edge.kind === 'retry' || !nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to) continue
    const key = `${edge.from}:${edge.to}:${edge.kind}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push({ from: edge.from, to: edge.to, kind: edge.kind, ...(edge.label ? { label: edge.label } : {}) })
  }
  return { nodes, edges, hasSession: nodes.some(node => Boolean(node.sessionId)) }
}

function podNodeOf(item: FleetNode, task: TaskWorkflow): PodNodeView {
  const node = item.node
  const attempts = node.attempts ?? []
  const latest = attempts.at(-1)
  const hasActiveAttempt = attempts.some(attempt => ACTIVE_ATTEMPT.has(attempt.status))
  const conflicts: string[] = []
  if (ACTIVE_NODE.has(node.status) && !hasActiveAttempt && !node.sessionId) {
    conflicts.push('状态待同步：没有活动的 Assignment/Session')
  }
  return {
    nodeId: node.nodeId,
    title: node.title,
    roleLabel: node.roleLabel,
    ...(node.stage ? { stage: node.stage, stageLabel: STAGE_LABEL[node.stage] } : {}),
    status: node.status,
    statusLabel: NODE_STATUS_LABEL[node.status] ?? node.status,
    ...(node.agentName ? { agentName: node.agentName } : latest?.agentName ? { agentName: latest.agentName } : {}),
    ...(node.sessionId ? { sessionId: node.sessionId } : latest?.sessionId ? { sessionId: latest.sessionId } : {}),
    ...(node.attempt !== undefined ? { attempt: node.attempt } : latest ? { attempt: latest.attempt } : {}),
    retryCount: item.retryLabels.length,
    next: item.next,
    imported: Boolean(node.imported),
    live: item.live,
    canOpenSession: Boolean(node.sessionId || latest?.sessionId),
    ...(node.metrics ? { metrics: node.metrics } : {}),
    conflicts,
  }
}

export function buildPod(task: TaskWorkflow, boardTicket?: BoardTicketView): TicketPodView {
  const executor = executorOf(task, boardTicket)
  const bucket = activityBucket(task.ticket)
  return {
    ticket: task.ticket,
    task,
    bucket,
    typeLabel: taskTypeLabel(task),
    statusLabel: bucket === 'unknown' ? '状态待核实' : STATUS_LABEL[task.ticket.status],
    statusPhrase: bucket === 'unknown' ? '暂未确认当前执行状态，刷新后核对任务与执行记录。' : statusPhrase(task.ticket.status, STAGE_LABEL[task.ticket.stage], task.ticket.attempt),
    ...(task.ticket.waitingOn ? { waitingLabel: WAITING_ON_LABEL[task.ticket.waitingOn] } : {}),
    ...(boardTicket?.queuePosition !== undefined ? { queuePosition: boardTicket.queuePosition } : task.queuePosition !== undefined ? { queuePosition: task.queuePosition } : {}),
    pendingApprovals: task.pendingApprovals,
    progress: task.progress,
    stages: buildStageRail(task, true),
    graph: buildPodGraph(task),
    participants: participantsOf(task),
    ...(executor ? { currentExecutor: executor } : {}),
    attention: attentionItems(task),
    conflicts: conflictsOf(task, executor),
    dependencyIds: uniqueDependencies(task.ticket),
    updatedLabel: relativeTime(task.ticket.updatedAt),
    ...(task.lastEvent ? { lastActivity: { ...task.lastEvent, message: redactEvidenceText(task.lastEvent.message) } } : {}),
  }
}

function uniqueDependencies(ticket: TicketView): string[] {
  const values = [...ticket.dependsOn, ...(ticket.parentTicketId ? [ticket.parentTicketId] : [])]
  return [...new Set(values.filter(id => id && id !== ticket.ticketId))]
}

/* ---------- 活动筛选与分组 ---------- */

export interface ActivityFilter {
  query: string
  status: '' | TicketStatus
  stage: '' | StageName
  agentId: string
  onlyMine: boolean
}

export const EMPTY_ACTIVITY_FILTER: ActivityFilter = { query: '', status: '', stage: '', agentId: '', onlyMine: false }

function matchesQuery(task: TaskWorkflow, keyword: string): boolean {
  if (!keyword) return true
  return [
    task.ticket.title, task.ticket.ticketId, task.ticket.goal, taskTypeLabel(task),
  ].some(value => value.toLowerCase().includes(keyword))
}

function needsHuman(task: TaskWorkflow): boolean {
  const bucket = activityBucket(task.ticket)
  if (bucket === 'attention' || bucket === 'paused') return true
  if (['start', 'approval', 'review', 'human'].includes(task.ticket.waitingOn ?? '')) return true
  if (task.pendingApprovals > 0) return true
  return task.context.status === 'missing' || task.context.status === 'stale'
}

export function filterActivityTasks(tasks: readonly TaskWorkflow[], filter: ActivityFilter = EMPTY_ACTIVITY_FILTER): TaskWorkflow[] {
  const keyword = filter.query.trim().toLowerCase()
  return tasks.filter(task => {
    if (activityBucket(task.ticket) === 'history') return false
    if (!matchesQuery(task, keyword)) return false
    if (filter.status && task.ticket.status !== filter.status) return false
    if (filter.stage && task.ticket.stage !== filter.stage) return false
    if (filter.agentId && !participantsOf(task).some(item => item.agentId === filter.agentId)) return false
    if (filter.onlyMine && !needsHuman(task)) return false
    return true
  })
}

export interface ActivityGroupView {
  bucket: ActivityBucket
  label: string
  count: number
  items: TaskWorkflow[]
  collapsedByDefault: boolean
}

export function activityGroups(tasks: readonly TaskWorkflow[], filter: ActivityFilter = EMPTY_ACTIVITY_FILTER): ActivityGroupView[] {
  const filtered = filterActivityTasks(tasks, filter)
  const groups = ACTIVITY_GROUP_ORDER.map((bucket): ActivityGroupView => ({
    bucket,
    label: ACTIVITY_GROUP_LABEL[bucket],
    count: filtered.filter(task => activityBucket(task.ticket) === bucket).length,
    items: filtered.filter(task => activityBucket(task.ticket) === bucket),
    collapsedByDefault: bucket === 'ready',
  }))
  return groups.filter(group => group.count > 0)
}

export function activityCounts(tasks: readonly TaskWorkflow[]): Record<ActivityBucket, number> {
  const counts: Record<ActivityBucket, number> = { attention: 0, running: 0, queued: 0, paused: 0, ready: 0, planning: 0, unknown: 0, history: 0 }
  for (const task of tasks) counts[activityBucket(task.ticket)] += 1
  return counts
}

export interface StageGroupView {
  stage: StageName
  label: string
  count: number
  items: TaskWorkflow[]
}

/** P2 画布布局：按当前阶段分组；仍只包含活动集合并复用同一份筛选。 */
export function activityStageGroups(tasks: readonly TaskWorkflow[], filter: ActivityFilter = EMPTY_ACTIVITY_FILTER): StageGroupView[] {
  const filtered = filterActivityTasks(tasks, filter)
  return STAGE_ORDER.map((stage): StageGroupView => ({
    stage,
    label: `${STAGE_LABEL[stage]}阶段`,
    count: filtered.filter(task => task.ticket.stage === stage).length,
    items: filtered.filter(task => task.ticket.stage === stage),
  })).filter(group => group.count > 0)
}

export function agentOptions(tasks: readonly TaskWorkflow[]): { agentId: string; name: string }[] {
  const byId = new Map<string, string>()
  for (const task of tasks) for (const participant of participantsOf(task)) byId.set(participant.agentId, participant.name)
  return [...byId.entries()].map(([agentId, name]) => ({ agentId, name })).sort((left, right) => left.name.localeCompare(right.name))
}

export function stageOptions(): { stage: StageName; label: string }[] {
  return STAGE_ORDER.map(stage => ({ stage, label: STAGE_LABEL[stage] }))
}

/* ---------- 跨需求依赖 ---------- */

export type DependencyTarget = 'activity' | 'history-completed' | 'history-other' | 'missing'

export interface TicketDependency {
  from: string
  to: string
  kind: 'dependsOn' | 'parent'
  target: DependencyTarget
  targetStatus?: TicketStatus
  targetTitle?: string
}

/** Only saved ticket scope is used; the active stage and Agent role do not define a business scenario. */
export function ticketScenarioIds(ticket: TaskWorkflow['ticket']): string[] {
  const composition = ticket.scenarioComposition
  return composition ? [...new Set([...composition.primaryScenarioIds, ...composition.steps.flatMap(step => step.scenarioIds)])] : []
}

export function scenarioTaskScope(tasks: TaskWorkflow[], scope: string, dependencies: readonly TicketDependency[]): TaskWorkflow[] {
  if (!scope) return tasks
  const projectById = new Map(tasks.map(task => [task.ticket.ticketId, task.ticket.projectId] as const))
  const scopes = new Map(tasks.map(task => [task.ticket.ticketId, ticketScenarioIds(task.ticket)] as const))
  if (scope === ':unrecorded') return tasks.filter(task => !scopes.get(task.ticket.ticketId)?.length)
  if (scope !== ':cross') return tasks.filter(task => scopes.get(task.ticket.ticketId)?.includes(scope))
  const cross = new Set([...scopes].filter(([, ids]) => ids.length > 1).map(([id]) => id))
  for (const edge of dependencies) {
    if (projectById.get(edge.from) !== projectById.get(edge.to)) continue
    const before = scopes.get(edge.from)
    const after = scopes.get(edge.to)
    if (!before?.length || !after?.length || before.some(id => after.includes(id))) continue
    cross.add(edge.from)
    cross.add(edge.to)
  }
  return tasks.filter(task => cross.has(task.ticket.ticketId))
}

export function buildDependencies(tasks: readonly TaskWorkflow[]): TicketDependency[] {
  const byId = new Map(tasks.map(task => [task.ticket.ticketId, task] as const))
  const edges: TicketDependency[] = []
  const seen = new Set<string>()
  for (const task of tasks) {
    if (activityBucket(task.ticket) === 'history') continue
    const links: { from: string; kind: 'dependsOn' | 'parent' }[] = []
    for (const id of task.ticket.dependsOn) links.push({ from: id, kind: 'dependsOn' })
    if (task.ticket.parentTicketId) links.push({ from: task.ticket.parentTicketId, kind: 'parent' })
    for (const link of links) {
      if (!link.from || link.from === task.ticket.ticketId) continue
      const key = `${link.from}:${task.ticket.ticketId}`
      if (seen.has(key)) continue
      seen.add(key)
      const target = byId.get(link.from)
      if (!target) {
        edges.push({ from: link.from, to: task.ticket.ticketId, kind: link.kind, target: 'missing' })
        continue
      }
      const status = target.ticket.status
      const targetKind: DependencyTarget = status === 'COMPLETED'
        ? 'history-completed'
        : status === 'CANCELLED' ? 'history-other' : 'activity'
      edges.push({
        from: link.from,
        to: task.ticket.ticketId,
        kind: link.kind,
        target: targetKind,
        targetStatus: status,
        targetTitle: target.ticket.title,
      })
    }
  }
  return edges
}

/** 选中/悬停时点亮上下游链；无法连接的 id 不进集合，不产生悬空高亮。 */
export function dependencyNeighborhood(edges: readonly TicketDependency[], focusId: string | null | undefined): Set<string> {
  const set = new Set<string>()
  if (!focusId) return set
  set.add(focusId)
  const queue = [focusId]
  while (queue.length > 0) {
    const id = queue.shift()!
    for (const edge of edges) {
      if (edge.from !== id && edge.to !== id) continue
      for (const next of [edge.from, edge.to]) {
        if (set.has(next)) continue
        set.add(next)
        queue.push(next)
      }
    }
  }
  return set
}

/* ---------- 历史记录 ---------- */

export interface HistoryRow {
  ticketId: string
  title: string
  status: HistoryStatus
  resultLabel: string
  typeLabel: string
  stageLabel: string
  updatedAt: string
  time?: string
  completedAt?: string
  blockedReason?: string
}

export function historyRows(tasks: readonly TaskWorkflow[], filter?: HistoryFilter): HistoryRow[] {
  const rows = tasks
    .filter(task => isHistoryStatus(task.ticket.status))
    .map((task): HistoryRow => ({
      ticketId: task.ticket.ticketId,
      title: task.ticket.title,
      status: task.ticket.status as HistoryStatus,
      resultLabel: HISTORY_STATUS_LABEL[task.ticket.status as HistoryStatus],
      typeLabel: taskTypeLabel(task),
      stageLabel: STAGE_LABEL[task.ticket.stage],
      updatedAt: task.ticket.updatedAt,
      ...(task.ticket.completedAt ? { completedAt: task.ticket.completedAt, time: task.ticket.completedAt } : { time: task.ticket.updatedAt }),
      ...(task.ticket.blockedReason ? { blockedReason: task.ticket.blockedReason } : {}),
    }))
  const filtered = filter ? filterHistoryRows(rows, filter) : rows
  return filtered.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export interface HistoryFilter {
  query: string
  statuses: readonly HistoryStatus[]
  type: string
  from?: string
  to?: string
}

export const EMPTY_HISTORY_FILTER: HistoryFilter = { query: '', statuses: [], type: '' }

export function filterHistoryRows(rows: readonly HistoryRow[], filter: HistoryFilter): HistoryRow[] {
  const keyword = filter.query.trim().toLowerCase()
  return rows.filter(row => {
    if (filter.statuses.length > 0 && !filter.statuses.includes(row.status)) return false
    if (filter.type && row.typeLabel !== filter.type) return false
    if (filter.from && row.updatedAt < filter.from) return false
    if (filter.to && row.updatedAt > filter.to) return false
    if (!keyword) return true
    return [row.title, row.ticketId, row.typeLabel, row.stageLabel, row.resultLabel].some(value => value.toLowerCase().includes(keyword))
  })
}

export function historyCounts(tasks: readonly TaskWorkflow[]): Record<HistoryStatus, number> {
  const counts: Record<HistoryStatus, number> = { COMPLETED: 0, CANCELLED: 0, FAILED: 0 }
  for (const task of tasks) {
    if (isHistoryStatus(task.ticket.status)) counts[task.ticket.status] += 1
  }
  return counts
}

/* ---------- 详情辅助 ---------- */

export interface StageAttemptRow {
  stage: StageName
  stageLabel: string
  nodeId: string
  nodeTitle: string
  attempts: WorkflowAttempt[]
}

/** 执行流程 Tab 的逐阶段 Assignment 记录；没有 attempts 的阶段也保留一行摘要。 */
export function stageAttempts(task: TaskWorkflow): StageAttemptRow[] {
  return task.nodes
    .filter(node => node.kind !== 'orchestrator' && node.stage)
    .map(node => ({
      stage: node.stage as StageName,
      stageLabel: STAGE_LABEL[node.stage as StageName],
      nodeId: node.nodeId,
      nodeTitle: node.title,
      attempts: node.attempts ?? [],
    }))
    .sort((left, right) => STAGE_ORDER.indexOf(left.stage) - STAGE_ORDER.indexOf(right.stage))
}

export function acceptanceSummary(ticket: TicketView): { met: number; total: number; text: string } {
  const total = ticket.acceptance.length
  const met = ticket.acceptance.filter(item => item.status === 'met').length
  return { met, total, text: total === 0 ? '未填写验收标准' : `已满足 ${met} / ${total}` }
}

export function pendingApprovalsOf(detail?: TicketDetailView): NonNullable<TicketDetailView['approvals']> {
  return detail ? detail.approvals.filter(item => item.status === 'pending') : []
}

export function eventFeed(task: TaskWorkflow, detail?: TicketDetailView): FleetEventItem[] {
  return buildFleetEvents(task, detail)
}

/* ---------- 数据来源 ---------- */

export function tasksOf(workflow?: { tasks: TaskWorkflow[] }, board?: BoardView): TaskWorkflow[] {
  return workflow?.tasks ?? board?.tasks ?? []
}

export function boardTicketOf(board: BoardView | undefined, ticketId: string): BoardTicketView | undefined {
  return board?.tickets.find(item => item.ticket.ticketId === ticketId)
}

export function orchestratorSessionOf(workflow?: { orchestratorSessionId: string }, board?: BoardView): string | undefined {
  return workflow?.orchestratorSessionId || board?.orchestratorSessionId
}

export function updatedAtOf(workflow?: { updatedAt: string }, board?: BoardView): string | undefined {
  return workflow?.updatedAt || board?.updatedAt
}

export function timeLabel(value?: string): string {
  return value ? time(value) : '—'
}
