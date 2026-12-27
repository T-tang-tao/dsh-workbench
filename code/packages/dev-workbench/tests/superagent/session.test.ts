import { describe, expect, it } from 'vitest'
import type { SuperagentStore } from '../../src/superagent/client/store.ts'
import { enterProject, reopenOrchestrator, sendToOrchestrator, switchProject, type SuperagentServices } from '../../src/superagent/client/session.ts'

const ORCHESTRATOR = 'sa-orchestrator-abc1234567'

interface Harness {
  calls: string[]
  store: SuperagentStore
  services: SuperagentServices
}

/**
 * 客户端入口的最小替身：只记录会改变宿主状态的调用顺序，store 只提供进入项目需要的
 * 三个读接口。归档/置顶集合由用例直接给定，模拟宿主注册表快照。
 */
function harness(input: {
  archived?: string[]
  pinned?: string[]
  /** 当前项目：切换用例用它判断「切到的就是现在这个」。 */
  projectId?: string
  projects?: { id: string; projectRoot: string }[]
  /** 模拟强制重读工作区；缺省表示重读后项目列表不变。 */
  reload?: () => { id: string; projectRoot: string }[]
}): Harness {
  const calls: string[] = []
  let archived = new Set(input.archived ?? [])
  let pinned = new Set(input.pinned ?? [])
  let selectedProject = input.projectId ?? 'demo'
  let selectionEpoch = 0
  let projects = input.projects ?? [{ id: 'demo', projectRoot: 'F:/demo' }]
  const store = {
    connect: async (force?: boolean) => {
      calls.push(force ? 'connect:force' : 'connect')
      if (input.reload) projects = input.reload()
    },
    selectProject: async (projectId: string) => { selectedProject = projectId; ++selectionEpoch; calls.push(`select:${projectId}`) },
    selectionGuard: () => { const captured = selectionEpoch; return () => captured === selectionEpoch },
    projectGuard: () => {
      const projectId = store.snapshot().projectId
      const epoch = selectionEpoch
      return () => epoch === selectionEpoch && store.snapshot().projectId === projectId
    },
    snapshot: () => ({
      workspace: { projects },
      workflow: undefined,
      projectId: selectedProject,
    }),
    orchestratorId: async () => ORCHESTRATOR,
    ensureOrchestrator: async (sessionId: string) => { calls.push('ensure'); return sessionId },
  } as unknown as SuperagentStore
  const services: SuperagentServices = {
    uiWorkspace: {
      openSession: (sessionId: string) => { calls.push(`open:${sessionId}`) },
      openWorkspace: async (workspaceId: string) => { calls.push(`workspace:${workspaceId}`) },
    },
    workspaces: {
      create: async () => { calls.push('workspace.create'); return { workspaceId: 'ws-1' } },
      sessionState: () => ({ archived, pinned }),
      unarchiveSession: async (sessionId: string) => {
        calls.push(`unarchive:${sessionId}`)
        archived = new Set([...archived].filter(item => item !== sessionId))
      },
      pinSession: async (sessionId: string) => {
        calls.push(`pin:${sessionId}`)
        pinned = new Set([sessionId, ...pinned])
      },
    },
    sessions: {
      create: async (value: { sessionId?: string }) => { calls.push(`create:${value.sessionId ?? ''}`); return value.sessionId ?? '' },
      refresh: async () => { calls.push('refresh') },
      rename: async (sessionId: string, title: string) => { calls.push(`rename:${sessionId}:${title}`) },
      prompt: async (sessionId: string, text: string) => { calls.push(`prompt:${sessionId}:${text}`) },
    },
    openBoardTab: (sessionId: string) => { calls.push(`board:${sessionId}`) },
    openConversation: (sessionId: string) => { calls.push(`conversation:${sessionId}`) },
  }
  return { calls, store, services }
}

describe('进入项目时修复主控会话的归档与置顶状态', () => {
  it('归档的主控会话先恢复再建会话、打开', async () => {
    const h = harness({ archived: [ORCHESTRATOR] })
    await enterProject(h.store, h.services, 'demo', {})
    const unarchiveAt = h.calls.indexOf(`unarchive:${ORCHESTRATOR}`)
    const createAt = h.calls.indexOf(`create:${ORCHESTRATOR}`)
    const openAt = h.calls.indexOf(`open:${ORCHESTRATOR}`)
    expect(unarchiveAt).toBeGreaterThanOrEqual(0)
    expect(unarchiveAt).toBeLessThan(createAt)
    expect(openAt).toBeGreaterThan(unarchiveAt)
  })

  it('进入项目时置顶主控会话，已置顶则不重复置顶', async () => {
    const fresh = harness({})
    await enterProject(fresh.store, fresh.services, 'demo', {})
    expect(fresh.calls).toContain(`pin:${ORCHESTRATOR}`)

    const already = harness({ pinned: [ORCHESTRATOR] })
    await enterProject(already.store, already.services, 'demo', {})
    expect(already.calls.some(call => call.startsWith('pin:'))).toBe(false)
  })

  it('归档集合里的其它会话不影响主控会话', async () => {
    const h = harness({ archived: ['sa-orchestrator-other'] })
    await enterProject(h.store, h.services, 'demo', { openBoard: false })
    expect(h.calls.some(call => call.startsWith('unarchive:'))).toBe(false)
    expect(h.calls.some(call => call.startsWith('board:'))).toBe(false)
    expect(h.calls).toContain(`open:${ORCHESTRATOR}`)
  })
})

describe('看板内切换项目', () => {
  it('切到当前项目或空项目不重开主控会话', async () => {
    const h = harness({ projectId: 'demo' })
    await expect(switchProject(h.store, h.services, 'demo')).resolves.toBe(false)
    await expect(switchProject(h.store, h.services, '')).resolves.toBe(false)
    expect(h.calls).toEqual([])
  })

  it('切到另一个已登记项目走进入项目路径，看板挂到该项目主控会话', async () => {
    const h = harness({
      projectId: 'demo',
      projects: [{ id: 'demo', projectRoot: 'F:/demo' }, { id: 'other', projectRoot: 'F:/other' }],
    })
    await expect(switchProject(h.store, h.services, 'other')).resolves.toBe(true)
    expect(h.calls[0]).toBe('select:other')
    expect(h.calls).toContain(`open:${ORCHESTRATOR}`)
    expect(h.calls).toContain(`board:${ORCHESTRATOR}`)
  })

  it('切到未登记项目直接报错，不打开任何会话', async () => {
    const h = harness({ projectId: 'demo' })
    await expect(switchProject(h.store, h.services, 'ghost')).rejects.toThrow('项目不存在或未登记')
    expect(h.calls.some(call => call.startsWith('open:'))).toBe(false)
  })

  it('项目列表过期时先重读工作区，不把新登记项目当成不存在', async () => {
    // 工作台刚登记的项目不在应用启动时的快照里：进入时重读一次即可继续。
    const h = harness({
      projectId: 'demo',
      projects: [],
      reload: () => [{ id: 'demo', projectRoot: 'F:/demo' }, { id: 'fresh', projectRoot: 'F:/fresh' }],
    })
    await enterProject(h.store, h.services, 'fresh', { openBoard: false })
    expect(h.calls[0]).toBe('connect:force')
    expect(h.calls).toContain('select:fresh')
    expect(h.calls).toContain(`open:${ORCHESTRATOR}`)
  })

  it('重读后仍找不到项目才报未登记', async () => {
    const h = harness({ projectId: 'demo', projects: [] })
    await expect(enterProject(h.store, h.services, 'fresh', {})).rejects.toThrow('项目不存在或未登记')
    expect(h.calls).toContain('connect:force')
    expect(h.calls.some(call => call.startsWith('select:') || call.startsWith('open:'))).toBe(false)
  })
})

describe('交给主控后保持看板布局', () => {
  it('主控绑定到不同会话时禁止打开和发送', async () => {
    const h = harness({})
    h.store.ensureOrchestrator = async () => 'other'
    await expect(sendToOrchestrator(h.store, h.services, 'demo', 'private')).rejects.toThrow('会话不匹配')
    expect(h.calls.some(call => /^(open|prompt):/.test(call))).toBe(false)
  })

  it('工作区准备期间切换项目后停止绑定和发送', async () => {
    const h = harness({})
    h.services.workspaces.create = async () => {
      await h.store.selectProject('other')
      return { workspaceId: 'workspace' }
    }
    await expect(sendToOrchestrator(h.store, h.services, 'demo', 'private')).rejects.toThrow('项目已切换')
    expect(h.calls.some(call => /^(create|ensure|open|prompt)/.test(call))).toBe(false)
  })

  it('准备期间切换回原项目也不能恢复过期提交', async () => {
    const h = harness({})
    h.services.workspaces.create = async () => {
      await h.store.selectProject('other')
      await h.store.selectProject('demo')
      return { workspaceId: 'workspace' }
    }
    await expect(sendToOrchestrator(h.store, h.services, 'demo', 'old draft')).rejects.toThrow('项目已切换')
    expect(h.calls.some(call => /^(create|ensure|open|prompt)/.test(call))).toBe(false)
  })

  it('已发送后切换回原项目也不抢回界面', async () => {
    const h = harness({})
    h.services.sessions.prompt = async () => {
      await h.store.selectProject('other')
      await h.store.selectProject('demo')
    }
    await sendToOrchestrator(h.store, h.services, 'demo', 'already sent')
    expect(h.calls.some(call => call.startsWith('conversation:'))).toBe(false)
  })

  it('消息提交后切走时不把用户拉回旧项目', async () => {
    const h = harness({})
    h.services.sessions.prompt = async () => { await h.store.selectProject('other') }
    await sendToOrchestrator(h.store, h.services, 'demo', 'private')
    expect(h.calls.some(call => call.startsWith('conversation:'))).toBe(false)
  })

  it('消息入队后重新打开会话并选中看板，主栏回到看板而不是新对话空页', async () => {
    const h = harness({ projectId: 'demo' })
    await sendToOrchestrator(h.store, h.services, 'demo', '目标：验证布局')
    const promptAt = h.calls.findIndex(call => call.startsWith('prompt:'))
    const conversationAt = h.calls.indexOf(`conversation:${ORCHESTRATOR}`)
    expect(promptAt).toBeGreaterThanOrEqual(0)
    // 工作区切换后会话目录可能还没就绪，发完消息必须再打开一次会话并选中看板。
    expect(conversationAt).toBeGreaterThan(promptAt)
    expect(h.calls).toContain(`board:${ORCHESTRATOR}`)
  })
})
describe('DSH 0.3 主控入口只打开已经绑定的会话', () => {
  it('进入项目不产生空白工作区会话，也不让两次导航相互竞争', async () => {
    const h = harness({})
    await enterProject(h.store, h.services, 'demo')
    expect(h.calls.filter(x => x.startsWith('workspace:'))).toEqual([])
    expect(h.calls.filter(x => x.startsWith('open:'))).toEqual([`open:${ORCHESTRATOR}`])
    expect(h.calls.indexOf('refresh')).toBeLessThan(h.calls.indexOf(`open:${ORCHESTRATOR}`))
  })
})


describe('reopening the existing project orchestrator after host restart', () => {
  it('re-registers the canonical session before opening without new workspace or conversation', async () => {
    const h = harness({ projectId: 'demo' })
    await reopenOrchestrator(h.store, h.services, 'demo', ORCHESTRATOR)
    expect(h.calls).toEqual(['ensure', `conversation:${ORCHESTRATOR}`])
  })
  it('fails closed for stale project, non-canonical session or failed registration', async () => {
    const h = harness({ projectId: 'demo' })
    await reopenOrchestrator(h.store, h.services, 'other', ORCHESTRATOR)
    await reopenOrchestrator(h.store, h.services, 'demo', 'foreign')
    expect(h.calls).toEqual([])
    h.store.ensureOrchestrator = async () => undefined
    await reopenOrchestrator(h.store, h.services, 'demo', ORCHESTRATOR)
    expect(h.calls).toEqual([])
  })
  it('does not reopen after a round-trip project change during registration', async () => {
    const h = harness({ projectId: 'demo' })
    h.store.ensureOrchestrator = async id => {
      await h.store.selectProject('other')
      await h.store.selectProject('demo')
      return id
    }
    await reopenOrchestrator(h.store, h.services, 'demo', ORCHESTRATOR)
    expect(h.calls.some(call => call.startsWith('conversation:'))).toBe(false)
  })
  it('does not open a stale conversation when project selection changes while registration is pending', async () => {
    const h = harness({ projectId: 'demo' })
    const snapshot = h.store.snapshot.bind(h.store)
    let projectId = 'demo'
    h.store.snapshot = () => ({ ...snapshot(), projectId })
    h.store.ensureOrchestrator = async id => { projectId = 'other'; return id }
    await reopenOrchestrator(h.store, h.services, 'demo', ORCHESTRATOR)
    expect(h.calls).toEqual([])
  })
})
