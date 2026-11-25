import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { Runtime, type AgentHandle, type SessionControllerPort, type WorkspaceHandle, type WorkspaceRegistryPort } from '../../src/superagent/host/runtime.ts'

function agent(id: string): AgentHandle {
  return { id, session: {}, ctx: { systemPrompt: { section: () => undefined } } }
}

function runtimeWith(options: {
  resolve?: (sessionId: string) => AgentHandle | undefined
  attach?: (sessionId: string) => Promise<void>
  created?: string[]
  requests?: Record<string, unknown>[]
} = {}) {
  const created = options.created ?? []
  const requests = options.requests ?? []
  const createdSessions = new Set<string>()
  const controller: SessionControllerPort = {
    create: async request => {
      requests.push(request)
      created.push(String(request.workspaceId))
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
  return { runtime, attach, created, requests }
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

  it('uses the fixed Agent Preset without inventing an unsupported Session model override', async () => {
    const { runtime, requests } = runtimeWith()
    await runtime.ensureSession({ sessionId: 's1', projectRoot: 'F:/repo', preset: 'code-reviewer', permission: 'read-only', title: 't' })

    expect(requests).toHaveLength(1)
    expect(requests[0]).toEqual({ sessionId: 's1', workspaceId: 'ws-1', agentPreset: 'code-reviewer' })
    expect(requests[0]).not.toHaveProperty('modelId')
    expect(requests[0]).not.toHaveProperty('model')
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

describe('Runtime Work-scoped session identity', () => {
  const workId = '00000000-0000-4000-8000-000000000001'

  it('derives a deterministic Work session and parses it back', () => {
    const sessionId = Runtime.workSessionId(workId)
    expect(sessionId).toBe(`sa-work-${workId}`)
    expect(Runtime.workIdFromSession(sessionId)).toBe(workId)
  })

  it('does not treat a Project orchestrator or malformed id as a Work session', () => {
    expect(Runtime.workIdFromSession('sa-orchestrator-abc123')).toBeUndefined()
    expect(Runtime.workIdFromSession('sa-work-not-a-uuid')).toBeUndefined()
    expect(Runtime.workIdFromSession(undefined)).toBeUndefined()
  })
})
