import { describe, expect, it } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SuperagentStore, type SuperagentApi } from '../../src/superagent/client/store.ts'
import { sendToOrchestrator, type SuperagentServices } from '../../src/superagent/client/session.ts'
import type {
  BoardView, ProjectPolicy, ProjectWorkflow, SuperagentWorkspaceView, TicketDetailView, TicketView,
} from '../../src/superagent/shared/api.ts'

/**
 * 归属：看板操作可信度（报告 F2 / F3）。
 * 这里只覆盖客户端竞态与动作反馈：响应过期不得覆盖新上下文、动作失败要能回到调用方。
 */

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}

const ok = <T>(value: T): RemoteResult<T> => ({ ok: true, value } as RemoteResult<T>)
const fail = <T>(message: string): RemoteResult<T> => ({ ok: false, error: { message } } as unknown as RemoteResult<T>)

const workspace = (): SuperagentWorkspaceView => ({
  workspaceRoot: '/work',
  selectedProjectId: 'p1',
  projects: [
    { id: 'p1', name: '项目一', projectRoot: '/work/p1' },
    { id: 'p2', name: '项目二', projectRoot: '/work/p2' },
  ],
} as unknown as SuperagentWorkspaceView)

const board = (projectId: string): BoardView => ({
  project: { id: projectId, name: projectId },
  tickets: [],
  tasks: [],
} as unknown as BoardView)

const workflow = (projectId: string): ProjectWorkflow => ({
  project: { id: projectId, name: projectId },
  tasks: [],
  orchestratorSessionId: `orchestrator:${projectId}`,
  autonomy: 'confirm',
} as unknown as ProjectWorkflow)

const policy: ProjectPolicy = {
  autonomy: 'confirm', requirementReviewMode: 'automatic', codeReviewMode: 'automatic', autoTesting: true,
  autoRetry: true, autoCommit: true, autoPush: false, autoMerge: false,
  requireRequirementConfirmation: true, requireFinalAcceptance: true,
  maxAttempts: 3, maxReviewRetries: 2, maxTestRetries: 2, timeoutMinutes: 120, revision: 7,
}

const detail = (ticketId: string, projectId = 'p1', projectRoot = '/work/' + projectId): TicketDetailView => ({
  ticket: { ticketId, projectId, projectRoot },
  assignments: [],
  sessions: [],
  reports: [],
  reviews: [],
  mandates: [],
  approvals: [],
  deliverables: [],
  events: [],
  messages: [],
  notifications: [],
} as unknown as TicketDetailView)

const ticketView = (ticketId: string, projectId = 'p1'): TicketView => ({ ticketId, projectId, projectRoot: '/work/' + projectId } as unknown as TicketView)

function api(overrides: Partial<SuperagentApi> = {}): SuperagentApi {
  const base: SuperagentApi = {
    workspace: async () => ok(workspace()),
    board: async projectId => ok(board(projectId)),
    workflow: async projectId => ok(workflow(projectId)),
    workbenchContext: async () => ok([]),
    attachContext: async input => ok(detail(input.ticketId)),
    refreshContext: async ticketId => ok(detail(ticketId)),
    projectPolicy: async () => ok(policy),
    setProjectPolicy: async projectId => ok(board(projectId)),
    projectAutonomy: async () => ok({ autonomy: 'confirm' }),
    setProjectAutonomy: async projectId => ok(board(projectId)),
    setTicketAutonomy: async ticketId => ok(ticketView(ticketId)),
    tickets: async () => ok([]),
    ticket: async ticketId => ok(detail(ticketId)),
    orchestratorId: async projectId => ok({ sessionId: `orchestrator:${projectId}` }),
    ensureOrchestrator: async (_projectId, sessionId) => ok({ sessionId, created: false }),
    createTicket: async () => ok(ticketView('new')),
    startTicket: async ticketId => ok(ticketView(ticketId)),
    continueTicket: async ticketId => ok(ticketView(ticketId)),
    retryTicket: async ticketId => ok(ticketView(ticketId)),
    pauseTicket: async ticketId => ok(ticketView(ticketId)),
    resumeTicket: async ticketId => ok(ticketView(ticketId)),
    cancelTicket: async ticketId => ok(ticketView(ticketId)),
    failTicket: async ticketId => ok(ticketView(ticketId)),
    decideTicket: async ticketId => ok(ticketView(ticketId)),
    startReview: async ticketId => ok(detail(ticketId)),
    approvals: async () => ok([]),
    decideApproval: async ticketId => ok(detail(ticketId)),
    revokeMandate: async () => ok(undefined),
  }
  return { ...base, ...overrides }
}

describe('stale responses do not overwrite the current context', () => {
  it.each(['refreshContext', 'attachContext'] as const)('ignores late %s after selecting another task', async method => {
    const pending = deferred<RemoteResult<TicketDetailView>>()
    const store = new SuperagentStore(api({ [method]: () => pending.promise }))
    await store.connect()
    await store.select('A')
    const result = method === 'refreshContext'
      ? store.refreshContext('A')
      : store.attachContext({ ticketId: 'A', source: { kind: 'text', id: 'note', title: 'note' }, text: 'test' })
    await store.select('B')
    pending.resolve(ok(detail('A')))
    expect(await result).toBe(false)
    expect(store.snapshot().selectedTicketId).toBe('B')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('B')
  })

  it('ignores old errors after switching tasks and returning, but accepts a same-task poll', async () => {
    const pending = deferred<RemoteResult<TicketDetailView>>()
    const store = new SuperagentStore(api({ refreshContext: () => pending.promise }))
    await store.connect()
    await store.select('A')
    const result = store.refreshContext('A')
    await store.select('B')
    await store.select('A')
    pending.resolve(fail('stale error'))
    expect(await result).toBe(false)
    expect(store.snapshot().error).toBeUndefined()

    const same = deferred<RemoteResult<TicketDetailView>>()
    const current = new SuperagentStore(api({ refreshContext: () => same.promise }))
    await current.connect()
    await current.select('A')
    const refresh = current.refreshContext('A')
    await current.refresh()
    same.resolve(ok(detail('A')))
    expect(await refresh).toBe(true)
  })

  it('keeps only the latest asset list and resets loading on a project change', async () => {
    const pending = deferred<Awaited<ReturnType<SuperagentApi['workbenchContext']>>>()
    let reads = 0
    const store = new SuperagentStore(api({ workbenchContext: async () =>
      ++reads === 1 ? pending.promise : ok([{ kind: 'requirement' as const, id: 'new', title: 'new', summary: '' }]),
    }))
    await store.connect()
    const first = store.loadContext(true)
    await store.selectProject('p2')
    expect(store.snapshot().contextLoading).toBe(false)
    await store.selectProject('p1')
    await store.loadContext(true)
    pending.resolve(ok([]))
    await first
    expect(store.snapshot().contextItems?.[0]?.id).toBe('new')
  })

  it('distinguishes an unavailable context list from a successful empty retry', async () => {
    let reads = 0
    const store = new SuperagentStore(api({ workbenchContext: async () => ++reads === 1 ? fail('offline') : ok([]) }))
    await store.connect()
    await store.loadContext()
    expect(store.snapshot().contextError).toBe('offline')
    expect(store.snapshot().contextItems).toBeUndefined()
    await store.loadContext(true)
    expect(store.snapshot().contextError).toBeUndefined()
    expect(store.snapshot().contextItems).toEqual([])
  })

  it.each(['load', 'save', 'autonomy'] as const)('isolates a delayed policy %s across projects', async mode => {
    const read = deferred<RemoteResult<ProjectPolicy>>()
    const write = deferred<RemoteResult<BoardView>>()
    const store = new SuperagentStore(api({
      projectPolicy: async id => id === 'p2' ? ok({ ...policy, revision: 12 }) : mode === 'load' ? read.promise : ok(policy),
      setProjectPolicy: () => write.promise,
      setProjectAutonomy: () => write.promise,
    }))
    await store.connect()
    if (mode !== 'load') await store.loadPolicy()
    const pending = mode === 'save' ? store.savePolicy({ autoRetry: false })
      : mode === 'autonomy' ? store.setAutonomy('auto') : store.loadPolicy()
    await store.selectProject('p2')
    read.resolve(ok(policy))
    write.resolve(ok(board('p1')))
    await pending
    expect(store.snapshot().board?.project.id).toBe('p2')
    expect(store.snapshot().policy?.revision).toBe(12)
    expect(store.snapshot().notice).toBeUndefined()
  })

  it('keeps the newest task selection when an older detail resolves later', async () => {
    const slowA = deferred<RemoteResult<TicketDetailView>>()
    const fastB = deferred<RemoteResult<TicketDetailView>>()
    const store = new SuperagentStore(api({
      ticket: async ticketId => (ticketId === 'A' ? slowA.promise : fastB.promise),
    }))
    await store.connect()

    const selectA = store.select('A')
    const selectB = store.select('B')
    fastB.resolve(ok(detail('B')))
    await selectB
    slowA.resolve(ok(detail('A')))
    await selectA

    // 用户最后点的是 B；A 的慢响应回来不能把详情和选中态改回 A。
    expect(store.snapshot().selectedTicketId).toBe('B')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('B')
  })

  it('drops the old project board when switching projects mid-flight', async () => {
    const slowP1 = deferred<RemoteResult<BoardView>>()
    const requested: string[] = []
    const store = new SuperagentStore(api({
      board: async projectId => {
        requested.push(projectId)
        return projectId === 'p1' ? slowP1.promise : ok(board(projectId))
      },
    }))
    await store.connect()

    const first = store.selectProject('p1')
    // 旧项目刷新还没回来，用户已经切到 P2：新项目的刷新不能被旧请求挡住。
    const second = store.selectProject('p2')
    await second
    slowP1.resolve(ok(board('p1')))
    await first

    expect(requested).toContain('p2')
    expect(store.snapshot().projectId).toBe('p2')
    expect(store.snapshot().board?.project.id).toBe('p2')
    expect(store.snapshot().detail).toBeUndefined()
  })
})

describe('actions report failure to the caller', () => {
  it('returns the host rejection so the button can leave the pending state', async () => {
    const store = new SuperagentStore(api({
      continueTicket: async () => fail('Ticket 当前状态 PAUSED，不能继续'),
    }))
    await store.connect()

    const reason = await store.action('continue', 'A')
    expect(reason).toBe('Ticket 当前状态 PAUSED，不能继续')
    expect(store.snapshot().error).toBe('Ticket 当前状态 PAUSED，不能继续')
  })

  it('resumes a paused ticket through the resume call and clears the pending path', async () => {
    const calls: string[] = []
    const store = new SuperagentStore(api({
      resumeTicket: async ticketId => { calls.push(`resume:${ticketId}`); return ok(ticketView(ticketId)) },
      continueTicket: async ticketId => { calls.push(`continue:${ticketId}`); return ok(ticketView(ticketId)) },
    }))
    await store.connect()

    const reason = await store.action('resume', 'A')
    expect(reason).toBeUndefined()
    expect(calls).toEqual(['resume:A'])
    expect(store.snapshot().error).toBeUndefined()
  })

  it('starts a manual review through the dedicated API and refreshes the selected ticket', async () => {
    const calls: string[] = []
    const store = new SuperagentStore(api({
      startReview: async (ticketId, targetKind) => {
        calls.push(`review:${ticketId}:${targetKind}`)
        return ok(detail(ticketId))
      },
    }))
    await store.connect()
    await store.select('A')
    calls.length = 0

    const reason = await store.startReview('A', 'code')
    expect(reason).toBeUndefined()
    expect(calls).toContain('review:A:code')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('A')
  })

  it('returns a manual review dispatch rejection without leaving a stale pending state', async () => {
    const store = new SuperagentStore(api({
      startReview: async () => fail('当前审核策略不是人工启动'),
    }))
    await store.connect()

    const reason = await store.startReview('A', 'requirement')
    expect(reason).toBe('当前审核策略不是人工启动')
    expect(store.snapshot().error).toBe('当前审核策略不是人工启动')
  })
})

describe('project policy saves stay revision-safe and expose host errors', () => {
  it('sends only editable fields with the loaded revision', async () => {
    let submitted: { projectId: string; patch: Partial<ProjectPolicy>; expectedRevision?: number } | undefined
    let policyReads = 0
    const store = new SuperagentStore(api({
      projectPolicy: async () => ok(policyReads++ === 0 ? policy : { ...policy, revision: 8 }),
      setProjectPolicy: async (projectId, patch, expectedRevision) => {
        submitted = { projectId, patch, expectedRevision }
        return ok(board(projectId))
      },
    }))
    await store.connect()
    await store.loadPolicy()

    const result = await store.savePolicy({ codeReviewMode: 'manual', revision: 7 })

    expect(result).toEqual({ ok: true, revision: 8 })
    expect(submitted).toEqual({
      projectId: 'p1',
      patch: { codeReviewMode: 'manual' },
      expectedRevision: 7,
    })
  })

  it('returns the host rejection text without clearing the loaded policy', async () => {
    const store = new SuperagentStore(api({
      projectPolicy: async () => ok(policy),
      setProjectPolicy: async () => fail('策略版本冲突：当前 revision 8，提交 revision 7'),
    }))
    await store.connect()
    await store.loadPolicy()

    const result = await store.savePolicy({ codeReviewMode: 'manual' }, 7)

    expect(result).toEqual({ ok: false, error: '策略版本冲突：当前 revision 8，提交 revision 7' })
    expect(store.snapshot().policy?.revision).toBe(7)
    expect(store.snapshot().error).toBe('策略版本冲突：当前 revision 8，提交 revision 7')
  })

  it('the autonomy shortcut switch carries the loaded policy revision through CAS', async () => {
    let submitted: { projectId: string; autonomy: string; expectedRevision?: number } | undefined
    const store = new SuperagentStore(api({
      projectPolicy: async () => ok(policy),
      setProjectAutonomy: async (projectId, autonomy, expectedRevision) => {
        submitted = { projectId, autonomy, expectedRevision }
        return ok(board(projectId))
      },
    }))
    await store.connect()
    await store.loadPolicy()

    await store.setAutonomy('auto')

    // 快捷开关不能再绕过 revision：否则会静默覆盖弹窗/其他会话刚保存的策略。
    expect(submitted).toEqual({ projectId: 'p1', autonomy: 'auto', expectedRevision: 7 })
    expect(store.snapshot().error).toBeUndefined()
  })

  it('does not guess a revision when the policy has not loaded', async () => {
    const calls: unknown[][] = []
    const store = new SuperagentStore(api({
      projectPolicy: async () => ok(policy),
      setProjectAutonomy: async (...args) => { calls.push(args); return ok(board('p1')) },
    }))
    await store.connect()
    // 不调用 loadPolicy：snapshot 里没有 policy.revision，应先加载再取 revision 或不猜测。

    await store.setAutonomy('manual')

    // 先补读策略再保存：调用确实发生，且带已加载的 revision=7，绝不能出现 expectedRevision === undefined。
    expect(calls.length).toBeGreaterThan(0)
    for (const args of calls) {
      expect(args[2]).toBe(7)
    }
  })
})

describe('independent review: workspace and orchestrator operation scope', () => {
  function services(): { service: SuperagentServices; prompts: string[] } {
    const prompts: string[] = []
    return { prompts, service: {
      uiWorkspace: { openSession: () => {}, openWorkspace: async () => {} },
      workspaces: { create: async () => ({ workspaceId: 'ws' }), sessionState: () => ({ archived: new Set(), pinned: new Set() }), unarchiveSession: async () => {}, pinSession: async () => {} },
      sessions: { create: async input => input.sessionId!, refresh: async () => {}, rename: async () => {},
        prompt: async (session, text) => { prompts.push(session + ':' + text) } },
      openBoardTab: () => {}, openConversation: () => {},
    } }
  }

  it('preserves the current dialog generation when a same-project requirement is sent', async () => {
    const store = new SuperagentStore(api())
    const { service, prompts } = services()
    await store.connect()
    const sameDialog = store.projectGuard()
    await sendToOrchestrator(store, service, 'p1', 'requirement draft')
    expect(prompts).toEqual(['orchestrator:p1:requirement draft'])
    expect(sameDialog()).toBe(true)
  })

  it.each(['success', 'failure'] as const)('discards old context %s across workspaces with the same project ID', async outcome => {
    const old = deferred<Awaited<ReturnType<SuperagentApi['workbenchContext']>>>()
    let root = '/work'
    const store = new SuperagentStore(api({
      workspace: async () => ok({ ...workspace(), workspaceRoot: root }),
      workbenchContext: () => old.promise,
    }))
    await store.connect()
    const oldProject = store.projectGuard()
    const loading = store.loadContext(true)
    root = '/different-workspace'
    await store.connect(true)
    expect(store.snapshot().projectId).toBe('p1')
    expect(store.snapshot().workspace?.workspaceRoot).toBe(root)
    old.resolve(outcome === 'success' ? ok([{ kind: 'requirement', id: 'old', title: 'old', summary: '' }]) : fail('old failure'))
    await loading
    expect(oldProject()).toBe(false)
    expect(store.snapshot().contextItems).toBeUndefined()
    expect(store.snapshot().contextError).toBeUndefined()
    expect(store.snapshot().contextLoading).toBe(false)
  })

  it('retains only the most recent workspace response if connect calls resolve in reverse order', async () => {
    let calls = 0
    const earlier = deferred<RemoteResult<SuperagentWorkspaceView>>()
    const latest = deferred<RemoteResult<SuperagentWorkspaceView>>()
    const store = new SuperagentStore(api({ workspace: () => ++calls === 1 ? earlier.promise : latest.promise }))
    const first = store.connect(true)
    const second = store.connect(true)
    latest.resolve(ok({ ...workspace(), workspaceRoot: '/new' }))
    await second
    earlier.resolve(ok({ ...workspace(), workspaceRoot: '/old' }))
    await first
    expect(store.snapshot().workspace?.workspaceRoot).toBe('/new')
  })

  it('does not reselect a delayed target after the user changes project during list reload', async () => {
    const reload = deferred<RemoteResult<SuperagentWorkspaceView>>()
    let calls = 0
    const store = new SuperagentStore(api({ workspace: async () => ++calls === 1 ? ok(workspace()) : reload.promise }))
    const { service, prompts } = services()
    await store.connect()
    const result = sendToOrchestrator(store, service, 'fresh', 'old draft')
    const rejected = expect(result).rejects.toThrow('项目已切换')
    await store.selectProject('p2')
    const current = workspace()
    reload.resolve(ok({ ...current, projects: [...current.projects, { id: 'fresh', name: 'Fresh', projectRoot: '/fresh' }] }))
    await rejected
    expect(store.snapshot().projectId).toBe('p2')
    expect(prompts).toEqual([])
  })

  it.each(['orchestratorId', 'ensureOrchestrator'] as const)('ignores a delayed %s failure after a project round trip', async method => {
    const pending = deferred<RemoteResult<any>>()
    const store = new SuperagentStore(api({ [method]: () => pending.promise }))
    await store.connect()
    const request = method === 'orchestratorId' ? store.orchestratorId() : store.ensureOrchestrator('old')
    await store.selectProject('p2')
    await store.selectProject('p1')
    pending.resolve(fail('old binding error'))
    expect(await request).toBeUndefined()
    expect(store.snapshot().error).toBeUndefined()
  })
})
describe('independent review: late ticket actions and mismatched details', () => {
  it.each(['id', 'project', 'root'] as const)('rejects a detail whose %s does not match the selected project and requested ticket', async mismatch => {
    const store = new SuperagentStore(api({
      ticket: async id => ok(id === 'A' ? detail(id) : detail(mismatch === 'id' ? 'stale' : id,
        mismatch === 'project' ? 'p2' : 'p1', mismatch === 'root' ? '/different/p1' : mismatch === 'project' ? '/work/p2' : '/work/p1')),
    }))
    await store.connect()
    await store.select('A')
    await store.select('B')
    expect(store.snapshot().selectedTicketId).toBe('A')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('A')
    expect(store.snapshot().error).toMatch(/不匹配/)
  })

  it.each(['different', 'roundtrip'] as const)('does not select a completed old ticket after %s project selection', async route => {
    const pending = deferred<RemoteResult<TicketView>>()
    const reads: string[] = []
    const store = new SuperagentStore(api({
      continueTicket: () => pending.promise,
      ticket: async id => { reads.push(id); return ok(detail(id)) },
    }))
    await store.connect()
    const action = store.action('continue', 'old')
    await store.selectProject('p2')
    if (route === 'roundtrip') await store.selectProject('p1')
    pending.resolve(ok(ticketView('old')))
    expect(await action).toBeUndefined()
    expect(store.snapshot().selectedTicketId).toBeUndefined()
    expect(store.snapshot().detail).toBeUndefined()
    expect(reads).toEqual([])
  })

  it('does not expose an old action failure after switching away and back', async () => {
    const pending = deferred<RemoteResult<TicketView>>()
    const store = new SuperagentStore(api({ continueTicket: () => pending.promise }))
    await store.connect()
    const action = store.action('continue', 'old')
    await store.selectProject('p2')
    await store.selectProject('p1')
    pending.resolve(fail('old action error'))
    expect(await action).toBe('old action error')
    expect(store.snapshot().error).toBeUndefined()
  })

  it('rejects a native board with explicit mismatched projectRoot and clears previously published state', async () => {
    let badRoot = false
    const store = new SuperagentStore(api({
      board: async projectId => ok(badRoot
        ? { ...board(projectId), project: { id: projectId, name: projectId, projectRoot: '/different/' + projectId } } as unknown as BoardView
        : board(projectId)),
    }))
    await store.connect()
    await store.refresh()
    await store.select('A')
    expect(store.snapshot().board?.project.id).toBe('p1')
    expect(store.snapshot().workflow?.project.id).toBe('p1')
    expect(store.snapshot().selectedTicketId).toBe('A')
    expect(store.snapshot().detail?.ticket.ticketId).toBe('A')

    badRoot = true
    await store.refresh()
    expect(store.snapshot().board).toBeUndefined()
    expect(store.snapshot().workflow).toBeUndefined()
    expect(store.snapshot().tickets).toEqual([])
    expect(store.snapshot().detail).toBeUndefined()
    expect(store.snapshot().selectedTicketId).toBeUndefined()
    expect(store.snapshot().error).toMatch(/根目录/)
  })
})

describe('D3c2 refresh causality and fail-closed isolated board errors', () => {
  const flushMicrotasks = async (turns = 6): Promise<void> => {
    for (let i = 0; i < turns; i += 1) await Promise.resolve()
  }

  const scopedBoard = (projectId: string, revision: number, ticketId = 'T1'): BoardView => ({
    project: { id: projectId, name: projectId, projectRoot: `/work/${projectId}` },
    revision,
    tickets: [{ ticket: { ticketId, projectId, projectRoot: `/work/${projectId}`, status: 'IN_PROGRESS' } }],
    tasks: [{ ticket: { ticketId, projectId, projectRoot: `/work/${projectId}`, status: 'IN_PROGRESS' }, nodes: [] }],
  } as unknown as BoardView)

  it('coalesces three overlapping refresh callers into one trailing pass reading the fresh revision without premature completion', async () => {
    const firstBoard = deferred<RemoteResult<BoardView>>()
    const trailingBoard = deferred<RemoteResult<BoardView>>()
    let boardCalls = 0
    const store = new SuperagentStore(api({
      board: async projectId => {
        boardCalls += 1
        if (boardCalls === 1) return firstBoard.promise
        if (boardCalls === 2) return trailingBoard.promise
        return ok({ ...board(projectId), revision: 99 } as unknown as BoardView)
      },
    }))
    await store.connect()

    const settled = [false, false, false, false]
    const initial = store.refresh().then(() => { settled[0] = true })
    expect(boardCalls).toBe(1)

    const caller1 = store.refresh().then(() => { settled[1] = true })
    const caller2 = store.refresh().then(() => { settled[2] = true })
    const caller3 = store.refresh().then(() => { settled[3] = true })
    await flushMicrotasks()
    expect(boardCalls).toBe(1)
    expect(settled).toEqual([false, false, false, false])

    firstBoard.resolve(ok({ ...board('p1'), revision: 1 } as unknown as BoardView))
    await flushMicrotasks()
    expect(boardCalls).toBe(2)
    expect(settled).toEqual([false, false, false, false])
    expect(store.snapshot().board?.revision).toBe(1)

    trailingBoard.resolve(ok({ ...board('p1'), revision: 2 } as unknown as BoardView))
    await Promise.all([initial, caller1, caller2, caller3])
    expect(settled).toEqual([true, true, true, true])
    expect(boardCalls).toBe(2)
    expect(store.snapshot().board?.revision).toBe(2)
  })

  it('schedules another pass when refresh arrives during a trailing pass and avoids self-await on listener reentry', async () => {
    const pass1 = deferred<RemoteResult<BoardView>>()
    const pass2 = deferred<RemoteResult<BoardView>>()
    const pass3 = deferred<RemoteResult<BoardView>>()
    let boardCalls = 0
    const store = new SuperagentStore(api({
      board: async projectId => {
        boardCalls += 1
        if (boardCalls === 1) return pass1.promise
        if (boardCalls === 2) return pass2.promise
        if (boardCalls === 3) return pass3.promise
        return ok({ ...board(projectId), revision: 99 } as unknown as BoardView)
      },
    }))
    await store.connect()

    let reentered = false
    let reentrantCall: Promise<void> | undefined
    const unsubscribe = store.subscribe(() => {
      if (!reentered && store.snapshot().policyLoading) {
        reentered = true
        reentrantCall = store.refresh()
      }
    })

    const initial = store.refresh()
    unsubscribe()
    expect(reentered).toBe(true)
    expect(boardCalls).toBe(1)

    pass1.resolve(ok({ ...board('p1'), revision: 1 } as unknown as BoardView))
    await flushMicrotasks()
    expect(boardCalls).toBe(2)

    let thirdSettled = false
    const duringTrailing = store.refresh().then(() => { thirdSettled = true })
    pass2.resolve(ok({ ...board('p1'), revision: 2 } as unknown as BoardView))
    await flushMicrotasks()
    expect(boardCalls).toBe(3)
    expect(thirdSettled).toBe(false)

    pass3.resolve(ok({ ...board('p1'), revision: 3 } as unknown as BoardView))
    await Promise.all([initial, reentrantCall, duringTrailing])
    expect(thirdSettled).toBe(true)
    expect(boardCalls).toBe(3)
    expect(store.snapshot().board?.revision).toBe(3)
  })

  it('does not read the old scope or erase the new token when switching projects while in-flight with pending trailing', async () => {
    const slowP1 = deferred<RemoteResult<BoardView>>()
    const slowP2 = deferred<RemoteResult<BoardView>>()
    const boardCalls: string[] = []
    let p2Reads = 0
    const store = new SuperagentStore(api({
      board: async projectId => {
        boardCalls.push(projectId)
        if (projectId === 'p1') return slowP1.promise
        p2Reads += 1
        if (p2Reads === 1) return slowP2.promise
        return ok({ ...board('p2'), revision: 2 } as unknown as BoardView)
      },
    }))
    await store.connect()

    const firstP1 = store.refresh()
    const trailingP1 = store.refresh()
    expect(boardCalls).toEqual(['p1'])

    const switchToP2 = store.selectProject('p2')
    expect(boardCalls).toEqual(['p1', 'p2'])

    slowP1.resolve(ok({ ...board('p1'), revision: 10 } as unknown as BoardView))
    await Promise.all([firstP1, trailingP1])
    expect(boardCalls).toEqual(['p1', 'p2'])
    expect(store.snapshot().projectId).toBe('p2')
    expect(store.snapshot().board).toBeUndefined()

    const trailingP2 = store.refresh()
    await flushMicrotasks()
    expect(boardCalls).toEqual(['p1', 'p2'])

    slowP2.resolve(ok({ ...board('p2'), revision: 1 } as unknown as BoardView))
    await Promise.all([switchToP2, trailingP2])
    expect(boardCalls).toEqual(['p1', 'p2', 'p2'])
    expect(store.snapshot().projectId).toBe('p2')
    expect(store.snapshot().board?.project.id).toBe('p2')
    expect(store.snapshot().board?.revision).toBe(2)
  })

  it('fails closed and clears old state on isolated board RPC error and failed trailing admission while preserving native error behavior', async () => {
    let currentWorkspace = workspace()
    let boardCalls = 0
    let pendingBoard: Deferred<RemoteResult<BoardView>> | undefined
    const isolated = new SuperagentStore(api({
      workspace: async () => ok(currentWorkspace),
      board: async projectId => {
        boardCalls += 1
        if (pendingBoard) return pendingBoard.promise
        return ok(scopedBoard(projectId, boardCalls))
      },
      ticket: async ticketId => ok(detail(ticketId, 'p1', '/work/p1')),
    }), { isolated: true })

    await isolated.selectProject('p1')
    expect(isolated.snapshot().projectId).toBe('p1')
    expect(isolated.snapshot().board?.project.id).toBe('p1')
    expect(isolated.snapshot().workflow?.project.id).toBe('p1')
    expect(isolated.snapshot().selectedTicketId).toBe('T1')
    expect(isolated.snapshot().detail?.ticket.ticketId).toBe('T1')

    // 1. Isolated board RPC error with a queued trailing caller fails closed and does not run another read
    pendingBoard = deferred<RemoteResult<BoardView>>()
    const failingRefresh = isolated.refresh()
    await flushMicrotasks()
    const queuedTrailing = isolated.refresh()
    const callsDuringFailure = boardCalls
    pendingBoard.resolve(fail('board rpc unavailable'))
    pendingBoard = undefined
    await Promise.all([failingRefresh, queuedTrailing])

    expect(boardCalls).toBe(callsDuringFailure)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().error).toContain('board rpc unavailable')

    // 2. Rebind p1, then fail isolated admission on the trailing pass when workspaceRoot changes mid-flight
    await isolated.selectProject('p1')
    expect(isolated.snapshot().projectId).toBe('p1')
    expect(isolated.snapshot().board?.project.id).toBe('p1')
    expect(isolated.snapshot().detail?.ticket.ticketId).toBe('T1')

    pendingBoard = deferred<RemoteResult<BoardView>>()
    const pass1 = isolated.refresh()
    await flushMicrotasks()
    const callsBeforeTrailingAdmission = boardCalls
    const trailingAdmission = isolated.refresh()
    currentWorkspace = { ...workspace(), workspaceRoot: '/work-moved' }
    pendingBoard.resolve(ok(scopedBoard('p1', 50)))
    pendingBoard = undefined
    await Promise.all([pass1, trailingAdmission])

    expect(boardCalls).toBe(callsBeforeTrailingAdmission)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().error).toMatch(/工作区根目录/)

    // 3. Native mode preserves existing board RPC error behavior (keeps previous board/workflow/detail/selection)
    let failNativeBoard = false
    const nativeStore = new SuperagentStore(api({
      board: async projectId => (failNativeBoard ? fail('native board failed') : ok(scopedBoard(projectId, 1))),
      ticket: async ticketId => ok(detail(ticketId, 'p1', '/work/p1')),
    }))
    await nativeStore.connect()
    await nativeStore.refresh()
    expect(nativeStore.snapshot().board?.project.id).toBe('p1')
    expect(nativeStore.snapshot().workflow?.project.id).toBe('p1')
    expect(nativeStore.snapshot().selectedTicketId).toBe('T1')
    expect(nativeStore.snapshot().detail?.ticket.ticketId).toBe('T1')

    failNativeBoard = true
    await nativeStore.refresh()
    expect(nativeStore.snapshot().error).toBe('native board failed')
    expect(nativeStore.snapshot().board?.project.id).toBe('p1')
    expect(nativeStore.snapshot().workflow?.project.id).toBe('p1')
    expect(nativeStore.snapshot().selectedTicketId).toBe('T1')
    expect(nativeStore.snapshot().detail?.ticket.ticketId).toBe('T1')
  })
})
