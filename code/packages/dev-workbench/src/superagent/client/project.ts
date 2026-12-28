import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ProjectWorkflow, TicketView } from '../shared/api.ts'
import {
  taskKindLabel,
  ticketKindLabel,
  ticketStageLabel,
  ticketStatusLabel,
  ticketWaitingLabel,
} from '../../shared/task-labels.js'
import type { SuperagentStore } from './store.ts'
import { enterProject, type SuperagentServices } from './session.ts'

export interface ProjectTaskArtifact {
  kind: string
  id: string
  title: string
}

export interface ProjectTaskSource {
  kind: string
  label: string
  id: string
  title: string
}

/**
 * The workbench shows project tasks through a read-only client service. The
 * project page must not depend on the SuperAgent plugin's React internals, so
 * this module is the only place that turns Ticket rows into the small card
 * shape declared by the workbench.
 */
export interface ProjectTaskCard {
  ticketId: string
  title: string
  status: string
  stage: string
  updatedAt: string
  blockedReason?: string
  /** The task still needs the user or an agent to move it forward. */
  open: boolean
  /** 数据表里的中文标签：任务卡不再直接渲染 status/stage 裸值。 */
  statusLabel: string
  stageLabel: string
  taskTypeLabel: string
  waitingOnLabel?: string
  /** 来源资产（需求/方案/问题/缺陷/文档/工作任务）；没有 origin 时退回 sourceKind 文案。 */
  source?: ProjectTaskSource
  /** 来自 Ticket.links 的工作任务关联；用于从任务单跳到项目里的工作任务。 */
  work?: { id: string; title: string }
  /** 汇报后写入的真实项目资产链接；只有核验存在的资产才应显示为可打开。 */
  artifacts: ProjectTaskArtifact[]
}

/** Statuses that mean "this task is not finished yet". */
const OPEN_STATUSES = new Set(['READY', 'ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'BLOCKED', 'PAUSED'])

export interface SuperagentProjectApi {
  tickets(projectId: string): Promise<RemoteResult<TicketView[]>>
  /** 与生成的 Remote 签名一致：可选参数也必须按位置显式传入，否则 Remote arity 校验会拒绝调用。 */
  workflow(projectId: string, ticketId?: string): Promise<RemoteResult<ProjectWorkflow>>
}

/** REQ-006：驾驶舱同周期只取等待态投影，不把整张工作流快照搬过去。 */
export interface PendingTicketCard {
  ticketId: string
  projectId: string
  title: string
  status?: TicketView['status']
  revision?: number
  workIds?: string[]
  nextAction?: { kind: string; label: string; detail?: string }
  waitingOn?: string
  pendingApprovals: number
  updatedAt: string
}

export interface SuperagentProjectService {
  list(projectId: string): Promise<ProjectTaskCard[]>
  open(projectId: string, ticketId: string): Promise<void>
  workflow(projectId: string): Promise<PendingTicketCard[]>
}

export function isTaskOpen(ticket: Pick<TicketView, 'status'>): boolean {
  return OPEN_STATUSES.has(ticket.status)
}

export function toTaskCard(ticket: TicketView): ProjectTaskCard {
  const origin = ticket.origin
  const source: ProjectTaskSource | undefined = origin
    ? { kind: origin.kind, label: ticketKindLabel(origin.kind), id: origin.id, title: origin.title }
    : ticket.sourceKind
      ? { kind: ticket.sourceKind, label: ticket.sourceKind === 'chat' ? '主控会话' : ticket.sourceKind === 'work' ? '工作任务' : '工作台页面', id: '', title: '' }
      : undefined
  const workLink = ticket.links.find(link => link.kind === 'work')
  return {
    ticketId: ticket.ticketId,
    title: ticket.title,
    status: ticket.status,
    stage: ticket.stage,
    updatedAt: ticket.updatedAt,
    ...ticket.blockedReason ? { blockedReason: ticket.blockedReason } : {},
    open: isTaskOpen(ticket),
    statusLabel: ticketStatusLabel(ticket.status),
    stageLabel: ticketStageLabel(ticket.stage),
    taskTypeLabel: taskKindLabel(ticket.kind),
    ...ticket.waitingOn ? { waitingOnLabel: ticketWaitingLabel(ticket.waitingOn) } : {},
    ...source ? { source } : {},
    ...workLink ? { work: { id: workLink.id, title: workLink.title } } : {},
    artifacts: ticket.links
      .filter(link => link.kind !== 'text')
      .map(link => ({ kind: link.kind, id: link.id, title: link.title })),
  }
}

/** Open tasks first, then the most recently updated ones. */
export function sortTaskCards(cards: ProjectTaskCard[]): ProjectTaskCard[] {
  return [...cards].sort((left, right) => {
    if (left.open !== right.open) return left.open ? -1 : 1
    return right.updatedAt.localeCompare(left.updatedAt)
  })
}

export function createProjectService(
  api: SuperagentProjectApi,
  store: SuperagentStore,
  services: SuperagentServices,
): SuperagentProjectService {
  return {
    async list(projectId: string): Promise<ProjectTaskCard[]> {
      const result = await api.tickets(projectId)
      if (!result.ok) throw new Error(result.error.message)
      return sortTaskCards(result.value.map(toTaskCard))
    },
    async open(projectId: string, ticketId: string): Promise<void> {
      // Opening a card follows the same entry path the sidebar uses: the
      // project's orchestrator conversation plus the right-hand workflow board.
      await enterProject(store, services, projectId)
      await store.select(ticketId)
    },
    async workflow(projectId: string): Promise<PendingTicketCard[]> {
      const result = await api.workflow(projectId, undefined)
      if (!result.ok) throw new Error(result.error.message)
      if (result.value.project.id !== projectId || result.value.tasks.some(task=>task.ticket.projectId!==projectId)) throw new Error('任务工作流回执与当前项目不匹配')
      return result.value.tasks.map(task => ({
        ticketId: task.ticket.ticketId,
        projectId: task.ticket.projectId,
        title: task.ticket.title,
        status: task.ticket.status,
        revision: task.ticket.revision,
        workIds: [...new Set(task.ticket.links.filter(link => link.kind === 'work').map(link => link.id))],
        nextAction: task.nextAction,
        waitingOn: task.ticket.waitingOn,
        pendingApprovals: task.pendingApprovals,
        updatedAt: task.ticket.updatedAt,
      }))
    },
  }
}
