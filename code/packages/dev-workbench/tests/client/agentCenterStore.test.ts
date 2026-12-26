import { describe, expect, it, vi } from 'vitest'
import { AgentCenterStore, createAgentCenterStore } from '../../src/client/modules/agentCenter/agentCenterStore.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { AgentCenterService } from '../../src/superagent/client/agentCenter.ts'
import type { BoardStats, BoardView, RunCenterView, TicketDetailView } from '../../src/superagent/shared/api.ts'

/** 归属：REQ-029 客户端缓存/竞态；只测 store 行为，不测 UI。 */

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const project = (id: string): BoardView['project'] => ({ id, name: id, projectRoot: `H:/${id}` })

function stats(patch: Partial<BoardStats> = {}): BoardStats {
  return { total: 0, running: 0, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0, ...patch }
}

function board(projectId: string, patch: { stats?: BoardStats; workers?: number; maxWorkers?: number; queue?: number } = {}): BoardView {
  return {
    project: project(projectId),
    autonomy: 'confirm',
    tickets: [],
    stats: patch.stats ?? stats({ total: 1 }),
    health: {
      workers: patch.workers ?? 0,
      maxWorkers: patch.maxWorkers ?? 1,
      queue: patch.queue ?? 0,
      effectsPending: 0,
      effectsFailed: 0,
    },
    orchestratorSessionId: `sa-orchestrator-${projectId}`,
    revision: 1,
    updatedAt: '2026-11-24T10:00:00+08:00',
    tasks: [],
  }
}

function detail(ticketId: string, projectId = 'p1'): TicketDetailView {
  return {
    ticket: { ticketId, projectId, title: ticketId } as TicketDetailView['ticket'],
    assignments: [], sessions: [], reports: [], reviews: [], mandates: [], approvals: [], deliverables: [],
    events: [], messages: [], notifications: [],
  }
}

function runCenter(projectId: string): RunCenterView {
  return {
    project: project(projectId),
    summary: { total: 0, active: 0, attention: 0, terminal: 0, leasedResources: 0 },
    runs: [],
    events: [],
  } as unknown as RunCenterView
}

function service(overrides: Partial<AgentCenterService> = {}): AgentCenterService {
  const base = {
    catalog: async () => [],
    team: async () => ({ agents: [], capabilities: {} as never, maxConcurrentWorkers: 1 }),
    boards: async () => [{ project: project('p1'), board: board('p1') }],
    board: async (projectId: string) => board(projectId),
    workflow: async (projectId: string) => workflow(projectId),
    ticket: async (ticketId: string) => detail(ticketId),
    runCenter: async (projectId: string) => runCenter(projectId),
    openOrchestrator: async () => {},
    action: async () => {},
    retry: async () => {},
    startReview: async () => {},
    decide: async () => {},
    approve: async () => {},
    policy: async () => ({}) as never,
    savePolicy: async () => ({}) as never,
    prompts: async () => ({}) as never,
    savePrompts: async () => ({}) as never,
  } as unknown as AgentCenterService
  return { ...base, ...overrides }
}

describe('Agent Center store overview', () => {
  it('loads summaries and workspace from real board rows, taking global worker limit once', async () => {
    const store = createAgentCenterStore(service({
      boards: async () => [
        { project: project('p1'), board: board('p1', { workers: 1, maxWorkers: 1, queue: 2 }) },
        { project: project('p2'), board: board('p2', { workers: 1, maxWorkers: 1, queue: 3 }) },
      ],
    }))
    await store.connect()
    const snap = store.snapshot()
    expect(snap.summaries).toHaveLength(2)
    expect(snap.workspace?.projects.map(item => item.id)).toEqual(['p1', 'p2'])
    expect(snap.workspace?.maxConcurrentWorkers).toBe(1)
    const health = store.workspaceHealth()
    expect(health.runningSlots).toBe(1)
    expect(health.queue).toBe(5)
    expect(health.projects).toBe(2)
  })

  it('retains the last good board for a project that fails on refresh', async () => {
    const first = board('p1', { stats: stats({ total: 4 }) })
    let failing = false
    const store = createAgentCenterStore(service({
      boards: async () => failing
        ? [{ project: project('p1'), error: '项目看板读取失败' }]
        : [{ project: project('p1'), board: first }],
    }))
    await store.connect()
    expect(store.summariesView()[0].counts?.total).toBe(4)
    failing = true
    await store.loadOverview()
    expect(store.summariesView()[0].counts?.total).toBe(4)
    expect(store.summariesView()[0].error).toContain('项目看板读取失败')
    expect(store.summariesView()[0].stale).toBe(true)
  })

  it('keeps a previous successful snapshot when the whole overview refresh fails', async () => {
    let calls = 0
    const store = createAgentCenterStore(service({
      boards: async () => {
        calls += 1
        if (calls > 1) throw new Error('workspace 不可读')
        return [{ project: project('p1'), board: board('p1', { stats: stats({ total: 2 }) }) }]
      },
    }))
    await store.connect()
    expect(store.summariesView()[0].counts?.total).toBe(2)
    await store.loadOverview()
    expect(store.snapshot().overviewError).toContain('workspace 不可读')
    expect(store.snapshot().overviewStale).toBe(true)
    expect(store.summariesView()[0].counts?.total).toBe(2)
  })
})

describe('Agent Center store project races', () => {
  it.each(['tickets', 'tasks'] as const)('rejects foreign %s inside a matching project envelope', async field => {
    const mixed = { ...board('p1'), [field]: [{ ticket: detail('foreign', 'p2').ticket }] } as BoardView
    const store = createAgentCenterStore(service({
      boards: async () => [{ project: project('p1'), board: mixed }],
      board: async () => mixed,
    }))
    await store.connect()
    await store.openProject('p1')
    expect(store.snapshot().summaries[0].board).toBeUndefined()
    expect(store.snapshot().board).toBeUndefined()
    expect(store.snapshot().projectError).toContain('不一致')
  })

  it('never replaces a valid run snapshot with mixed-project rows', async () => {
    const good = runCenter('p1')
    const mixed = { ...good, runs: [{ projectId: 'p2', ticketId: 'foreign' }] } as RunCenterView
    const store = createAgentCenterStore(service({ runCenter: vi.fn().mockResolvedValueOnce(good).mockResolvedValue(mixed) }))
    await store.openProject('p1')
    await store.loadRunCenter()
    await store.loadRunCenter()
    expect(store.snapshot().runCenter).toBe(good)
    expect(store.snapshot().runCenterError).toContain('不一致')
  })

  it('discards a slower previous project response after switching projects', async () => {
    const slowBoard = deferred<BoardView>()
    const store = createAgentCenterStore(service({
      board: async projectId => projectId === 'p1' ? slowBoard.promise : board(projectId),
    }))
    const first = store.openProject('p1')
    await Promise.resolve()
    const second = store.openProject('p2')
    await second
    slowBoard.resolve(board('p1'))
    await first
    expect(store.snapshot().projectId).toBe('p2')
    expect(store.snapshot().board?.project.id).toBe('p2')
  })

  it('keeps a previously loaded project snapshot when a refresh fails', async () => {
    let boardCalls = 0
    const store = createAgentCenterStore(service({
      board: async projectId => { boardCalls += 1; if (boardCalls > 1) throw new Error('超时'); return board(projectId) },
    }))
    await store.openProject('p1')
    expect(store.snapshot().board).toBeDefined()
    await store.refreshProject(true)
    expect(store.snapshot().projectStale).toBe(true)
    expect(store.snapshot().projectError).toContain('超时')
    expect(store.snapshot().board?.project.id).toBe('p1')
  })
})

describe('Agent Center store details and actions', () => {
  it('does not let a slower ticket detail overwrite the newer selection', async () => {
    const slowA = deferred<TicketDetailView>()
    const fastB = deferred<TicketDetailView>()
    const store = createAgentCenterStore(service({
      ticket: async ticketId => ticketId === 'A' ? slowA.promise : fastB.promise,
    }))
    const selectA = store.selectTicket('A')
    const selectB = store.selectTicket('B')
    fastB.resolve(detail('B'))
    await selectB
    slowA.resolve(detail('A'))
    await selectA
    expect(store.snapshot().detailTicketId).toBe('B')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('B')
  })

  it('discards late project A detail and run replies on switching to B', async () => {
    const slowDetail = deferred<TicketDetailView>()
    const slowRun = deferred<RunCenterView>()
    const store = createAgentCenterStore(service({ ticket: async () => slowDetail.promise, runCenter: async () => slowRun.promise }))
    await store.openProject('p1')
    const loading = store.selectTicket('A'); const runs = store.loadRunCenter()
    await store.openProject('p2')
    slowDetail.resolve(detail('A','p1')); slowRun.resolve(runCenter('p1'))
    await Promise.all([loading,runs])
    expect(store.snapshot()).toMatchObject({ projectId: 'p2', detailLoading: false, runCenterLoading: false })
    expect(store.snapshot().detail).toBeUndefined(); expect(store.snapshot().runCenter).toBeUndefined()
  })

  it('rejects wrong ticket/project response and allows retry in place', async () => {
    let current = detail('WRONG','p2')
    const store = createAgentCenterStore(service({ ticket: async () => current }))
    await store.openProject('p1'); await store.selectTicket('A')
    expect(store.snapshot().detail).toBeUndefined(); expect(store.snapshot().detailLoading).toBe(false)
    expect(store.snapshot().detailTicketId).toBe('A'); expect(store.snapshot().detailError).toBeTruthy()
    current = detail('A','p1'); await store.selectTicket('A')
    expect(store.snapshot().detail?.ticket).toMatchObject({ ticketId:'A', projectId:'p1' }); expect(store.snapshot().detailError).toBeUndefined()
  })

  it('does not accept a board or run response for the wrong project', async () => {
    const store = createAgentCenterStore(service({ board: async () => board('p2'), runCenter: async () => runCenter('p2') }))
    await store.openProject('p1'); await store.loadRunCenter()
    expect(store.snapshot().board).toBeUndefined(); expect(store.snapshot().projectError).toBeTruthy()
    expect(store.snapshot().runCenter).toBeUndefined(); expect(store.snapshot().runCenterError).toBeTruthy()
  })

  it('times out an unanswered detail and permits retry without accepting its late reply', async () => {
    vi.useFakeTimers()
    try {
      const never = deferred<TicketDetailView>(); let first = true
      const store = createAgentCenterStore(service({ ticket: async () => first ? never.promise : detail('A','p1') }))
      await store.openProject('p1'); const pending = store.selectTicket('A')
      await vi.advanceTimersByTimeAsync(16000); await pending
      expect(store.snapshot().detailLoading).toBe(false); expect(store.snapshot().detailError).toContain('超时')
      first = false; await store.selectTicket('A'); never.resolve(detail('WRONG','p2')); await Promise.resolve()
      expect(store.snapshot().detail?.ticket.ticketId).toBe('A'); expect(store.snapshot().detailError).toBeUndefined()
    } finally { vi.useRealTimers() }
  })

  it('rejects a wrong-project board in the workspace overview', async () => {
    const store = createAgentCenterStore(service({ boards: async () => [{ project:project('p1'), board:board('p2') }] }))
    await store.connect()
    expect(store.snapshot().summaries[0].board).toBeUndefined()
    expect(store.snapshot().summaries[0].error).toBeTruthy()
  })

  it('does not surface a late action failure from the previous project', async () => {
    const slow = deferred<void>()
    const store = createAgentCenterStore(service({ action: async () => slow.promise }))
    await store.openProject('p1'); const action = store.action('A','start'); await store.openProject('p2')
    slow.reject(new Error('project A only')); await action
    expect(store.snapshot().actionError).toBeUndefined(); expect(store.snapshot().actionBusy).toBeUndefined()
  })

  it('refreshes a durable pending handoff after an action error and refuses stale revisions or projects', async () => {
    let revision=1
    const confirm=vi.fn(async()=>{revision=2;throw new Error('remote checkpoint changed')})
    const store=createAgentCenterStore(service({
      ticket:async id=>{const value=detail(id);return {...value,ticket:{...value.ticket,revision}}},
      confirmVersionHandoff:confirm,
    }))
    await store.openProject('p1');await store.selectTicket('A')
    const input={ticketId:'A',expectedRevision:1,checkpoint:'a'.repeat(40),previousWriter:'old',receivingHost:'new',previousWriterStopped:true}
    await store.confirmVersionHandoff(input)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(store.snapshot().detail?.ticket.revision).toBe(2)
    expect(store.snapshot().actionError).toBe('remote checkpoint changed')
    await store.confirmVersionHandoff(input)
    expect(confirm).toHaveBeenCalledTimes(1)
    await store.openProject('p2')
    await store.confirmVersionHandoff({...input,expectedRevision:2})
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('shows action failures instead of pretending the ticket changed', async () => {
    let failure = true
    const store = createAgentCenterStore(service({
      action: async () => { if (failure) throw new Error('槽位已满，已排队') },
    }))
    await store.openProject('p1')
    failure = true
    await store.action('T-1', 'start')
    expect(store.snapshot().actionError).toContain('槽位已满')
    expect(store.snapshot().actionBusy).toBeUndefined()
  })

  it('keeps the last run-center snapshot when a reload fails', async () => {
    let calls = 0
    const store = createAgentCenterStore(service({
      runCenter: async projectId => { calls += 1; if (calls > 1) throw new Error('运行中心读取失败'); return runCenter(projectId) },
    }))
    await store.openProject('p1')
    await store.loadRunCenter()
    expect(store.snapshot().runCenter).toBeDefined()
    await store.loadRunCenter()
    expect(store.snapshot().runCenterError).toContain('运行中心读取失败')
    expect(store.snapshot().runCenter).toBeDefined()
  })
})

describe('Agent Center store service absence', () => {
  it('reports the missing service without fabricating empty data', async () => {
    const store = new AgentCenterStore(undefined)
    await store.connect()
    expect(store.serviceAvailable()).toBe(false)
    expect(store.snapshot().overviewError).toContain('服务未加载')
    expect(store.snapshot().summaries).toEqual([])
  })
})

describe('Agent Center page handoff', () => {
  it('exposes a one-shot project/ticket target without changing the workbench project', () => {
    const workbench = new WorkbenchStore({} as WorkbenchRemote)
    workbench.openAgentCenter('p1', 'T-1')
    expect(workbench.getSnapshot().agentCenterTarget).toEqual({ projectId: 'p1', ticketId: 'T-1' })
    expect(workbench.getSnapshot().filters.projectId).toBe('')
    expect(workbench.consumeAgentCenterTarget()).toEqual({ projectId: 'p1', ticketId: 'T-1' })
    expect(workbench.consumeAgentCenterTarget()).toBeUndefined()
  })
})
