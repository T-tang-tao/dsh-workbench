import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SuperagentStore, preferredProject, readWorkbenchProject, writeWorkbenchProject } from '../../src/superagent/client/store.ts'
import type { SuperagentApi } from '../../src/superagent/client/store.ts'
import type { SuperagentWorkspaceView } from '../../src/superagent/shared/api.ts'

class MemoryStorage {
  private readonly values = new Map<string, string>()
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  setItem(key: string, value: string): void { this.values.set(key, value) }
  removeItem(key: string): void { this.values.delete(key) }
  clear(): void { this.values.clear() }
}

const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })
})

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})

function workspace(patch: Partial<SuperagentWorkspaceView> = {}): SuperagentWorkspaceView {
  return {
    workbenchAvailable: true,
    workspaceRoot: 'F:/ws',
    projects: [
      { id: 'alpha', name: 'Alpha', projectRoot: '/alpha' },
      { id: 'beta', name: 'Beta', projectRoot: '/beta' },
    ],
    selectedProjectId: 'alpha',
    maxConcurrentWorkers: 1,
    ...patch,
  }
}

describe('项目跟随工作台', () => {
  it('没有工作台记忆时用工作区默认项目，再退回列表首个', () => {
    expect(preferredProject(workspace())).toBe('alpha')
    expect(preferredProject(workspace({ selectedProjectId: undefined }))).toBe('alpha')
    expect(preferredProject(workspace({ selectedProjectId: undefined, projects: [] }))).toBe('')
  })

  it('读到工作台记忆的项目就跟随，记忆失效则回退', () => {
    writeWorkbenchProject('F:/ws', 'beta')
    expect(readWorkbenchProject('F:/ws')).toBe('beta')
    expect(preferredProject(workspace())).toBe('beta')
    writeWorkbenchProject('F:/ws', 'removed')
    expect(preferredProject(workspace())).toBe('alpha')
  })

  it('没有工作区根时不读也不写，避免把别的项目带进来', () => {
    writeWorkbenchProject(undefined, 'beta')
    expect(readWorkbenchProject(undefined)).toBe('')
    expect(preferredProject(workspace({ workspaceRoot: undefined }))).toBe('alpha')
  })

  it('面板连接时跟随工作台当前项目，而不是项目列表首个', async () => {
    writeWorkbenchProject('F:/ws', 'beta')
    const api = { workspace: async () => ({ ok: true as const, value: workspace() }) } as unknown as SuperagentApi
    const store = new SuperagentStore(api)
    await store.connect()
    expect(store.snapshot().projectId).toBe('beta')
  })
})

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeBoard(
  projectId: string,
  projectRoot: string,
  ticketId: string,
  patch: Record<string, unknown> = {},
) {
  const ticket = {
    ticketId,
    projectId,
    projectRoot,
    title: `Task ${ticketId}`,
    status: 'IN_PROGRESS',
    links: [],
    stages: [],
  }
  return {
    project: { id: projectId, name: projectId.toUpperCase(), projectRoot },
    autonomy: 'supervised',
    orchestratorSessionId: `orch-${projectId}`,
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    tickets: [{ ticket }],
    tasks: [{ ticket, nodes: [] }],
    ...patch,
  }
}

function makeWorkflow(projectId: string, projectRoot: string, ticketId: string) {
  const ticket = {
    ticketId,
    projectId,
    projectRoot,
    title: `Task ${ticketId}`,
    status: 'IN_PROGRESS',
    links: [],
    stages: [],
  }
  return {
    project: { id: projectId, name: projectId.toUpperCase(), projectRoot },
    autonomy: 'supervised',
    orchestratorSessionId: `orch-${projectId}`,
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
    tasks: [{ ticket, nodes: [] }],
  }
}

function createDeferredApi(initialWorkspace: SuperagentWorkspaceView) {
  let currentWorkspace = initialWorkspace
  let workspaceError: string | undefined
  let boardOverride: ((projectId: string) => unknown) | undefined
  const pendingBoards: Array<{ projectId: string; gate: Deferred<void> }> = []
  const boardWaiters: Array<() => void> = []
  const boardCalls: string[] = []
  const workflowCalls: string[] = []
  let workspaceCalls = 0
  const api = {
    workspace: async () => {
      workspaceCalls += 1
      if (workspaceError) return { ok: false as const, error: { message: workspaceError } }
      return { ok: true as const, value: currentWorkspace }
    },
    board: async (projectId: string) => {
      boardCalls.push(projectId)
      const gate = deferred<void>()
      pendingBoards.push({ projectId, gate })
      while (boardWaiters.length > 0) boardWaiters.shift()!()
      await gate.promise
      const custom = boardOverride?.(projectId)
      if (custom !== undefined) return { ok: true as const, value: custom }
      const project = currentWorkspace.projects.find(item => item.id === projectId)
      const root = project?.projectRoot ?? `/${projectId}`
      return { ok: true as const, value: makeBoard(projectId, root, `t-${projectId}`) }
    },
    workflow: async (projectId: string) => {
      workflowCalls.push(projectId)
      const project = currentWorkspace.projects.find(item => item.id === projectId)
      const root = project?.projectRoot ?? `/${projectId}`
      return { ok: true as const, value: makeWorkflow(projectId, root, `t-${projectId}`) }
    },
    projectPolicy: async () => ({ ok: true as const, value: { revision: 1 } }),
    ticket: async (ticketId: string) => {
      const projectId = ticketId.replace(/^t-/, '')
      const project = currentWorkspace.projects.find(item => item.id === projectId)
      const root = project?.projectRoot ?? `/${projectId}`
      return {
        ok: true as const,
        value: {
          ticket: {
            ticketId,
            projectId,
            projectRoot: root,
            title: `Task ${ticketId}`,
            status: 'IN_PROGRESS',
            links: [],
            stages: [],
          },
        },
      }
    },
  } as unknown as SuperagentApi

  const waitForBoard = async (count = 1): Promise<void> => {
    while (pendingBoards.length < count) {
      await new Promise<void>(resolve => { boardWaiters.push(resolve) })
    }
  }

  const flushBoards = async (): Promise<void> => {
    while (pendingBoards.length > 0) {
      const next = pendingBoards.shift()!
      next.gate.resolve()
      await Promise.resolve()
    }
  }

  return {
    api,
    pendingBoards,
    boardCalls,
    workflowCalls,
    getWorkspaceCalls: () => workspaceCalls,
    setWorkspace: (next: SuperagentWorkspaceView) => { currentWorkspace = next },
    setWorkspaceError: (message?: string) => { workspaceError = message },
    setBoardOverride: (override?: (projectId: string) => unknown) => { boardOverride = override },
    waitForBoard,
    flushBoards,
  }
}

describe('独立作用域 isolated SuperagentStore', () => {
  it('connect 不读 localStorage 也不自动选默认项目，等待显式绑定', async () => {
    writeWorkbenchProject('F:/ws', 'alpha')
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    await isolated.connect()

    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.lastProjectId()).toBe('')
    expect(fake.boardCalls).toEqual([])
  })

  it('原生 alpha 与独立 beta 在外部 storage 变更和 refresh 期间完全隔离且不写回原生偏好', async () => {
    writeWorkbenchProject('F:/ws', 'alpha')
    const nativeFake = createDeferredApi(workspace())
    const isolatedFake = createDeferredApi(workspace())
    const nativeStore = new SuperagentStore(nativeFake.api)
    const isolatedStore = new SuperagentStore(isolatedFake.api, { isolated: true })

    await nativeStore.connect()
    await isolatedStore.connect()
    expect(nativeStore.snapshot().projectId).toBe('alpha')
    expect(isolatedStore.snapshot().projectId).toBe('')

    const nativeRefresh = nativeStore.refresh()
    const isolatedBind = isolatedStore.selectProject('beta')
    await Promise.all([nativeFake.waitForBoard(), isolatedFake.waitForBoard()])

    // 独立 store 选中 beta 不得写回原生 localStorage 偏好
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')

    // 刷新在途期间外部改写 localStorage，两者仍各守其责
    writeWorkbenchProject('F:/ws', 'alpha')
    await nativeFake.flushBoards()
    await isolatedFake.flushBoards()
    await Promise.all([nativeRefresh, isolatedBind])

    expect(nativeStore.snapshot().projectId).toBe('alpha')
    expect(nativeStore.snapshot().board?.project.id).toBe('alpha')
    expect(isolatedStore.snapshot().projectId).toBe('beta')
    expect(isolatedStore.snapshot().board?.project.id).toBe('beta')
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')

    // 外部把工作台偏好切到 beta 后再切回 alpha，原生 store 跟随，独立 store 始终停在 beta
    writeWorkbenchProject('F:/ws', 'beta')
    const nativeFollowBeta = nativeStore.refresh()
    await nativeFake.waitForBoard()
    await nativeFake.flushBoards()
    await nativeFollowBeta
    expect(nativeStore.snapshot().projectId).toBe('beta')

    writeWorkbenchProject('F:/ws', 'alpha')
    const nativeFollowAlpha = nativeStore.refresh()
    const isolatedRefresh = isolatedStore.refresh()
    await Promise.all([nativeFake.waitForBoard(), isolatedFake.waitForBoard()])
    await nativeFake.flushBoards()
    await isolatedFake.flushBoards()
    await Promise.all([nativeFollowAlpha, isolatedRefresh])

    expect(nativeStore.snapshot().projectId).toBe('alpha')
    expect(isolatedStore.snapshot().projectId).toBe('beta')
    expect(isolatedStore.snapshot().board?.project.id).toBe('beta')
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')
  })

  it('无效目标项目失败关闭，不回退邻近项目且不写原生偏好', async () => {
    writeWorkbenchProject('F:/ws', 'alpha')
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    // 未 connect 时选未知项目也应失败关闭
    await isolated.selectProject('missing')
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')

    // 已绑定 beta 后选未知项目应清空旧绑定而不是回退到 alpha
    const bindBeta = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindBeta
    expect(isolated.snapshot().projectId).toBe('beta')
    expect(isolated.snapshot().board?.project.id).toBe('beta')

    await isolated.selectProject('unknown-project')
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')
  })

  it('项目根或工作区根变化时失败关闭不自动回退，且过期在途响应与 dispose 后晚到响应不得回写', async () => {
    writeWorkbenchProject('F:/ws', 'alpha')
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    const bindBeta = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindBeta
    expect(isolated.snapshot().projectId).toBe('beta')

    // 发起一次在途刷新，尚未返回时项目根发生变化
    const staleRefresh = isolated.refresh()
    await fake.waitForBoard()
    expect(fake.pendingBoards).toHaveLength(1)

    fake.setWorkspace(workspace({
      projects: [
        { id: 'alpha', name: 'Alpha', projectRoot: '/alpha' },
        { id: 'beta', name: 'Beta', projectRoot: '/beta-moved' },
      ],
    }))
    await isolated.connect(true)

    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])

    // 过期在途刷新晚到也不得覆盖已失败关闭的快照
    await fake.flushBoards()
    await staleRefresh
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()

    // 重新绑定到新根的 beta，随后工作区根变化也应失败关闭
    const rebind = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await rebind
    expect(isolated.snapshot().projectId).toBe('beta')

    fake.setWorkspace(workspace({ workspaceRoot: 'F:/ws-other' }))
    await isolated.connect(true)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()

    // dispose 后在途刷新晚到不得回写状态
    const bindAfterWs = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindAfterWs
    expect(isolated.snapshot().projectId).toBe('beta')

    const beforeDispose = isolated.snapshot().board
    const afterDisposeRefresh = isolated.refresh()
    await fake.waitForBoard()
    expect(fake.pendingBoards).toHaveLength(1)
    isolated.dispose()
    await fake.flushBoards()
    await afterDisposeRefresh
    expect(isolated.snapshot().board).toBe(beforeDispose)
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')
  })

  it('未调用 connect(true) 时，isolated refresh 检测到项目根或工作区根变化会失败关闭且不读取旧项目', async () => {
    writeWorkbenchProject('F:/ws', 'alpha')
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    const bindBeta = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindBeta
    expect(isolated.snapshot().projectId).toBe('beta')
    expect(isolated.snapshot().board?.project.id).toBe('beta')
    expect(isolated.snapshot().workflow?.project.id).toBe('beta')
    expect(isolated.snapshot().detail?.ticket.ticketId).toBe('t-beta')
    expect(isolated.snapshot().selectedTicketId).toBe('t-beta')

    // 未调用 connect(true)，项目根在服务端发生变化
    const boardCallsBeforeRootMove = fake.boardCalls.length
    const epochBeforeRootMove = isolated.selectionGeneration()
    fake.setWorkspace(workspace({
      projects: [
        { id: 'alpha', name: 'Alpha', projectRoot: '/alpha' },
        { id: 'beta', name: 'Beta', projectRoot: '/beta-moved' },
      ],
    }))
    await isolated.refresh()

    expect(fake.boardCalls).toHaveLength(boardCallsBeforeRootMove)
    expect(isolated.selectionGeneration()).toBeGreaterThan(epochBeforeRootMove)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().error).toBeTruthy()
    expect(readWorkbenchProject('F:/ws')).toBe('alpha')

    // 重新显式绑定到新根后，工作区根在未调用 connect(true) 时发生变化，同样失败关闭且不读旧项目
    const rebind = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await rebind
    expect(isolated.snapshot().projectId).toBe('beta')

    const boardCallsBeforeWsMove = fake.boardCalls.length
    const epochBeforeWsMove = isolated.selectionGeneration()
    fake.setWorkspace(workspace({ workspaceRoot: 'F:/ws-other' }))
    await isolated.refresh()

    expect(fake.boardCalls).toHaveLength(boardCallsBeforeWsMove)
    expect(isolated.selectionGeneration()).toBeGreaterThan(epochBeforeWsMove)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().error).toBeTruthy()
  })

  it('权威工作区读取失败时，isolated refresh 失败关闭、清空视图并给出恢复错误且不读取旧项目', async () => {
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    const bindBeta = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindBeta
    expect(isolated.snapshot().projectId).toBe('beta')
    expect(isolated.snapshot().detail?.ticket.ticketId).toBe('t-beta')

    const boardCallsBefore = fake.boardCalls.length
    const epochBefore = isolated.selectionGeneration()
    fake.setWorkspaceError('workspace host unavailable')
    await isolated.refresh()

    expect(fake.boardCalls).toHaveLength(boardCallsBefore)
    expect(isolated.selectionGeneration()).toBeGreaterThan(epochBefore)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().error).toContain('workspace host unavailable')
  })

  it('board 响应根不匹配、包含外项目/旧根行或 isolated 缺少 board.tasks 时拒绝发布并失败关闭', async () => {
    const fake = createDeferredApi(workspace())
    const isolated = new SuperagentStore(fake.api, { isolated: true })

    const bindBeta = async (): Promise<void> => {
      fake.setBoardOverride(undefined)
      const pending = isolated.selectProject('beta')
      await fake.waitForBoard()
      await fake.flushBoards()
      await pending
      expect(isolated.snapshot().projectId).toBe('beta')
    }

    // 1. board.project.projectRoot 与绑定不一致（旧根）
    await bindBeta()
    const epoch1 = isolated.selectionGeneration()
    fake.setBoardOverride(() => makeBoard('beta', '/beta-old', 't-beta'))
    const refreshOldRoot = isolated.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await refreshOldRoot

    expect(isolated.selectionGeneration()).toBeGreaterThan(epoch1)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().detail).toBeUndefined()
    expect(isolated.snapshot().selectedTicketId).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().error).toBeTruthy()

    // 2. board.tickets 包含外项目行
    await bindBeta()
    fake.setBoardOverride(() => {
      const base = makeBoard('beta', '/beta', 't-beta')
      return {
        ...base,
        tickets: [
          ...base.tickets,
          {
            ticket: {
              ticketId: 't-alpha-foreign',
              projectId: 'alpha',
              projectRoot: '/alpha',
              title: 'Foreign',
              status: 'IN_PROGRESS',
              links: [],
              stages: [],
            },
          },
        ],
      }
    })
    const refreshForeignTicket = isolated.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await refreshForeignTicket

    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().tickets).toEqual([])
    expect(isolated.snapshot().error).toBeTruthy()

    // 3. board.tasks 包含旧根行
    await bindBeta()
    fake.setBoardOverride(() => {
      const base = makeBoard('beta', '/beta', 't-beta')
      return {
        ...base,
        tasks: [
          {
            ticket: {
              ticketId: 't-beta-stale',
              projectId: 'beta',
              projectRoot: '/beta-old',
              title: 'Stale Task',
              status: 'IN_PROGRESS',
              links: [],
              stages: [],
            },
            nodes: [],
          },
        ],
      }
    })
    const refreshStaleTask = isolated.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await refreshStaleTask

    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().error).toBeTruthy()

    // 4. isolated 模式下缺少 board.tasks 直接失败关闭，不触发 workflow 回退请求
    await bindBeta()
    const workflowCallsBefore = fake.workflowCalls.length
    fake.setBoardOverride(() => makeBoard('beta', '/beta', 't-beta', { tasks: undefined }))
    const refreshMissingTasks = isolated.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await refreshMissingTasks

    expect(fake.workflowCalls).toHaveLength(workflowCallsBefore)
    expect(isolated.snapshot().projectId).toBe('')
    expect(isolated.snapshot().board).toBeUndefined()
    expect(isolated.snapshot().workflow).toBeUndefined()
    expect(isolated.snapshot().error).toBeTruthy()
  })

  it('完整 BoardView.tasks 直接作为权威 workflow 投影且零重复 workflow 调用，原生仅在缺少 tasks 时兼容回退', async () => {
    const fake = createDeferredApi(workspace())
    fake.setBoardOverride((projectId) => {
      const root = projectId === 'beta' ? '/beta' : '/alpha'
      return makeBoard(projectId, root, `t-${projectId}`, {
        revision: 42,
        updatedAt: '2026-12-28T10:00:00.000Z',
        autonomy: 'autonomous',
        orchestratorSessionId: `orch-${projectId}-42`,
      })
    })

    const isolated = new SuperagentStore(fake.api, { isolated: true })
    const bindBeta = isolated.selectProject('beta')
    await fake.waitForBoard()
    await fake.flushBoards()
    await bindBeta

    expect(fake.workflowCalls).toEqual([])
    expect(isolated.snapshot().workflow?.project).toEqual(isolated.snapshot().board?.project)
    expect(isolated.snapshot().workflow?.tasks).toEqual(isolated.snapshot().board?.tasks)
    expect(isolated.snapshot().workflow?.revision).toBe(42)
    expect(isolated.snapshot().workflow?.updatedAt).toBe('2026-12-28T10:00:00.000Z')
    expect(isolated.snapshot().workflow?.autonomy).toBe('autonomous')
    expect(isolated.snapshot().workflow?.orchestratorSessionId).toBe('orch-beta-42')

    const nativeStore = new SuperagentStore(fake.api)
    await nativeStore.connect()
    const nativeRefresh = nativeStore.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await nativeRefresh

    expect(fake.workflowCalls).toEqual([])
    expect(nativeStore.snapshot().workflow?.revision).toBe(42)
    expect(nativeStore.snapshot().workflow?.updatedAt).toBe('2026-12-28T10:00:00.000Z')
    expect(nativeStore.snapshot().workflow?.autonomy).toBe('autonomous')
    expect(nativeStore.snapshot().workflow?.orchestratorSessionId).toBe('orch-alpha-42')

    // 原生模式在旧宿主缺少 board.tasks 时兼容回退到 workflow()
    fake.setBoardOverride(() => makeBoard('alpha', '/alpha', 't-alpha', { tasks: undefined }))
    const nativeFallback = nativeStore.refresh()
    await fake.waitForBoard()
    await fake.flushBoards()
    await nativeFallback

    expect(fake.workflowCalls).toEqual(['alpha'])
    expect(nativeStore.snapshot().workflow?.project.id).toBe('alpha')
  })
})
