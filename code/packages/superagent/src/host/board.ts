import type { BoardStats, TicketStatus, TicketView } from '../shared/api.ts'

const ACTIVE: TicketStatus[] = ['ASSIGNED', 'IN_PROGRESS']
const BLOCKED: TicketStatus[] = ['BLOCKED', 'PAUSED']

/** Aggregates the board header metrics from the authoritative ticket records. */
export function boardStats(tickets: readonly TicketView[]): BoardStats {
  const stageTotal = tickets.reduce((sum, ticket) => sum + (ticket.stages.length || 1), 0)
  const stagePassed = tickets.reduce(
    (sum, ticket) => sum + ticket.stages.filter(stage => stage.status === 'PASSED').length,
    0,
  )
  return {
    total: tickets.length,
    running: tickets.filter(ticket => ACTIVE.includes(ticket.status)).length,
    review: tickets.filter(ticket => ticket.status === 'REVIEW').length,
    blocked: tickets.filter(ticket => BLOCKED.includes(ticket.status)).length,
    completed: tickets.filter(ticket => ticket.status === 'COMPLETED').length,
    percent: stageTotal === 0 ? 0 : Math.round((stagePassed / stageTotal) * 100),
  }
}

export function stageProgress(ticket: TicketView): { passed: number; total: number; percent: number } {
  const total = ticket.stages.length || 1
  const passed = ticket.stages.filter(stage => stage.status === 'PASSED').length
  return { passed, total, percent: Math.round((passed / total) * 100) }
}
