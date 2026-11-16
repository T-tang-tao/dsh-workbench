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
