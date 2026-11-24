import type { TaskWorkflow, TicketLink, TicketStatus } from '../shared/api.js'
import type { AgentCenterBoard } from './agentCenter.js'
import {
  TASK_GROUPS, buildStageRail, taskCardView, taskGroup, type StageSegment, type TaskGroupKey,
} from '../superagent/client/model.js'

/**
 * 全局看板的纯投影：每个项目一块，每块是该项目看板的任务卡与协作图。
 *
 * 这里只做「读出来怎么摆」：分桶、排序、限额、需求 chip、协作图节点与连线对。
 * 不请求、不写数据、不复制看板的业务状态；分组口径直接复用 `superagent/client/model.ts`，
 * 页面与看板对同一条 Ticket 的分组必须一致。
 */

export const FLEET_PROJECT_LIMIT = 8
export const FLEET_TASK_LIMIT = 30

export type FleetBucket = TaskGroupKey

/** 先「等你处理」再「跑着」再「卡住」最后「已结束」，与看板待办一致。 */
export const FLEET_BUCKET_ORDER: readonly FleetBucket[] = TASK_GROUPS.map(group => group.key)

export const FLEET_BUCKET_LABEL: Record<FleetBucket, string> = {
  review: '待你处理',
  running: '进行中',
  blocked: '阻塞',
  done: '已完成',
}

export const FLEET_HINT =
  '把每个项目的 SuperAgent 看板汇到一页：上方是项目摘要，中间是任务卡，选中任务后展开它的阶段协作图。本页只读，启动、审核、重试与验收仍在项目看板里操作。'

export interface FleetRequirement {
  id: string
  title: string
}

export interface FleetTaskView {
  ticketId: string
  title: string
  type: string
  action?: string
  stage: string
  status: TicketStatus
  bucket: FleetBucket
  progress: { passed: number; total: number; percent: number }
  participants: number
  pendingApprovals: number
  updatedAt: string
  updatedLabel: string
  /** 关联需求（`links` 里 kind=requirement 的第一条）；没有则不显示 chip。 */
  requirement?: FleetRequirement
  /** 最近一次执行的会话；有才给「打开会话」。 */
  sessionId?: string
  blockedReason?: string
  /** 该任务的阶段协作图（与任务卡同源，选中时直接渲染）。 */
  graph: FleetGraphView
}

function requirementOf(links: readonly TicketLink[]): FleetRequirement | undefined {
  const link = links.find(item => item.kind === 'requirement')
  return link ? { id: link.id, title: link.title } : undefined
}

/** 任务卡字段与看板同源：类型、动作与阶段复用 `taskCardView`，避免两处措辞。 */
export function fleetTaskView(task: TaskWorkflow): FleetTaskView {
  const card = taskCardView(task)
  const nodes = task.nodes.filter(node => node.kind !== 'orchestrator')
  const sessionId = nodes.map(node => node.sessionId).filter(Boolean).at(-1)
  const requirement = requirementOf(task.ticket.links)
  return {
    ticketId: card.ticketId,
    title: card.title,
    type: card.type,
    ...(card.action ? { action: card.action } : {}),
    stage: card.stage ?? '',
    status: task.ticket.status,
    bucket: taskGroup(task.ticket.status),
    progress: task.progress,
    participants: task.stats.participantAgents,
    pendingApprovals: task.pendingApprovals,
    updatedAt: task.ticket.updatedAt,
    updatedLabel: card.updated,
    ...(requirement ? { requirement } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(task.ticket.blockedReason ? { blockedReason: task.ticket.blockedReason } : {}),
    graph: fleetGraph(task),
  }
}

function matchesKeyword(view: FleetTaskView, keyword: string): boolean {
  if (!keyword) return true
  return [
    view.title, view.type, view.action ?? '', view.stage,
    view.requirement?.id ?? '', view.requirement?.title ?? '',
  ].some(value => value.toLowerCase().includes(keyword))
}

function sortTasks(left: FleetTaskView, right: FleetTaskView): number {
  const bucket = FLEET_BUCKET_ORDER.indexOf(left.bucket) - FLEET_BUCKET_ORDER.indexOf(right.bucket)
  return bucket !== 0 ? bucket : right.updatedAt.localeCompare(left.updatedAt)
}

export interface FleetTotals {
  projects: number
  failedProjects: number
  tasks: number
  review: number
  running: number
  blocked: number
  done: number
  pendingApprovals: number
}

export interface FleetProjectView {
  projectId: string
  projectName: string
  projectRoot: string
  autonomy?: string
  health?: { workers: number; maxWorkers: number; queue: number; effectsFailed: number }
  updatedAt?: string
  revision?: number
  /** 读取失败时只带原因：区块显示「暂不可用」，不参与合计。 */
  error?: string
  tasks: FleetTaskView[]
  /** 超过限额而未渲染的任务数。 */
  hiddenTasks: number
  totals: Omit<FleetTotals, 'projects' | 'failedProjects'>
}

const emptyTotals = (): FleetProjectView['totals'] => ({ tasks: 0, review: 0, running: 0, blocked: 0, done: 0, pendingApprovals: 0 })

export function fleetProjectView(row: AgentCenterBoard, query = ''): FleetProjectView {
  const keyword = query.trim().toLowerCase()
  const base: FleetProjectView = {
    projectId: row.project.id,
    projectName: row.project.name,
    projectRoot: row.project.projectRoot,
    tasks: [],
    hiddenTasks: 0,
    totals: emptyTotals(),
  }
  const board = row.board
  if (row.error || !board) return { ...base, error: row.error || '看板未返回内容' }

  const views = (row.tasks ?? [])
    .map(task => fleetTaskView(task))
    .filter(view => matchesKeyword(view, keyword))
    .sort(sortTasks)

  const totals = views.reduce((sum, view) => {
    sum.tasks += 1
    sum[view.bucket] += 1
    sum.pendingApprovals += view.pendingApprovals
    return sum
  }, emptyTotals())

  return {
    ...base,
    ...(board.autonomy ? { autonomy: board.autonomy } : {}),
    ...(board.health
      ? { health: { workers: board.health.workers, maxWorkers: board.health.maxWorkers, queue: board.health.queue, effectsFailed: board.health.effectsFailed } }
      : {}),
    ...(board.updatedAt ? { updatedAt: board.updatedAt } : {}),
    ...(typeof board.revision === 'number' ? { revision: board.revision } : {}),
    tasks: views.slice(0, FLEET_TASK_LIMIT),
    hiddenTasks: Math.max(0, views.length - FLEET_TASK_LIMIT),
    totals,
  }
}

/** 项目块按「有待处理 > 运行中 > 阻塞 > 其他 > 无任务」排；同档按名称。 */
function projectRank(view: FleetProjectView): number {
  if (view.error) return 5
  if (view.totals.review > 0) return 0
  if (view.totals.running > 0) return 1
  if (view.totals.blocked > 0) return 2
  if (view.totals.tasks > 0) return 3
  return 4
}

export function fleetProjects(rows: readonly AgentCenterBoard[], query = ''): FleetProjectView[] {
  const keyword = query.trim().toLowerCase()
  return rows
    .map(row => fleetProjectView(row, query))
    .filter(view => {
      if (!keyword || view.error) return true
      if (view.projectName.toLowerCase().includes(keyword) || view.projectId.toLowerCase().includes(keyword)) return true
      return view.tasks.length > 0
    })
    .sort((left, right) => projectRank(left) - projectRank(right) || left.projectName.localeCompare(right.projectName))
}

/** 合计只累加读取成功的项目；失败项目单独计数，不把未知写成 0。 */
export function fleetTotals(rows: readonly AgentCenterBoard[]): FleetTotals {
  return rows.map(row => fleetProjectView(row)).reduce((sum, view) => {
    sum.projects += 1
    if (view.error) { sum.failedProjects += 1; return sum }
    sum.tasks += view.totals.tasks
    sum.review += view.totals.review
    sum.running += view.totals.running
    sum.blocked += view.totals.blocked
    sum.done += view.totals.done
    sum.pendingApprovals += view.totals.pendingApprovals
    return sum
  }, { projects: 0, failedProjects: 0, tasks: 0, review: 0, running: 0, blocked: 0, done: 0, pendingApprovals: 0 } as FleetTotals)
}

/* ---------- 协作图 ---------- */

export interface FleetStageNode {
  stage: string
  label: string
  state: StageSegment['state']
  stateLabel: string
  summary: string
  agents: string[]
  sessionId?: string
  artifacts: number
}

/** 阶段节点：状态与摘要直接取看板阶段轨道，Agent 名去重。 */
export function fleetStageNodes(task: TaskWorkflow): FleetStageNode[] {
  return buildStageRail(task).map(segment => {
    const agents = [...new Set(segment.nodes.map(node => node.agentName).filter((name): name is string => Boolean(name)))]
    const sessionId = segment.nodes.map(node => node.sessionId).filter(Boolean).at(-1)
    return {
      stage: segment.stage,
      label: segment.label,
      state: segment.state,
      stateLabel: segment.stateLabel,
      summary: segment.summary,
      agents,
      ...(sessionId ? { sessionId } : {}),
      artifacts: segment.artifacts,
    }
  })
}

export interface FleetGraphLink {
  from: string
  to: string
  state: FleetStageNode['state']
}

/** 任务卡到每个阶段节点的连线；节点顺序即阶段顺序。 */
export function fleetGraphLinks(taskId: string, stages: readonly FleetStageNode[]): FleetGraphLink[] {
  return stages.map(stage => ({ from: taskId, to: stage.stage, state: stage.state }))
}

export interface FleetGraphView {
  taskId: string
  stages: FleetStageNode[]
  links: FleetGraphLink[]
  /** 图里只画真正执行过的 Agent；没有会话的阶段不提供「打开会话」。 */
  hasSession: boolean
}

export function fleetGraph(task: TaskWorkflow): FleetGraphView {
  const stages = fleetStageNodes(task)
  return {
    taskId: task.ticket.ticketId,
    stages,
    links: fleetGraphLinks(task.ticket.ticketId, stages),
    hasSession: stages.some(stage => Boolean(stage.sessionId)),
  }
}

/** 画布依赖的节点 id 集合；测试用它校验连线两端都真实存在。 */
export function fleetNodeIds(graph: FleetGraphView): string[] {
  return [graph.taskId, ...graph.stages.map(stage => stage.stage)]
}
