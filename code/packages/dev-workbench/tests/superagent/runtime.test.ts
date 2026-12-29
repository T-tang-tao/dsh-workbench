import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import type { IsolationRecord } from '../../src/superagent/host/schema.ts'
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

describe('released execution workspace registry cleanup', () => {
  it.each(['legacy','compact'])('removes only the stopped and released owned %s checkout record, preserving other workspaces', async layout => {
    const root=await mkdtemp(join(tmpdir(),'sa-workspace-cleanup-'))
    try {
      const projectRoot=join(root,'project'), sessionId='sa-worker-test', isolationId='iso-ticket-assignment-'+sessionId
      const bucket=createHash('sha256').update(resolve(projectRoot).toLowerCase()).digest('hex').slice(0,16)
      const seg=layout==='legacy'?isolationId:'l-'+createHash('sha256').update(isolationId).digest('hex').slice(0,24)
      const lease=join(root,'dsh-workbench-superagent-isolation',bucket,'leases',seg), executionRoot=join(lease,'worktree')
      const record={isolationId,ticketId:'ticket',assignmentId:'assignment',projectRoot,sessionId,executionRoot,worktreePath:executionRoot,dataRoot:join(lease,'test-data'),reportRoot:join(lease,'reports'),status:'released',mode:'worktree',stop:{state:'stop-confirmed'}} as IsolationRecord
      const deletion=vi.fn(async()=>true)
      const runtime=new Runtime({} as Context,{workspaceRegistry:{create:async()=>{throw Error('must never create')},list:()=>[
        {id:'owned',path:executionRoot,sessionIds:[sessionId],attachSession:async()=>undefined},
        {id:'project',path:projectRoot,sessionIds:['sa-work-parent'],attachSession:async()=>undefined},
        {id:'other',path:join(root,'other'),sessionIds:[sessionId],attachSession:async()=>undefined},
      ],delete:deletion} as unknown as WorkspaceRegistryPort})
      expect(await runtime.releaseExecutionWorkspace(record)).toMatchObject({state:'removed'})
      expect(deletion).toHaveBeenCalledExactlyOnceWith('owned')
      deletion.mockClear()
      expect(await runtime.releaseExecutionWorkspace({...record,status:'leased'})).toMatchObject({state:'skipped'})
      expect(await runtime.releaseExecutionWorkspace({...record,mode:'shared-readonly'})).toMatchObject({state:'skipped'})
      expect(await runtime.releaseExecutionWorkspace({...record,stop:undefined})).toMatchObject({state:'skipped'})
      expect(await runtime.releaseExecutionWorkspace({...record,executionRoot:projectRoot})).toMatchObject({state:'pending'})
      await mkdir(executionRoot,{recursive:true})
      expect(await runtime.releaseExecutionWorkspace(record)).toMatchObject({state:'pending'})
      expect(deletion).not.toHaveBeenCalled()
    } finally {await rm(root,{recursive:true,force:true})}
  })

  it('does not delete a matched record containing any foreign session or unsupported registry', async()=>{
    const root=await mkdtemp(join(tmpdir(),'sa-workspace-foreign-'))
    try {
      const projectRoot=join(root,'project'), sessionId='sa-worker-test', isolationId='iso-ticket-assignment-'+sessionId
      const bucket=createHash('sha256').update(resolve(projectRoot).toLowerCase()).digest('hex').slice(0,16)
      const lease=join(root,'dsh-workbench-superagent-isolation',bucket,'leases',isolationId), executionRoot=join(lease,'worktree')
      const record={isolationId,ticketId:'ticket',assignmentId:'assignment',projectRoot,sessionId,executionRoot,worktreePath:executionRoot,dataRoot:join(lease,'test-data'),reportRoot:join(lease,'reports'),status:'released',mode:'worktree',stop:{state:'stop-confirmed'}} as IsolationRecord
      const deletion=vi.fn(async()=>true), foreign={id:'foreign',path:executionRoot,sessionIds:[sessionId,'user-session'],attachSession:async()=>undefined}
      const runtime=new Runtime({} as Context,{workspaceRegistry:{create:async()=>foreign,list:()=>[foreign],delete:deletion} as unknown as WorkspaceRegistryPort})
      expect(await runtime.releaseExecutionWorkspace(record)).toMatchObject({state:'pending'})
      expect(deletion).not.toHaveBeenCalled()
      const oldRuntime=new Runtime({} as Context,{workspaceRegistry:{create:async()=>foreign}})
      expect(await oldRuntime.releaseExecutionWorkspace(record)).toMatchObject({state:'unsupported'})
    } finally { await rm(root,{recursive:true,force:true}) }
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

describe('Runtime stop confirmation', () => {
  function stopRuntime(options: {
    inspect?: SessionControllerPort['inspect']
    agents?: { get(sessionId: string): AgentHandle | undefined }
    cancel?: SessionControllerPort['cancel']
    hostEpoch?: string
    sessionsProcessScoped?: boolean
  } = {}) {
    const controller: SessionControllerPort = {
      create: async request => ({ sessionId: String(request.sessionId) }),
      resolveAgent: async () => ({ error: { code: 'session/not-found' } }),
      rename: async () => undefined,
      cancel: options.cancel ?? (async () => undefined),
      ...(options.inspect ? { inspect: options.inspect } : {}),
    }
    const runtime = new Runtime({} as Context, {
      sessionController: controller,
      agents: options.agents ?? { get: () => undefined },
    }, {
      hostEpoch: options.hostEpoch ?? 'epoch-now',
      stopTimeoutMs: 80,
      stopPollMs: 5,
      sessionsProcessScoped: options.sessionsProcessScoped,
    })
    return runtime
  }

  it('confirms when inspect reports stopped', async () => {
    const runtime = stopRuntime({ inspect: async () => ({ state: 'stopped', status: 'ended' }) })
    const outcome = await runtime.stop('s1')
    expect(outcome).toMatchObject({ kind: 'confirmed', observation: { state: 'stopped', source: 'session-controller' } })
  })

  it('treats absent in the current epoch as stopped and absent in an old epoch as unknown', async () => {
    const runtime = stopRuntime({ inspect: async () => ({ state: 'absent' }) })
    expect((await runtime.stop('s1')).kind).toBe('confirmed')

    const stale = await stopRuntime({ inspect: async () => ({ state: 'absent' }) }).stop('s1', { sessionEpoch: 'epoch-old' })
    expect(stale).toMatchObject({ kind: 'timeout', observation: { state: 'unknown' } })
  })

  it('does not let a current inspect epoch override an older dispatch epoch', async () => {
    const outcome = await stopRuntime({ inspect: async () => ({ state: 'absent', epoch: 'epoch-now' }) })
      .stop('s1', { sessionEpoch: 'epoch-old' })
    expect(outcome).toMatchObject({ kind: 'timeout', observation: { state: 'unknown' } })
  })

  it('does not confirm absent for recovery of a historical session without an epoch', async () => {
    const outcome = await stopRuntime({ inspect: async () => ({ state: 'absent', epoch: 'epoch-now' }) })
      .stop('s1', { requireKnownEpoch: true })
    expect(outcome).toMatchObject({ kind: 'timeout', observation: { state: 'unknown' } })
  })

  it('does not use a current process-local idle Agent to confirm an older dispatch', async () => {
    const outcome = await stopRuntime({ agents: { get: () => ({ id: 's1', status: 'idle' }) } })
      .stop('s1', { sessionEpoch: 'epoch-old' })
    expect(outcome).toMatchObject({ kind: 'timeout', observation: { state: 'unknown' } })
  })

  it('does not keep polling an unobservable prior epoch after cancel has settled', async () => {
    let reads = 0
    const outcome = await stopRuntime({
      cancel: async () => ({ accepted: true }),
      agents: { get: () => { reads += 1; return undefined } },
    }).stop('s1', { sessionEpoch: 'epoch-old' })
    expect(outcome).toMatchObject({ kind: 'timeout', observation: { state: 'unknown' } })
    expect(reads).toBeLessThanOrEqual(3)
  })

  it('accepts sessionsProcessScoped for cross-epoch absent', async () => {
    const runtime = stopRuntime({
      inspect: async () => ({ state: 'absent' }),
      hostEpoch: 'epoch-now',
      sessionsProcessScoped: true,
    })
    expect((await runtime.stop('s1', { sessionEpoch: 'epoch-old' })).kind).toBe('confirmed')
  })

  it('uses Agent status whitelist when inspect is unavailable', async () => {
    const stopped = await stopRuntime({ agents: { get: () => ({ id: 's1', status: 'idle' }) } }).stop('s1')
    expect(stopped).toMatchObject({ kind: 'confirmed', observation: { source: 'agents', status: 'idle' } })

    const unknown = await stopRuntime({ agents: { get: () => ({ id: 's1', status: 'mystery' }) } }).stop('s1')
    expect(unknown.kind).toBe('timeout')
  })

  it('accepts an explicit cancel acknowledgement but not a plain resolve', async () => {
    const acked = await stopRuntime({
      cancel: async () => ({ stopped: true }),
      agents: { get: () => ({ id: 's1', status: 'running' }) },
    }).stop('s1')
    expect(acked).toMatchObject({ kind: 'confirmed', observation: { source: 'cancel-ack' } })

    const plain = await stopRuntime({
      cancel: async () => undefined,
      agents: { get: () => ({ id: 's1', status: 'running' }) },
    }).stop('s1')
    expect(plain.kind).toBe('timeout')
  })

  it('still confirms from observation when cancel rejects', async () => {
    const runtime = stopRuntime({
      cancel: async () => { throw new Error('cancel unavailable') },
      inspect: async () => ({ state: 'stopped' }),
    })
    expect((await runtime.stop('s1')).kind).toBe('confirmed')
  })

  it('returns unsupported when there is no observation capability', async () => {
    const runtime = new Runtime({} as Context, {
      sessionController: {
        create: async () => ({ sessionId: 's1' }),
        resolveAgent: async () => ({}),
        rename: async () => undefined,
        cancel: async () => undefined,
      },
    })
    expect(await runtime.stop('s1')).toMatchObject({ kind: 'unsupported' })
  })
})
