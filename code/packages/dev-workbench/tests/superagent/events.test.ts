import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChangeBus } from '../../src/superagent/host/events.ts'

afterEach(() => { vi.useRealTimers() })

describe('superagent change bus', () => {
  it('coalesces one burst into a single notification per ticket', () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const bus = new ChangeBus(change => seen.push(`${change.projectId}:${change.ticketId ?? ''}`))
    bus.push({ projectId: 'p', ticketId: 't1', kind: 'ticket.updated', at: '1' })
    bus.push({ projectId: 'p', ticketId: 't1', kind: 'ticket.updated', at: '2' })
    bus.push({ projectId: 'p', ticketId: 't2', kind: 'ticket.updated', at: '3' })
    vi.advanceTimersByTime(120)
    expect(seen.sort()).toEqual(['p:t1', 'p:t2'])
    bus.dispose()
  })

  it('drops changes without a project and stops after dispose', () => {
    vi.useFakeTimers()
    const seen: string[] = []
    const bus = new ChangeBus(change => seen.push(change.kind))
    bus.push({ projectId: '', ticketId: 't', kind: 'x', at: '1' })
    vi.advanceTimersByTime(120)
    expect(seen).toEqual([])
    bus.push({ projectId: 'p', ticketId: 't', kind: 'y', at: '2' })
    bus.dispose()
    vi.advanceTimersByTime(120)
    expect(seen).toEqual([])
  })
})
