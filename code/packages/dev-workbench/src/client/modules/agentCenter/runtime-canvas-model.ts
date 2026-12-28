import type { BoardTicketView, TaskWorkflow, TicketView } from '../../../superagent/shared/api.js'
import { isPendingTicket } from '../../../superagent/client/collab.js'

export type FlowTone = 'reference' | 'pending' | 'running' | 'done' | 'attention' | 'unknown'
export type RuntimeBucket = 'running' | 'attention' | 'queued' | 'ready' | 'ended' | 'unknown'

export function runtimeNodeTone(node: {
  status: string
  attempts?: readonly { status: string; sessionId?: string; endedAt?: string }[]
}, fresh: boolean): FlowTone {
  if (['PASSED', 'COMPLETED', 'SUCCEEDED', 'IMPORTED'].includes(node.status)) return 'done'
  if (['FAILED', 'BLOCKED', 'PAUSED'].includes(node.status)) return 'attention'
  if (!['PENDING','READY','RUNNING','REVIEW','SKIPPED','CANCELLED','ASSIGNED','DISPATCHING','WAITING'].includes(node.status)) return 'unknown'
  const active = node.attempts?.some(attempt => attempt.status === 'RUNNING' && !!attempt.sessionId && !attempt.endedAt)
  if (active) return fresh ? 'running' : 'unknown'
  if (node.status === 'REVIEW') return 'attention'
  return 'pending'
}

export function runtimeBucket(ticket: Pick<TicketView, 'status' | 'waitingOn' | 'queuedAt'>, running: boolean): RuntimeBucket {
  if (['COMPLETED', 'CANCELLED'].includes(ticket.status)) return 'ended'
  if (['FAILED', 'BLOCKED', 'PAUSED'].includes(ticket.status)) return 'attention'
  if (!['CREATED','PLANNING','READY','ASSIGNED','IN_PROGRESS','REVIEW'].includes(ticket.status)) return 'unknown'
  if (ticket.waitingOn === 'approval' || ticket.waitingOn === 'human') return 'attention'
  if (ticket.queuedAt || ticket.waitingOn === 'queue') return 'queued'
  if (running) return ['ASSIGNED','IN_PROGRESS','REVIEW'].includes(ticket.status) ? 'running' : 'unknown'
  if (ticket.status === 'REVIEW') return 'attention'
  if (ticket.status === 'ASSIGNED') return 'queued'
  if (ticket.status === 'IN_PROGRESS') return 'unknown'
  return 'ready'
}


export function runtimeTaskBucket(summary: BoardTicketView, task: TaskWorkflow | undefined, fresh: boolean): RuntimeBucket {
  const running = fresh && Boolean(summary.activeAgent?.sessionId || task?.nodes.some(node =>
    node.kind !== 'orchestrator' && runtimeNodeTone(node, true) === 'running'))
  return runtimeBucket(summary.ticket, running)
}

type CountRow = { project: { id: string }; board?: { tickets: readonly BoardTicketView[]; tasks?: readonly TaskWorkflow[] }; stale?: boolean; error?: string }

export type OverviewTaskGroup = 'running' | 'queued' | 'completed'
export type OverviewTaskRow = { projectId: string; item: BoardTicketView }
export type OverviewTaskGroups = Record<OverviewTaskGroup, OverviewTaskRow[]>

/** One scoped, fresh snapshot drives both counts and visible task rows. Never count cancelled tickets as completed. */
export function runtimeOverviewTasks(rows: readonly CountRow[], projectIds: readonly string[]): OverviewTaskGroups | null {
  const groups: OverviewTaskGroups = { running: [], queued: [], completed: [] }
  const byId = new Map(rows.map(row => [row.project.id, row]))
  for (const id of new Set(projectIds)) {
    const row = byId.get(id)
    if (!row?.board || row.stale || row.error) return null
    const tasks = new Map((row.board.tasks ?? []).filter(task => !task.ticket.projectId || task.ticket.projectId === id).map(task => [task.ticket.ticketId, task]))
    const tickets = new Map<string, BoardTicketView>()
    for (const item of row.board.tickets) {
      const ticket = item.ticket
      if (!ticket.ticketId || (ticket.projectId && ticket.projectId !== id)) continue
      const previous = tickets.get(ticket.ticketId)
      if (!previous || (ticket.revision ?? 0) > (previous.ticket.revision ?? 0) ||
        ((ticket.revision ?? 0) === (previous.ticket.revision ?? 0) && (ticket.updatedAt || '') > (previous.ticket.updatedAt || ''))) tickets.set(ticket.ticketId, item)
    }
    for (const item of tickets.values()) {
      const bucket = runtimeTaskBucket(item, tasks.get(item.ticket.ticketId), true)
      const group = item.ticket.status === 'COMPLETED' ? 'completed' : bucket === 'running' || bucket === 'queued' ? bucket : undefined
      if (group) groups[group].push({ projectId: id, item })
    }
  }
  for (const group of Object.values(groups)) group.sort((a,b) =>
    (b.item.ticket.updatedAt || '').localeCompare(a.item.ticket.updatedAt || '') ||
    a.projectId.localeCompare(b.projectId) || a.item.ticket.ticketId.localeCompare(b.item.ticket.ticketId))
  return groups
}

/** Count only readable boards within the same workspace, not test process records. */
export function runtimeOverviewCounts(rows: readonly CountRow[], projectIds: readonly string[]) {
  const groups = runtimeOverviewTasks(rows, projectIds)
  return groups ? { running: groups.running.length, queued: groups.queued.length } : null
}

/** Match the decision cockpit's human-wait predicate while retaining the asset item count. */
export function projectPendingCounts(rows: readonly CountRow[], assets: readonly { id: string; pending: number | null }[], fresh: boolean) {
  const byProject = new Map<string, number | null>()
  const byId = new Map(rows.map(row => [row.project.id, row]))
  for (const asset of assets) {
    const row = byId.get(asset.id)
    if (asset.pending === null || !fresh || !row?.board || row.stale || row.error) {
      byProject.set(asset.id, null)
      continue
    }
    const pending = new Set(row.board.tickets.filter(item => item.ticket.projectId === asset.id && isPendingTicket(item.ticket, item.pendingApprovals)).map(item => item.ticket.ticketId))
    byProject.set(asset.id, asset.pending + pending.size)
  }
  const values = [...byProject.values()]
  const total = values.some(value => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
  return { total, byProject }
}
