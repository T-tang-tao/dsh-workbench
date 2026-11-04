import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { Runtime, type AgentHandle, type SessionControllerPort, type WorkspaceHandle, type WorkspaceRegistryPort } from '../src/host/runtime.ts'

function agent(id: string): AgentHandle {
  return { id, session: {}, ctx: { systemPrompt: { section: () => undefined } } }
}

function runtimeWith(options: {
  resolve?: (sessionId: string) => AgentHandle | undefined
  attach?: (sessionId: string) => Promise<void>
  created?: string[]
} = {}) {
  const sent: string[] = []
  const createdSessions = new Set<string>()
  const controller: SessionControllerPort = {
    create: async request => {
      (options.created ?? sent).push(String(request.workspaceId))
      createdSessions.add(String(request.sessionId))
      return { sessionId: String(request.sessionId) }
    },
    resolveAgent: async sessionId => {
      const found = options.resolve ? options.resolve(sessionId) : createdSessions.has(sessionId) ? agent(sessionId) : undefined
      return found ? { agent: found } : { error: { code: 'session/not-found' } }
    },
    rename: async () => undefined,
    cancel: async () => undefined,
  }
  const attach = vi.fn(options.attach ?? (async () => undefined))
  const workspace: WorkspaceHandle = { id: 'ws-1', attachSession: attach }
  const registry: WorkspaceRegistryPort = { create: async () => workspace }
  const runtime = new Runtime({} as Context, {
    sessionController: controller,
    agents: { get: () => undefined },
    workspaceRegistry: registry,
    permissionPresets: { set: () => undefined },
  })
  return { runtime, attach, created: options.created ?? sent }
}

describe('Runtime workspace membership', () => {
  it('passes the DSH workspace id to session creation and attaches the session', async () => {
    const created: string[] = []
    const { runtime, attach } = runtimeWith({ created })
    await runtime.ensureSession({ sessionId: 's1', projectRoot: 'F:/repo', preset: 'p', permission: 'read-only', title: 't' })

    expect(created).toEqual(['ws-1'])
    expect(attach).toHaveBeenCalledWith('s1')
    expect(await runtime.workspaceId('F:/repo')).toBe('ws-1')
  })

  it('re-attaches an existing session so old sessions are repaired', async () => {
    const { runtime, attach } = runtimeWith({ resolve: () => agent('s2') })
    await runtime.ensureSession({ sessionId: 's2', projectRoot: 'F:/repo', preset: 'p', permission: 'read-only', title: 't' })

    expect(attach).toHaveBeenCalledWith('s2')
  })

  it('does not abort dispatch when the workspace rejects membership', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { runtime } = runtimeWith({ attach: async () => { throw new Error('cwd mismatch') } })

    await expect(runtime.ensureSession({ sessionId: 's3', projectRoot: 'F:/repo', preset: 'p', permission: 'read-only', title: 't' })).resolves.toBeDefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
