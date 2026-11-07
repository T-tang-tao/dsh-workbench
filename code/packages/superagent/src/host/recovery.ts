import type { AssignmentRecord, SessionRecord, TicketRecord } from './schema.ts'

/**
 * Store surface needed to reconcile assignments left over by a previous host process.
 * Kept structural so the recovery logic can be tested without booting the service.
 */
export interface RecoveryStore {
  tickets(): TicketRecord[]
  assignments(ticketId: string): AssignmentRecord[]
  updateAssignment(assignmentId: string, update: (current: AssignmentRecord) => AssignmentRecord): Promise<unknown>
  updateSession(sessionId: string, update: (current: SessionRecord) => SessionRecord): Promise<unknown>
}

/**
 * End every in-flight assignment from a previous host boot.
 *
 * A crashed host leaves `RUNNING`/`DISPATCHING` assignments behind, and
 * `activeWorkers()` counts them towards `maxConcurrentWorkers`. When the owning
 * ticket is already `BLOCKED` (for example because an earlier recovery blocked
 * it) the ticket never re-enters the active set, so nothing ends the assignment:
 * the worker slot stays occupied forever and every new start is queued behind a
 * worker that does not exist. Reconciling assignments must therefore ignore the
 * ticket status — it is the assignment, not the ticket, that holds a slot.
 */
export async function endStaleAssignments(store: RecoveryStore, now: string, ticketIds?: string[]): Promise<string[]> {
  const interrupted: string[] = []
  const only = ticketIds ? new Set(ticketIds) : undefined
  for (const ticket of store.tickets()) {
    // A targeted release is used when a live Ticket gets blocked (approval gate):
    // the worker must stop counting towards the slot immediately, not on next boot.
    if (only && !only.has(ticket.ticketId)) continue
    for (const assignment of store.assignments(ticket.ticketId)) {
      if (assignment.status !== 'RUNNING' && assignment.status !== 'DISPATCHING') continue
      await store
        .updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED', endReason: 'INTERRUPTED', endedAt: now }))
        .catch(() => undefined)
      if (assignment.currentSessionId) {
        await store
          .updateSession(assignment.currentSessionId, current => ({ ...current, status: 'INTERRUPTED', endedAt: now }))
          .catch(() => undefined)
      }
      interrupted.push(assignment.assignmentId)
    }
  }
  return interrupted
}
