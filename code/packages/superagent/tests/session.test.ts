import { describe, expect, it } from 'vitest'
import type { SuperagentStore } from '../src/client/store.ts'
import { enterProject, type SuperagentServices } from '../src/client/session.ts'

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
function harness(input: { archived?: string[]; pinned?: string[] }): Harness {
  const calls: string[] = []
  let archived = new Set(input.archived ?? [])
  let pinned = new Set(input.pinned ?? [])
  const store = {
    selectProject: async (projectId: string) => { calls.push(`select:${projectId}`) },
    snapshot: () => ({
      workspace: { projects: [{ id: 'demo', projectRoot: 'F:/demo' }] },
      workflow: undefined,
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
