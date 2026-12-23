import type { BoardView } from '../../superagent/shared/api.js'

const STATES = new Set(['CREATED','PLANNING','READY','ASSIGNED','IN_PROGRESS','BLOCKED','PAUSED','REVIEW','COMPLETED','FAILED','CANCELLED'])

/** Only a complete, exact-project board can establish the acceptance denominator. */
export function projectAcceptanceMetrics(board: BoardView | undefined, projectId: string) {
  if (!board || board.project.id !== projectId || board.stats.total !== board.tickets.length) return null
  const ids = new Set<string>()
  for (const {ticket} of board.tickets) {
    if (!ticket.ticketId || ids.has(ticket.ticketId) || ticket.projectId !== projectId ||
      !STATES.has(ticket.status) || !Array.isArray(ticket.acceptance)) return null
    ids.add(ticket.ticketId)
  }
  const eligible = board.tickets.filter(({ticket}) => ticket.status !== 'CANCELLED' && ticket.acceptance.length > 0)
  const accepted = eligible.filter(({ticket}) => ticket.status === 'COMPLETED' && ticket.acceptance.every(ac => ac.status === 'met'))
  const pending = board.tickets.filter(({ticket}) => ticket.status === 'REVIEW' && ticket.stage === 'delivery' && !ticket.queuedAt)
  const otherReview = board.tickets.filter(({ticket}) => ticket.status === 'REVIEW' && ticket.stage !== 'delivery' && !ticket.queuedAt)
  const blocked = board.tickets.filter(({ticket}) => ticket.status === 'BLOCKED' || ticket.status === 'FAILED')
  const next = [...blocked, ...pending, ...otherReview, ...board.tickets.filter(({ticket}) => ticket.status === 'PAUSED' || ticket.waitingOn === 'human' || ticket.waitingOn === 'approval')]
    .sort((a,b) => a.ticket.priority.localeCompare(b.ticket.priority))[0]
  return { eligible, accepted, pending, blocked, otherReview, next }
}
