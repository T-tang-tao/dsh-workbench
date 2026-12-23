import { describe, it, expect } from 'vitest'
import { runtimeBucket, runtimeNodeTone } from '../../src/client/modules/agentCenter/runtime-canvas-model.js'

describe('runtime canvas projection', () => {
  it('does not animate a dispatch or a historical session', () => {
    expect(runtimeNodeTone({ status: 'RUNNING', attempts: [{ status: 'DISPATCHING' }] }, true)).toBe('pending')
    expect(runtimeNodeTone({ status: 'RUNNING', attempts: [{ status: 'RUNNING', sessionId: 's', endedAt: '2026-12-10' }] }, true)).toBe('pending')
  })
  it('animates only confirmed execution and never stale data', () => {
    const node = { status: 'RUNNING', attempts: [{ status: 'RUNNING', sessionId: 's' }] }
    expect(runtimeNodeTone(node, true)).toBe('running')
    expect(runtimeNodeTone(node, false)).toBe('unknown')
  })
  it('distinguishes a reviewer actively executing from a human approval wait', () => {
    expect(runtimeNodeTone({ status: 'REVIEW', attempts: [{ status: 'RUNNING', sessionId: 'review' }] }, true)).toBe('running')
    expect(runtimeNodeTone({ status: 'REVIEW', attempts: [] }, true)).toBe('attention')
  })
  it('never labels an unknown or contradictory state as ready or running', () => {
    expect(runtimeBucket({ status: 'FUTURE_STATUS' as never }, false)).toBe('unknown')
    expect(runtimeBucket({ status: 'FUTURE_STATUS' as never }, true)).toBe('unknown')
    expect(runtimeBucket({ status: 'READY' }, true)).toBe('unknown')
    expect(runtimeBucket({ status: 'IN_PROGRESS', waitingOn:'approval' }, true)).toBe('attention')
    expect(runtimeNodeTone({ status: 'FUTURE_STATUS', attempts: [{ status:'RUNNING',sessionId:'s' }] }, true)).toBe('unknown')
  })

  it('puts each task in one operational group', () => {
    expect(runtimeBucket({ status: 'IN_PROGRESS' }, false)).toBe('unknown')
    expect(runtimeBucket({ status: 'ASSIGNED' }, false)).toBe('queued')
    expect(runtimeBucket({ status: 'IN_PROGRESS' }, true)).toBe('running')
    expect(runtimeBucket({ status: 'REVIEW', waitingOn: 'approval' }, false)).toBe('attention')
    expect(runtimeBucket({ status: 'FAILED' }, false)).toBe('attention')
    expect(runtimeBucket({ status: 'COMPLETED' }, false)).toBe('ended')
  })
})


it('counts the same fresh Agent tasks as the runtime canvas, not queued or inaccessible projects', async () => {
  const { runtimeOverviewCounts } = await import('../../src/client/modules/agentCenter/runtime-canvas-model.js')
  type Rows = Parameters<typeof runtimeOverviewCounts>[0]
  const rows = [
    { project: { id: 'qa' }, board: { tickets: [
      { ticket: { ticketId: 'one', status: 'IN_PROGRESS' }, activeAgent: { sessionId: 'worker' } },
      { ticket: { ticketId: 'two', status: 'ASSIGNED' } },
      { ticket: { ticketId: 'three', status: 'BLOCKED' }, activeAgent: { sessionId: 'ended' } },
      { ticket: { ticketId: 'four', status: 'IN_PROGRESS' } },
    ] } },
    { project: { id: 'other' }, board: { tickets: [{ ticket: { ticketId: 'five', status: 'IN_PROGRESS' }, activeAgent: { sessionId: 'other-worker' } }] } },
  ] as unknown as Rows
  expect(runtimeOverviewCounts(rows, ['qa'])).toEqual({ running: 1, queued: 1 })
  expect(runtimeOverviewCounts([{ ...rows[0]!, stale: true }], ['qa'])).toBeNull()
  expect(runtimeOverviewCounts([{ ...rows[0]!, error: 'failed' }], ['qa'])).toBeNull()
  expect(runtimeOverviewCounts(rows, ['qa','missing'])).toBeNull()
})
