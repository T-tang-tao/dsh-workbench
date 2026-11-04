import { describe, expect, it } from 'vitest'
import { boardStats, stageProgress } from '../src/host/board.ts'
import type { TicketView } from '../src/shared/api.ts'

function ticket(id: string, status: TicketView['status'], stages: TicketView['stages']): TicketView {
  return {
    ticketId: id, projectId: 'p', projectRoot: '/p', title: id, goal: 'g', kind: 'analysis', sourceKind: 'chat',
    status, stage: 'analysis', stages, acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'o', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', links: [],
  }
}

describe('board metrics', () => {
  it('counts tickets by state and averages passed stages', () => {
    const tickets = [
      ticket('a', 'IN_PROGRESS', [{ name: 'analysis', status: 'PASSED' }, { name: 'development', status: 'RUNNING' }]),
      ticket('b', 'REVIEW', [{ name: 'analysis', status: 'PASSED' }]),
      ticket('c', 'BLOCKED', [{ name: 'analysis', status: 'READY' }]),
      ticket('d', 'COMPLETED', [{ name: 'analysis', status: 'PASSED' }]),
    ]
    expect(boardStats(tickets)).toEqual({ total: 4, running: 1, review: 1, blocked: 1, completed: 1, percent: 60 })
  })

  it('reports per-ticket progress and never divides by zero', () => {
    expect(stageProgress(ticket('a', 'READY', [{ name: 'analysis', status: 'PASSED' }, { name: 'design', status: 'READY' }])))
      .toEqual({ passed: 1, total: 2, percent: 50 })
    expect(stageProgress(ticket('b', 'READY', [])).percent).toBe(0)
  })
})
