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

it('adds one human-waiting Ticket per ID to asset pending counts in the correct project', async () => {
  const { projectPendingCounts } = await import('../../src/client/modules/agentCenter/runtime-canvas-model.js')
  type Rows = Parameters<typeof projectPendingCounts>[0]
  const ticket = (ticketId: string, projectId: string, waitingOn: string, pendingApprovals = 0) => ({ ticket: { ticketId, projectId, waitingOn }, pendingApprovals })
  const rows = [
    { project: { id: 'qa' }, board: { tickets: [ticket('paused', 'qa', 'human'), ticket('paused', 'qa', 'human'), ticket('approval', 'qa', 'approval', 3), ticket('queue', 'qa', 'queue'), ticket('worker', 'qa', 'worker'), ticket('foreign', 'other', 'human')] } },
    { project: { id: 'other' }, board: { tickets: [ticket('start', 'other', 'start'), ticket('review', 'other', 'review')] } },
    { project: { id: 'outside' }, board: { tickets: [ticket('hidden', 'outside', 'human')] } },
  ] as unknown as Rows
  const assets = [{ id: 'qa', pending: 2 }, { id: 'other', pending: 3 }]
  const result = projectPendingCounts(rows, assets, true)
  expect(result.total).toBe(9)
  expect([...result.byProject]).toEqual([['qa', 4], ['other', 5]])
  const stale = projectPendingCounts([{ ...rows[0]!, stale: true }, rows[1]!], assets, true)
  expect(stale.total).toBeNull()
  expect([...stale.byProject]).toEqual([['qa', null], ['other', 5]])
  const unavailable = projectPendingCounts(rows, assets, false)
  expect(unavailable.total).toBeNull()
  expect([...unavailable.byProject]).toEqual([['qa', null], ['other', null]])
  expect(projectPendingCounts(rows, [{ id: 'qa', pending: null }], true).total).toBeNull()
  expect(projectPendingCounts(rows, [], false).total).toBe(0)
})


it('projects one fresh task row per project and ticket, with separate running, queued and completed groups', async () => {
  const model = await import('../../src/client/modules/agentCenter/runtime-canvas-model.js')
  const ticket = (projectId: string, ticketId: string, status: string, revision: number, updatedAt: string, active = false) => ({
    ticket: { projectId, ticketId, title: ticketId, status, revision, updatedAt }, progress: {passed:1,total:2,percent:50}, ...(active ? {activeAgent:{sessionId:'worker'}} : {})
  })
  const rows = [{project:{id:'P'},board:{tickets:[ticket('P','old','IN_PROGRESS',1,'2026-12-25',true),ticket('P','old','COMPLETED',2,'2026-12-26'),ticket('P','live','IN_PROGRESS',1,'2026-12-27',true),ticket('P','waiting','ASSIGNED',1,'2026-12-26'),ticket('P','cancelled','CANCELLED',1,'2026-12-28'),ticket('P','review','REVIEW',1,'2026-12-28'),ticket('X','foreign','COMPLETED',1,'2026-12-28')]}}, {project:{id:'Q'},board:{tickets:[ticket('Q','old','COMPLETED',1,'2026-12-28')]}}] as unknown as Parameters<typeof model.runtimeOverviewCounts>[0]
  const groups = model.runtimeOverviewTasks(rows,['P','Q'])
  expect(groups && Object.fromEntries(Object.entries(groups).map(([key,value])=>[key,value.map(row=>`${row.projectId}:${row.item.ticket.ticketId}`)]))).toEqual({running:['P:live'],queued:['P:waiting'],completed:['Q:old','P:old']})
  expect(model.runtimeOverviewCounts(rows,['P','Q'])).toEqual({running:1,queued:1})
  expect(model.runtimeOverviewTasks(rows,['P','missing'])).toBeNull()
  expect(model.runtimeOverviewTasks([{...rows[0]!,stale:true}],['P'])).toBeNull()
  expect(model.runtimeOverviewTasks([],[])).toEqual({running:[],queued:[],completed:[]})
})
