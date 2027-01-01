import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { PolicyEngine, SessionIdentity } from '../../src/superagent/host/policy.ts'
import { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, PolicyRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-12-31T00:00:00.000Z'

function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => { rows.set(key, value) },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(rows.get(key))
        rows.set(key, next)
        return next
      },
    }
  }
  return { name: 'dev_workbench_superagent', table, close: async () => undefined }
}

describe('Runtime.resolveSessionModelId (#301)', () => {
  it('uses only exact sequenced projections with a real cancellation signal, never pending/config', async () => {
    const rt1 = new Runtime({} as never, {
      sessionController: {
        create: async () => ({ sessionId: 's1' }),
        resolveAgent: async () => ({ agent: { id: 's1', model: { current: () => ({ provider: 'openai', model: 'gpt-5' }) } } }),
        rename: async () => undefined,
        cancel: async () => undefined,
        projections: async (_request, signal: AbortSignal) => {
          signal.throwIfAborted()
          return { kind: 'sequenced', asOfSeq: 5,
            values: { modelSelection: { lastUsed: { provider: 'DeepSeek', model: 'DeepSeek-Reasoner', reasoningEffort: 'high' }, pending: null } } }
        },
      },
      agents: { get: () => undefined },
    })
    expect(await rt1.resolveSessionModelId('s1')).toBe('deepseek/deepseek-reasoner')

    const rt2 = new Runtime({} as never, {
      sessionController: {
        create: async () => ({ sessionId: 's2' }),
        resolveAgent: async () => ({ agent: undefined }),
        rename: async () => undefined,
        cancel: async () => undefined,
        projections: async () => ({ kind: 'sequenced' as const, values: { modelSelection: { lastUsed: null, pending: { provider: 'anthropic', model: 'claude-opus-4' } } } }),
      },
      agents: {
        get: () => ({ id: 's2', model: { current: () => ({ provider: 'Anthropic', model: 'Claude-Opus-4' }) }, options: { provider: 'fallback', model: 'x' } }),
      },
    })
    expect(await rt2.resolveSessionModelId('s2')).toBeUndefined()

    const rt3 = new Runtime({} as never, {
      sessionController: {
        create: async () => ({ sessionId: 's3' }),
        resolveAgent: async () => ({ agent: undefined }),
        rename: async () => undefined,
        cancel: async () => undefined,
        projections: async () => { throw new Error('unsupported') },
      },
      agents: {
        get: () => ({ id: 's3', options: { provider: 'google', model: 'gemini-3-pro' } }),
      },
    })
    expect(await rt3.resolveSessionModelId('s3')).toBeUndefined()

    const rt4 = new Runtime({} as never, {
      sessionController: {
        create: async () => ({ sessionId: 's4' }),
        resolveAgent: async () => ({ agent: undefined }),
        rename: async () => undefined,
        cancel: async () => undefined,
        projections: async () => ({ kind: 'migration-required' as const, values: { modelSelection: { lastUsed: { provider: 'fallback', model: 'stale-cache' } } } }),
      },
    })
    expect(await rt4.resolveSessionModelId('s4')).toBeUndefined()
  })
})

describe('SuperagentService reviewerDistinctModel end-to-end (#301)', () => {
  let projectRoot = ''
  let headCommit = ''

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'sa-distinct-'))
    execFileSync('git', ['init', '-b', 'main'], { cwd: projectRoot })
    execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: projectRoot })
    execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: projectRoot })
    await writeFile(join(projectRoot, 'a.ts'), 'export const x = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: projectRoot })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: projectRoot })
    headCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).trim()
  })

  afterEach(async () => {
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true })
  })

  it('defaults reviewerDistinctModel=false, bumps policy on change, captures Host models, and enforces distinctness', async () => {
    const domain = memoryDomain()
    const store = new Store(domain as never)
    const identities = new Map<string, SessionIdentity>()
    const sessionModels = new Map<string, { provider: string; model: string }>()
    const bumpPolicy = vi.fn(async () => 2)
    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async () => undefined,
      cancel: async () => ({ stopped: true }),
      stop: async () => ({ kind: 'confirmed', observation: { state: 'stopped', source: 'cancel-ack', epoch: 'e1', at: NOW } }),
      resolveSessionModelId: async (sid: string) => {
        const m = sessionModels.get(sid)
        return m ? `${m.provider}/${m.model}`.toLowerCase() : undefined
      },
      hostEpoch: 'e1',
    } as unknown as Runtime
    const workbench = {
      available: () => true,
      projects: async () => [{ id: 'demo', name: 'Demo', projectRoot }],
      project: async () => ({ id: 'demo', name: 'Demo', projectRoot }),
      assets: async () => ({}),
      run: async () => undefined,
    } as unknown as WorkbenchPort
    const policy = {
      identity: (sessionId: string) => identities.get(sessionId),
      register: (identity: SessionIdentity) => identities.set(identity.sessionId, identity),
      block: async () => undefined,
      check: () => undefined,
      policyVersion: () => 1,
      effectiveCeiling: () => 'workspace-write',
      bumpPolicy,
      defaultTicketPolicy: (ticket: TicketRecord): PolicyRecord => ({
        policyId: `policy-${ticket.ticketId}-1`, ticketId: ticket.ticketId, projectId: ticket.projectId,
        permissionCeiling: 'workspace-write', allowedTools: [], deniedTools: [], allowedCommands: [], deniedCommands: [],
        writes: [ticket.projectRoot], network: false, version: 1, createdAt: NOW,
      }),
    } as unknown as PolicyEngine
    const service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG }, runtime, workbench, policy })

    expect(service.projectPolicy('demo').reviewerDistinctModel).toBe(false)

    // Seed ticket with completed dev execution session and active code review session
    const ticketId = 'SA-301'
    const ticket: TicketRecord = {
      ticketId, projectId: 'demo', projectRoot, title: 'Distinct review', goal: 'Test', kind: 'bug', sourceKind: 'chat',
      status: 'IN_PROGRESS', stage: 'development',
      stages: [{ name: 'development', status: 'RUNNING', assignmentId: 'asg-rev-1' }],
      acceptance: [{ acId: 'AC-1', text: 'works', status: 'pending' }],
      plan: [
        { id: 'step-dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: 'code', role: 'execute', status: 'PASSED' },
        { id: 'step-rev', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: 'review', role: 'review', reviewTarget: 'code', status: 'RUNNING', dependsOn: ['step-dev'] },
      ],
      autonomy: 'confirm', priority: 'P1', mode: 'async', attempt: 2, maxAttempts: 3, dependsOn: [],
      activeAssignmentId: 'asg-rev-1', activeStepId: 'step-rev', revision: 2,
      createdBy: 'owner', createdAt: NOW, updatedAt: NOW, links: [],
    }
    const devAssignment: AssignmentRecord = {
      assignmentId: 'asg-dev', ticketId, agentId: 'agent-developer', stage: 'development', stepId: 'step-dev', role: 'execute',
      instruction: 'code', expectedOutput: 'diff', status: 'ENDED', endReason: 'COMPLETED', sessionIds: ['s-dev'], currentSessionId: 's-dev',
      attempt: 1, createdAt: NOW, startedAt: NOW, endedAt: NOW,
    }
    const devSession: SessionRecord = {
      sessionId: 's-dev', assignmentId: 'asg-dev', ticketId, agentId: 'agent-developer', preset: 'development-engineer',
      status: 'SUCCEEDED', startedAt: NOW, endedAt: NOW, hostEpoch: 'e1', modelId: 'deepseek/deepseek-reasoner',
    }
    const revAssignment1: AssignmentRecord = {
      assignmentId: 'asg-rev-1', ticketId, agentId: 'agent-code-reviewer', stage: 'development', stepId: 'step-rev', role: 'review',
      instruction: 'review', expectedOutput: 'review', status: 'RUNNING', sessionIds: ['s-rev-1'], currentSessionId: 's-rev-1',
      attempt: 2, createdAt: '2026-12-31T00:02:00.000Z', startedAt: '2026-12-31T00:02:00.000Z',
    }
    const revSession1: SessionRecord = {
      sessionId: 's-rev-1', assignmentId: 'asg-rev-1', ticketId, agentId: 'agent-code-reviewer', preset: 'code-reviewer',
      status: 'RUNNING', startedAt: '2026-12-31T00:02:00.000Z', hostEpoch: 'e1',
    }
    await store.putTicket(ticket)
    await store.putAssignment(devAssignment)
    await store.putSession(devSession)
    await store.putAssignment(revAssignment1)
    await store.putSession(revSession1)
    await store.putPolicy(policy.defaultTicketPolicy(ticket))
    identities.set('s-rev-1', {
      sessionId: 's-rev-1', ticketId, assignmentId: 'asg-rev-1', agentId: 'agent-code-reviewer', role: 'worker', preset: 'code-reviewer',
    })

    // The completed executor record already contains the Host observation from its ready report.
    expect(store.session('s-dev')?.modelId).toBe('deepseek/deepseek-reasoner')

    // Same model reviewer -> recorded while the policy is disabled.
    sessionModels.set('s-rev-1', { provider: 'deepseek', model: 'deepseek-reasoner' })
    const rev1 = await service.submitReview({
      ticketId, targetKind: 'code', result: 'PASS', summary: 'same model review', commit: headCommit,
    }, 's-rev-1')
    expect(rev1.modelId).toBe('deepseek/deepseek-reasoner')
    sessionModels.delete('s-rev-1')
    const unknownReview = await service.submitReview({
      ticketId, targetKind: 'code', result: 'PASS', summary: 'projection unavailable', commit: headCommit,
    }, 's-rev-1')
    expect(unknownReview.modelId).toBeUndefined()
    expect(store.session('s-rev-1')?.modelId).toBeUndefined()
    sessionModels.set('s-rev-1', { provider: 'deepseek', model: 'deepseek-reasoner' })
    await service.submitReview({ ticketId, targetKind: 'code', result: 'PASS', summary: 'same model confirmed', commit: headCommit }, 's-rev-1')

    const detail1 = await service.report({
      ticketId, state: 'ready', summary: 'review done', evidence: [{ acId: 'AC-1', kind: 'note', locator: 'rev1' }], requestId: 'rep-rev-1',
    }, 's-rev-1')
    expect(detail1.eval?.gate).toBe('PASS')
    expect(detail1.eval?.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(true)
    expect(detail1.eval?.executorModelId).toBe('deepseek/deepseek-reasoner')
    expect(detail1.eval?.reviewerModelId).toBe('deepseek/deepseek-reasoner')

    // A policy change must not let a historical same-model PASS advance under the new policy.
    await service.setProjectPolicy('demo', { reviewerDistinctModel: true }, 0)
    expect(service.projectPolicy('demo').reviewerDistinctModel).toBe(true)
    expect(bumpPolicy).toHaveBeenCalled()
    await expect(service.decideTicket(ticketId, 'PASS')).rejects.toThrow(/reviewer-distinct/)

    // Now distinct model reviewer re-reviews -> Eval PASS
    const revAssignment2: AssignmentRecord = {
      ...revAssignment1, assignmentId: 'asg-rev-2', sessionIds: ['s-rev-2'], currentSessionId: 's-rev-2', attempt: 3,
      createdAt: '2026-12-31T00:05:00.000Z', startedAt: '2026-12-31T00:05:00.000Z',
    }
    const revSession2: SessionRecord = {
      ...revSession1, sessionId: 's-rev-2', assignmentId: 'asg-rev-2', startedAt: '2026-12-31T00:05:00.000Z',
    }
    await store.putAssignment(revAssignment2)
    await store.putSession(revSession2)
    await store.updateTicket(ticketId, cur => ({
      ...cur, status: 'IN_PROGRESS', activeAssignmentId: 'asg-rev-2', activeStepId: 'step-rev', blockedReason: undefined,
      plan: cur.plan.map(s => s.id === 'step-rev' ? { ...s, status: 'RUNNING' as const } : s),
      revision: cur.revision + 1,
    }))
    identities.set('s-rev-2', {
      sessionId: 's-rev-2', ticketId, assignmentId: 'asg-rev-2', agentId: 'agent-code-reviewer', role: 'worker', preset: 'code-reviewer',
    })
    sessionModels.set('s-rev-2', { provider: 'anthropic', model: 'claude-opus-4' })

    const rev2 = await service.submitReview({
      ticketId, targetKind: 'code', result: 'PASS', summary: 'distinct model review', commit: headCommit,
    }, 's-rev-2')
    expect(rev2.modelId).toBe('anthropic/claude-opus-4')

    const detail2 = await service.report({
      ticketId, state: 'ready', summary: 'review done', evidence: [{ acId: 'AC-1', kind: 'note', locator: 'rev2' }], requestId: 'rep-rev-2',
    }, 's-rev-2')
    expect(detail2.eval?.gate).toBe('PASS')
    expect(detail2.eval?.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(true)
    expect(detail2.eval?.executorModelId).toBe('deepseek/deepseek-reasoner')
    expect(detail2.eval?.reviewerModelId).toBe('anthropic/claude-opus-4')
  })
})
