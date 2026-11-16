import { describe, expect, it } from 'vitest'
import type { SuperagentStore } from '../../src/superagent/client/store.ts'
import { enterProject, switchProject, type SuperagentServices } from '../../src/superagent/client/session.ts'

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
}): Harness {
  const calls: string[] = []
  let archived = new Set(input.archived ?? [])
  let pinned = new Set(input.pinned ?? [])
  const store = {
    selectProject: async (projectId: string) => { calls.push(`select:${projectId}`) },
    snapshot: () => ({
      workspace: { projects: input.projects ?? [{ id: 'demo', projectRoot: 'F:/demo' }] },
      workflow: undefined,
      projectId: input.projectId ?? 'demo',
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
})
