import { expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { QueryCache } from '../../src/host/query-cache.ts'

type Query = (operation: string, args: string[], signal: AbortSignal, config: unknown, payload?: Record<string, unknown>) => Promise<unknown>

function scheduler(query: Query, extra: Record<string, unknown> = {}) {
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    closing: false,
    scheduleRunning: false,
    scheduledProjects: new Set<string>(),
    scheduledAnalyses: new Set<string>(),
    schedulePlans: new Map<string, unknown>(),
    scheduleRetries: new Map<string, number>(),
    startedAt: new Date(),
    cache: new QueryCache(),
    snapshot: () => ({ workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'C:/runtime' }),
    query,
    ...extra,
  }) as TestWorkbench
  const tick = () => (target as unknown as { scheduleTick: () => Promise<void> }).scheduleTick()
  return { target, tick, stop: () => clearTimeout(target['scheduler']) }
}

it('marks late scans as delayed, retries failures, and prevents overlapping ticks', async () => {
  const analyses: Record<string, unknown>[] = []
  const modes: unknown[] = []
  let fail = true
  let releaseWorkspace!: () => void
  let blockWorkspace = false
  const workspaceGate = new Promise<void>(resolve => { releaseWorkspace = resolve })
  const { target, tick, stop } = scheduler(async (operation: string, _args, _signal, _config, payload) => {
    if (operation === 'workspace') {
      if (blockWorkspace) await workspaceGate
      return { projects: [{ id: 'demo' }] }
    }
    if (operation === 'impact') return { source: { scheduleEnabled: true, scheduleTime: '00:00' }, lastSuccessAt: '2026-10-20T09:00:00Z' }
    if (operation === 'analyze-changes') {
      analyses.push(payload || {})
      return { lastError: fail ? 'temporary authentication error' : '' }
    }
    throw new Error(`unexpected operation: ${operation}`)
  }, {
    projectOperation: async (_config: unknown, _projectId: string, operation: () => Promise<unknown>, mode: unknown) => {
      modes.push(mode)
      return operation()
    },
  })

  await tick()
  expect(analyses).toEqual([{ delayed: true }])
  expect(modes).toEqual(['mutation'])
  expect(target['scheduledProjects'].size).toBe(0)
  expect(target['scheduleRetries'].size).toBe(1)

  fail = false
  blockWorkspace = true
  const running = tick()
  await tick()
  releaseWorkspace()
  await running
  expect(analyses).toEqual([{ delayed: true }, { delayed: true }])
  expect(target['scheduledProjects'].size).toBe(1)
  expect(target['scheduleRetries'].size).toBe(0)
  stop()
})

it('does not analyze a project removed after the scheduler read its initial project list', async () => {
  let reads = 0
  const actions: string[] = []
  const { target, tick, stop } = scheduler(async (action: string) => {
    actions.push(action)
    if (action === 'workspace') return { projects: ++reads === 1 ? [{ id: 'removed' }] : [] }
    if (action === 'impact') return { source: { scheduleEnabled: true, scheduleTime: '00:00' } }
    throw new Error('must not analyze')
  })

  await tick()
  expect(actions).toEqual(['workspace', 'impact', 'workspace'])
  expect(target['scheduledAnalyses'].size).toBe(0)
  stop()
})

it('reuses the cached schedule plan on idle wakes and re-reads it after a configuration change', async () => {
  const actions: string[] = []
  const { target, tick, stop } = scheduler(async (action: string) => {
    actions.push(action)
    if (action === 'workspace') return { projects: [{ id: 'demo' }] }
    if (action === 'impact') return { source: { scheduleEnabled: false, scheduleTime: '09:00' } }
    throw new Error(`must not analyze: ${action}`)
  })

  await tick()
  expect(actions).toEqual(['workspace', 'impact'])

  // A second wake the same day must not spawn another `impact` read.
  await tick()
  expect(actions).toEqual(['workspace', 'impact', 'workspace'])

  // Saving schedule configuration invalidates the plan, so the next wake re-reads it.
  ;(target as unknown as { invalidate: (scope?: string) => void }).invalidate()
  await tick()
  expect(actions).toEqual(['workspace', 'impact', 'workspace', 'workspace', 'impact'])
  stop()
})
