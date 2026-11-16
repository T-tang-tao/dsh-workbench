import type { BoardStats, TicketStatus, TicketView } from '../shared/api.ts'

const ACTIVE: TicketStatus[] = ['ASSIGNED', 'IN_PROGRESS']
const BLOCKED: TicketStatus[] = ['BLOCKED']
const PAUSED: TicketStatus[] = ['PAUSED']

/**
 * Aggregates the board header metrics from the authoritative ticket records.
 * Every number is the length of a list the panel can open; there is no synthetic
 * completion percentage because stages are not comparable across tickets.
 */
export function boardStats(tickets: readonly TicketView[]): BoardStats {
  const queued = tickets.filter(ticket => (
    (ticket.status === 'READY' || ticket.status === 'REVIEW') && Boolean(ticket.queuedAt)
  )).length
  const review = tickets.filter(ticket => ticket.status === 'REVIEW' && !ticket.queuedAt).length
  const blocked = tickets.filter(ticket => BLOCKED.includes(ticket.status)).length
  const paused = tickets.filter(ticket => PAUSED.includes(ticket.status)).length
  return {
    total: tickets.length,
    running: tickets.filter(ticket => ACTIVE.includes(ticket.status)).length,
    queued,
    review,
    blocked,
    paused,
    completed: tickets.filter(ticket => ticket.status === 'COMPLETED').length,
    attention: review + blocked + paused,
  }
}

export function stageProgress(ticket: TicketView): { passed: number; total: number; percent: number } {
  const total = ticket.stages.length || 1
  const passed = ticket.stages.filter(stage => stage.status === 'PASSED').length
  return { passed, total, percent: Math.round((passed / total) * 100) }
}
