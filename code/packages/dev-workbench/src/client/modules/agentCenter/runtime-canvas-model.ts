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

/** Count only readable boards within the same workspace, not test process records. */
export function runtimeOverviewCounts(rows: readonly CountRow[], projectIds: readonly string[]) {
  const counts = { running: 0, queued: 0 }
  const byId = new Map(rows.map(row => [row.project.id, row]))
  for (const id of new Set(projectIds)) {
    const row = byId.get(id)
    if (!row?.board || row.stale || row.error) return null
    const tasks = new Map((row.board.tasks ?? []).map(task => [task.ticket.ticketId, task]))
    for (const ticket of row.board.tickets) {
      if (ticket.ticket.projectId && ticket.ticket.projectId !== id) continue
      const bucket = runtimeTaskBucket(ticket, tasks.get(ticket.ticket.ticketId), true)
      if (bucket === 'running' || bucket === 'queued') counts[bucket]++
    }
  }
  return counts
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
