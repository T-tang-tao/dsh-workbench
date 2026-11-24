import type { LegacyTicketSnapshot } from '../shared/ports.ts'
import type { Work, WorkTicketLink } from './model.ts'
import { workTicketLinkSchema } from './model.ts'

/**
 * Derive Ticket associations without mutating either aggregate.
 * Only explicit Ticket identity or an exact shared origin can establish a link;
 * project membership alone and title similarity are deliberately insufficient.
 */
export function projectLegacyTicketLinks(work: Work, tickets: readonly LegacyTicketSnapshot[]): WorkTicketLink[] {
  const projectIds = new Set(work.projectLinks.map(link => link.projectId))
  const sourceType = work.origin.sourceType
  const sourceId = work.origin.sourceId
  if (!sourceType || !sourceId || projectIds.size === 0) return []

  return tickets.flatMap(ticket => {
    if (!projectIds.has(ticket.projectId)) return []
    const directTicketMatch = sourceType === 'ticket' && sourceId === ticket.ticketId
    const originMatch = ticket.origin?.kind === sourceType && ticket.origin.id === sourceId
    const linkedAssetMatch = ticket.links.some(link => link.kind === sourceType && link.id === sourceId)
    const workLinkMatch = ticket.links.some(link => link.kind === 'work' && link.id === work.workId)
    if (!directTicketMatch && !originMatch && !linkedAssetMatch && !workLinkMatch) return []

    return [workTicketLinkSchema.parse({
      workId: work.workId,
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      title: ticket.title,
      status: ticket.status,
      stage: ticket.stage,
      ticketRevision: ticket.revision,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      matchKind: directTicketMatch ? 'ticket_source' : workLinkMatch ? 'work_link' : 'shared_origin',
      readOnly: true,
    })]
  }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.ticketId.localeCompare(right.ticketId))
}
