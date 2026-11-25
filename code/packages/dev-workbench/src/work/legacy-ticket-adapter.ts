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

  return tickets.flatMap(ticket => {
    // An explicit Ticket → Work link is authoritative on its own: a Work with no
    // project link must still show the Tickets created from its main control.
    const workLinkMatch = ticket.links.some(link => link.kind === 'work' && link.id === work.workId)
    const directTicketMatch = sourceType === 'ticket' && sourceId === ticket.ticketId
    const originMatch = Boolean(sourceType && sourceId && ticket.origin && ticket.origin.kind === sourceType && ticket.origin.id === sourceId)
    const linkedAssetMatch = Boolean(sourceType && sourceId) && ticket.links.some(link => link.kind === sourceType && link.id === sourceId)
    const legacyMatch = directTicketMatch || originMatch || linkedAssetMatch
    if (!workLinkMatch && !legacyMatch) return []
    // Legacy source matching keeps the old project-membership guard; an explicit
    // work link is intentionally checked without title or project inference.
    if (!workLinkMatch && (!sourceType || !sourceId || !projectIds.has(ticket.projectId))) return []
    if (legacyMatch && !projectIds.has(ticket.projectId)) return []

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
      ...(ticket.waitingOn ? { waitingOn: ticket.waitingOn } : {}),
      ...(ticket.open === undefined ? {} : { open: ticket.open }),
    })]
  }).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.ticketId.localeCompare(right.ticketId))
}
