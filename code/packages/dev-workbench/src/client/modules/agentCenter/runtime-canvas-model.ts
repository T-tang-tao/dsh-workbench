import type { TicketView } from '../../../superagent/shared/api.js'

export type FlowTone = 'reference' | 'pending' | 'running' | 'done' | 'attention' | 'unknown'
export type RuntimeBucket = 'running' | 'attention' | 'queued' | 'ready' | 'ended' | 'unknown'

export function runtimeNodeTone(node: {
  status: string
  attempts?: readonly { status: string; sessionId?: string; endedAt?: string }[]
}, fresh: boolean): FlowTone {
  if (['PASSED', 'COMPLETED', 'SUCCEEDED', 'IMPORTED'].includes(node.status)) return 'done'
  if (['FAILED', 'BLOCKED', 'PAUSED'].includes(node.status)) return 'attention'
  const active = node.attempts?.some(attempt => attempt.status === 'RUNNING' && !!attempt.sessionId && !attempt.endedAt)
  if (active) return fresh ? 'running' : 'unknown'
  if (node.status === 'REVIEW') return 'attention'
  return 'pending'
}

export function runtimeBucket(ticket: Pick<TicketView, 'status' | 'waitingOn' | 'queuedAt'>, running: boolean): RuntimeBucket {
  if (['COMPLETED', 'CANCELLED'].includes(ticket.status)) return 'ended'
  if (['FAILED', 'BLOCKED', 'PAUSED'].includes(ticket.status)) return 'attention'
  if (ticket.queuedAt || ticket.waitingOn === 'queue') return 'queued'
  if (running) return 'running'
  if (ticket.status === 'REVIEW' || ticket.waitingOn === 'approval' || ticket.waitingOn === 'human') return 'attention'
  if (ticket.status === 'ASSIGNED') return 'queued'
  if (ticket.status === 'IN_PROGRESS') return 'unknown'
  return 'ready'
}
