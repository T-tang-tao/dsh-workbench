import { describe, expect, it } from 'vitest'
import { countActiveWorkers, endStaleAssignments, type RecoveryStore } from '../../src/superagent/host/recovery.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const NOW = '2026-11-07T06:00:00.000Z'

type FakeStores = {
  store: RecoveryStore
  assignments: AssignmentRecord[]
  sessions: SessionRecord[]
}

function fake(ticketStatus: string, assignmentStatus: string): FakeStores {
  const assignments = [{
    assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stepId: 'step-1',
    status: assignmentStatus, currentSessionId: 'sess-1',
  }] as unknown as AssignmentRecord[]
  const sessions = [{ sessionId: 'sess-1', ticketId: 'SA-1', status: 'RUNNING' }] as unknown as SessionRecord[]
  const tickets = [{ ticketId: 'SA-1', status: ticketStatus, plan: [], stages: [], links: [], acceptance: [], attempts: 0 }] as unknown as TicketRecord[]
  const store: RecoveryStore = {
    tickets: () => tickets,
    assignments: () => assignments,
    updateAssignment: async (id, update) => {
      const index = assignments.findIndex(item => item.assignmentId === id)
      assignments[index] = update(assignments[index])
    },
    updateSession: async (id, update) => {
      const index = sessions.findIndex(item => item.sessionId === id)
      sessions[index] = update(sessions[index])
    },
  }
  return { store, assignments, sessions }
}

describe('assignment recovery frees worker slots', () => {
  it('ends a RUNNING assignment even when its ticket is already BLOCKED', async () => {
    const { store, assignments, sessions } = fake('BLOCKED', 'RUNNING')
    const interrupted = await endStaleAssignments(store, NOW)
    expect(interrupted).toEqual(['asg-1'])
    expect(assignments[0].status).toBe('ENDED')
    expect(assignments[0].endReason).toBe('INTERRUPTED')
    expect(sessions[0].status).toBe('INTERRUPTED')
  })

  it('ends a DISPATCHING assignment of an active ticket', async () => {
    const { store, assignments } = fake('IN_PROGRESS', 'DISPATCHING')
    expect(await endStaleAssignments(store, NOW)).toEqual(['asg-1'])
    expect(assignments[0].status).toBe('ENDED')
  })

  it('leaves finished assignments alone', async () => {
    const { store, assignments } = fake('READY', 'ENDED')
    expect(await endStaleAssignments(store, NOW)).toEqual([])
    expect(assignments[0].status).toBe('ENDED')
    expect(assignments[0].endReason).toBeUndefined()
  })

  it('releases only the blocked ticket when a ticket filter is given', async () => {
    const first = fake('IN_PROGRESS', 'RUNNING')
    const second = fake('IN_PROGRESS', 'RUNNING')
    const other = second.assignments[0]
    other.assignmentId = 'asg-2'
    other.ticketId = 'SA-2'
    ;(second.assignments[0] as unknown as { ticketId: string }).ticketId = 'SA-2'
    // Both tickets share the same fake shape, so rebuild the ticket list to hold two.
    const tickets = [
      { ticketId: 'SA-1', status: 'BLOCKED' },
      { ticketId: 'SA-2', status: 'IN_PROGRESS' },
    ] as unknown as TicketRecord[]
    const assignmentsById = new Map<string, AssignmentRecord[]>([['SA-1', first.assignments], ['SA-2', second.assignments]])
    const store: RecoveryStore = {
      tickets: () => tickets,
      assignments: ticketId => assignmentsById.get(ticketId) ?? [],
      updateAssignment: async (id, update) => {
        for (const list of assignmentsById.values()) {
          const index = list.findIndex(item => item.assignmentId === id)
          if (index >= 0) list[index] = update(list[index])
        }
      },
      updateSession: async () => undefined,
    }
    expect(await endStaleAssignments(store, NOW, ['SA-1'])).toEqual(['asg-1'])
    expect(first.assignments[0].status).toBe('ENDED')
    expect(second.assignments[0].status).toBe('RUNNING')
  })
})

describe('worker slot accounting', () => {
  it('does not count an assignment whose ticket is already blocked', () => {
    const tickets = [{ ticketId: 'SA-1', status: 'BLOCKED' }]
    const assignments = [{ ticketId: 'SA-1', status: 'RUNNING' }]
    expect(countActiveWorkers(tickets, assignments)).toBe(0)
  })

  it('counts a live worker of an in-progress ticket', () => {
    expect(countActiveWorkers(
      [{ ticketId: 'SA-1', status: 'IN_PROGRESS' }],
      [{ ticketId: 'SA-1', status: 'RUNNING' }],
    )).toBe(1)
  })

  it('counts dispatching and review work but never finished assignments', () => {
    const tickets = [
      { ticketId: 'SA-1', status: 'REVIEW' },
      { ticketId: 'SA-2', status: 'COMPLETED' },
    ]
    const assignments = [
      { ticketId: 'SA-1', status: 'DISPATCHING' },
      { ticketId: 'SA-2', status: 'RUNNING' },
      { ticketId: 'SA-2', status: 'ENDED' },
    ]
    expect(countActiveWorkers(tickets, assignments)).toBe(1)
  })
})
