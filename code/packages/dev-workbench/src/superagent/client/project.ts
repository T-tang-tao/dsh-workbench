import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ProjectWorkflow, TicketView } from '../shared/api.ts'
import type { SuperagentStore } from './store.ts'
import { enterProject, type SuperagentServices } from './session.ts'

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
}

/** Statuses that mean "this task is not finished yet". */
const OPEN_STATUSES = new Set(['READY', 'ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'BLOCKED', 'PAUSED'])

export interface SuperagentProjectApi {
  tickets(projectId: string): Promise<RemoteResult<TicketView[]>>
  workflow(projectId: string): Promise<RemoteResult<ProjectWorkflow>>
}

/** REQ-006：驾驶舱同周期只取等待态投影，不把整张工作流快照搬过去。 */
export interface PendingTicketCard {
  ticketId: string
  projectId: string
  title: string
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
  return {
    ticketId: ticket.ticketId,
    title: ticket.title,
    status: ticket.status,
    stage: ticket.stage,
    updatedAt: ticket.updatedAt,
    ...ticket.blockedReason ? { blockedReason: ticket.blockedReason } : {},
    open: isTaskOpen(ticket),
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
      const result = await api.workflow(projectId)
      if (!result.ok) throw new Error(result.error.message)
      return result.value.tasks.map(task => ({
        ticketId: task.ticket.ticketId,
        projectId: task.ticket.projectId,
        title: task.ticket.title,
        waitingOn: task.ticket.waitingOn,
        pendingApprovals: task.pendingApprovals,
        updatedAt: task.ticket.updatedAt,
      }))
    },
  }
}
