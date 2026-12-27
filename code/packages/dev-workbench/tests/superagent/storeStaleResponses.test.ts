import { describe, expect, it } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { SuperagentStore, type SuperagentApi } from '../../src/superagent/client/store.ts'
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
    { id: 'p1', name: '项目一', root: '/work/p1' },
    { id: 'p2', name: '项目二', root: '/work/p2' },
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

const detail = (ticketId: string): TicketDetailView => ({
  ticket: { ticketId },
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

const ticketView = (ticketId: string): TicketView => ({ ticketId } as unknown as TicketView)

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
