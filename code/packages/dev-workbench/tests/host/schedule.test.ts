import { expect, it, vi } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { QueryCache } from '../../src/host/query-cache.ts'

it('marks late scans as delayed, retries failures, and prevents overlapping ticks', async () => {
  const analyses: Record<string, unknown>[] = []
  let fail = true
  let releaseWorkspace!: () => void
  let blockWorkspace = false
  const workspaceGate = new Promise<void>(resolve => { releaseWorkspace = resolve })
  const query = vi.fn(async (operation: string, _args: string[], _signal: AbortSignal, _config: unknown, payload?: Record<string, unknown>) => {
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
  })
  const target = Object.assign(Object.create(TestWorkbench.prototype), {
    closing: false, scheduleRunning: false, scheduledProjects: new Set<string>(), scheduledAnalyses: new Set<string>(),
    startedAt: new Date(),
    snapshot: () => ({ workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'C:/runtime' }),
    query,cache:new QueryCache(),
  }) as TestWorkbench
  const tick = (target as unknown as { scheduleTick: () => Promise<void> }).scheduleTick.bind(target)

  await tick()
  expect(analyses).toEqual([{ delayed: true }])
  expect(target['scheduledProjects'].size).toBe(0)

  fail = false
  blockWorkspace = true
  const first = tick()
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(5))
  await tick()
  expect(query).toHaveBeenCalledTimes(5)
  releaseWorkspace()
  await first
  expect(analyses).toEqual([{ delayed: true }, { delayed: true }])
  expect(target['scheduledProjects'].size).toBe(1)
  vi.clearAllTimers()
})

it('does not analyze a project removed after the scheduler read its initial project list',async()=>{
  let reads=0;const actions:string[]=[]
  const target=Object.assign(Object.create(TestWorkbench.prototype),{
    closing:false,scheduleRunning:false,scheduledProjects:new Set(),scheduledAnalyses:new Set(),startedAt:new Date(),cache:new QueryCache(),
    snapshot:()=>({workspaceRoot:'C:/workspace',pythonExecutable:'python',runtimeRoot:'C:/runtime'}),
    query:async(action:string)=>{actions.push(action);if(action==='workspace')return {projects:++reads===1?[{id:'removed'}]:[]};if(action==='impact')return {source:{scheduleEnabled:true,scheduleTime:'00:00'}};throw new Error('must not analyze')},
  }) as TestWorkbench
  await target['scheduleTick']()
  expect(actions).toEqual(['workspace','impact','workspace'])
  expect(target['scheduledAnalyses'].size).toBe(0)
  clearTimeout(target['scheduler'])
})
