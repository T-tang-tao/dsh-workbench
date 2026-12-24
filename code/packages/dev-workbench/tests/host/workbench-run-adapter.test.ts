import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord } from '../../src/work/model.ts'
import type { RunView, TaskView } from '../../src/shared/api.ts'

function setupHost() {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => records.delete(id),
  }
  const service = new WorkService(repository, undefined, async () => true)
  return Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: service,
    workRunStartTasks: new Map(),
  }) as TestWorkbench
}

const task = (overrides: Partial<TaskView> = {}): TaskView => ({
  taskId: 'task-python-1', runId: 'python-run-1', workRunId: '00000000-0000-4000-8000-000000000501',
  projectId: 'project-python', env: 'test', suite: 'smoke', status: 'running',
  createdAt: '2026-11-18T10:00:00.000Z', startedAt: '2026-11-18T10:01:00.000Z',
  finishedAt: '', outputDir: 'reports/python-run-1', workspaceRoot: '/workspace',
  archiveComplete: false, effectivePass: false, message: 'Running', exitCode: null,
  command: { executable: 'python', argv: [], cwd: '/workspace', display: 'python' },
  ...overrides,
})

const report = (overrides: Partial<RunView> = {}): RunView => ({
  runId: 'python-run-1', projectId: 'project-python', env: 'test', suite: 'smoke',
  outputDir: 'reports/python-run-1', state: 'passed', archiveComplete: true,
  effectivePass: true, errors: [], ...overrides,
})

describe('TestWorkbench Work Run adapter', () => {
  it('holds a Run for stale-context confirmation and dispatches only after the same idempotent request is replayed', async () => {
    const host = setupHost()
    const created = await host.createWork({
      idempotencyKey: 'stale-context-work-01', title: 'Stale Context Work', goal: 'Confirm stale context before dispatch',
    })
    const linked = await host.linkWorkProject({
      workId: created.work.workId, projectId: 'project-stale',
      relationType: 'primary', isPrimary: true, expectedWorkRevision: created.work.revision,
    })
    let work = await host.createWorkPlan({
      workId: linked.workId, expectedWorkRevision: linked.revision,
      goalSnapshot: 'Use a selected project document', acceptanceCriteria: ['Context is confirmed before execution'],
    })
    const planId = work.plans[0].planId
    work = await host.createWorkStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedPlanRevision: work.plans[0].revision, title: 'Run with selected document',
      objective: 'Verify stale document confirmation', order: 1,
      acceptanceCriteria: ['Stale source is explicitly confirmed'], authorizationProfile: 'standard',
      inputRefs: ['document:docs/plan.md'],
      contextPolicy: { rules: [], staleBehavior: 'confirm' },
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'proposed', reason: 'Submit',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'accepted', reason: 'Accept',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'active', reason: 'Activate',
    })
    const step = work.steps[0]
    work = await host.transitionWorkStep({
      workId: work.workId, planId, stepId: step.stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: step.revision, to: 'ready', reason: 'Ready',
    })

    let currentTask = task({ workRunId: '' })
    let launches = 0
    let projectContextReads = 0
    let projectAccessAllowed = true
    Object.assign(host, {
      manager: {
        taskForWorkRun: (workRunId: string) => currentTask.workRunId === workRunId ? currentTask : undefined,
        task: (taskId: string) => {
          if (taskId !== currentTask.taskId) throw new Error('Task not found')
          return currentTask
        },
      },
      snapshot: () => ({ workspaceRoot: '/workspace', pythonExecutable: 'python', runtimeRoot: '/runtime' }),
      query: async (action: string) => action === 'project' ? { environments: [{ id: 'test', revision: 'env-rev-1' }] } : [report()],
      projectContext: async ({ projectId }: { projectId: string }) => {
        projectContextReads++
        if (!projectAccessAllowed) throw new Error('project removed from workspace')
        return {
        projectId, access: { decision: 'allowed', scope: 'workspace_registered_project' },
        assembledAt: '2026-11-18T10:00:00.000Z',
        project: { project: { id: projectId, name: 'Stale Project' }, cases: [], revision: 'project-rev-1' },
        documentIndex: {
          projectId, roots: ['docs'], documents: [{ path: 'docs/plan.md', module: 'docs', bytes: 100, mtime: 1 }],
          errors: [], warnings: [],
        },
        documents: [{ path: 'docs/plan.md', title: 'Plan', content: 'changed document', truncated: false, bytes: 50, mtime: 2 }],
      }
      },
      startTask: async (_request: unknown, workRunId?: string) => {
        launches++
        currentTask = task({ workRunId, status: 'running' })
        return currentTask
      },
      history: async () => [report()],
    })

    const startRequest = {
      workId: work.workId, stepId: step.stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'stale-context-test-run-01',
      testRequest: {
        projectId: 'project-stale', env: 'test', suite: 'smoke', level: 'smoke',
        selection: 'all' as const, caseIds: [], nodeids: [], report: 'json' as const,
      },
    }
    const waiting = await host.startWorkTestRun(startRequest)
    expect(waiting).toMatchObject({ status: 'queued', contextManifest: { state: 'requires_confirmation' } })
    expect(launches).toBe(0)

    const latestWork = await host.getWork(work.workId)
    projectAccessAllowed = false
    await expect(host.confirmWorkRunContext({
      workId: work.workId, runId: waiting.runId, contextId: waiting.contextManifest!.contextId,
      expectedWorkRevision: latestWork!.revision, expectedRevision: waiting.revision,
      reason: '用户确认继续使用该版本文档',
    })).rejects.toThrow('project removed from workspace')
    projectAccessAllowed = true
    const confirmed = await host.confirmWorkRunContext({
      workId: work.workId, runId: waiting.runId, contextId: waiting.contextManifest!.contextId,
      expectedWorkRevision: latestWork!.revision, expectedRevision: waiting.revision,
      reason: '用户确认继续使用该版本文档',
    })
    expect(confirmed.contextManifest).toMatchObject({ state: 'ready', staleConfirmationReason: '用户确认继续使用该版本文档' })
    projectAccessAllowed = false
    await expect(host.startWorkTestRun(startRequest)).rejects.toThrow('project removed from workspace')
    expect(launches).toBe(0)
    projectAccessAllowed = true
    const started = await host.startWorkTestRun(startRequest)
    expect(started).toMatchObject({ status: 'running', taskId: 'task-python-1' })
    expect(launches).toBe(1)
    expect(projectContextReads).toBeGreaterThanOrEqual(5)
  })

  it('creates an idempotent Work Run, binds Task/Python IDs, and requires the Python report for effective pass', async () => {
    const host = setupHost()
    const created = await host.createWork({
      idempotencyKey: 'python-work-create-01', title: 'Python Test Work', goal: 'Execute a test suite',
    })
    const linked = await host.linkWorkProject({
      workId: created.work.workId, projectId: 'project-python',
      relationType: 'primary', isPrimary: true, expectedWorkRevision: created.work.revision,
    })
    let work = await host.createWorkPlan({
      workId: linked.workId, expectedWorkRevision: linked.revision,
      goalSnapshot: 'Run Python test suite', acceptanceCriteria: ['A complete report is archived'],
    })
    const planId = work.plans[0].planId
    work = await host.createWorkStep({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedPlanRevision: work.plans[0].revision, title: 'Run tests',
      objective: 'Execute smoke suite', order: 1,
      acceptanceCriteria: ['Python Runtime report is attached'], authorizationProfile: 'standard',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'proposed', reason: 'Submit',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'accepted', reason: 'Accept',
    })
    work = await host.transitionWorkPlan({
      workId: work.workId, planId, expectedWorkRevision: work.revision,
      expectedRevision: work.plans[0].revision, to: 'active', reason: 'Activate',
    })
    const step = work.steps[0]
    work = await host.transitionWorkStep({
      workId: work.workId, planId, stepId: step.stepId,
      expectedWorkRevision: work.revision, expectedPlanRevision: work.plans[0].revision,
      expectedRevision: step.revision, to: 'ready', reason: 'Ready',
    })

    let currentTask = task({ workRunId: '' })
    const history = [report()]
    const manager = {
      taskForWorkRun: (workRunId: string) => currentTask.workRunId === workRunId ? currentTask : undefined,
      task: (taskId: string) => {
        if (taskId !== currentTask.taskId) throw new Error('Task not found')
        return currentTask
      },
    }
    let launches = 0
    let runtimeReady = false
    let managedResolutions = 0
    Object.assign(host, {
      manager,
      snapshot: () => ({ workspaceRoot: '/workspace', pythonExecutable: '', runtimeRoot: '/runtime' }),
      pythonExecutable: async () => { managedResolutions++; if (!runtimeReady) throw new Error('managed runtime not ready'); return '/managed/python' },
      query: async (action: string, _args: string[], _signal: AbortSignal, config: { pythonExecutable: string }) => {
        if (action === 'project') { expect(config.pythonExecutable).toBe('/managed/python'); return { environments: [{ id: 'test' }] } }
        return history
      },
      projectContext: async ({ projectId }: { projectId: string }) => ({
        projectId, access: { decision: 'allowed', scope: 'workspace_registered_project' },
        assembledAt: '2026-11-18T10:00:00.000Z',
        project: { project: { id: projectId, name: 'Python Project' }, cases: [], revision: 'project-rev-1' },
        documentIndex: { projectId, roots: [], documents: [], errors: [], warnings: [] },
        documents: [],
      }),
      startTask: async (_request: unknown, workRunId?: string) => {
        launches++
        currentTask = task({ workRunId, status: 'running' })
        return currentTask
      },
      history: async () => history,
    })

    const startRequest = {
      workId: work.workId, stepId: step.stepId, expectedWorkRevision: work.revision,
      idempotencyKey: 'python-run-start-001',
      testRequest: {
        projectId: 'project-python', env: 'test', suite: 'smoke', level: 'smoke',
        selection: 'all' as const, caseIds: [], nodeids: [], report: 'json' as const,
      },
    }
    await expect(host.startWorkTestRun(startRequest)).rejects.toThrow('managed runtime not ready')
    expect((await host.getWork(work.workId))?.runs).toEqual([])
    expect(launches).toBe(0)
    runtimeReady = true
    const started = await host.startWorkTestRun(startRequest)
    expect(managedResolutions).toBe(2)
    expect(started).toMatchObject({
      executorType: 'test_engine', status: 'running',
      taskId: 'task-python-1', pythonRunId: 'python-run-1',
    })
    expect(started.evidenceRefs.map(item => item.kind)).toEqual(['log'])
    expect(started.contextManifest).toMatchObject({ state: 'ready', workId: work.workId, stepId: step.stepId, runId: started.runId })
    expect(started.effectivePass).toBeUndefined()
    const replayed = await host.startWorkTestRun(startRequest)
    expect(replayed.runId).toBe(started.runId)
    expect(launches).toBe(1)

    currentTask = task({
      status: 'completed', finishedAt: '2026-11-18T10:03:00.000Z',
      archiveComplete: true, effectivePass: true, exitCode: 0, message: 'Completed',
    })
    const completed = await host.refreshWorkTestRun(work.workId, started.runId)
    expect(completed).toMatchObject({ status: 'succeeded', archiveComplete: true, effectivePass: true })
    expect(completed.evidenceRefs).toHaveLength(3)
  })
})

it('cancels a queued Work Run before Task hand-off and treats repeated cancellation as idempotent', async () => {
  const host = setupHost()
  const created = await host.createWork({
    idempotencyKey: 'cancel-queued-work-01', title: 'Cancel queued Work', goal: 'Exercise queued cancellation',
  })
  const createdRun = await host.createWorkRun({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'cancel-queued-run-01', executorType: 'test_engine',
  })
  Object.assign(host, { manager: { taskForWorkRun: () => undefined } })
  const canceled = await host.cancelWorkRun(created.work.workId, createdRun.run.runId, 'User canceled before dispatch')
  expect(canceled).toMatchObject({ status: 'canceled', effectivePass: false })
  const replay = await host.cancelWorkRun(created.work.workId, createdRun.run.runId, 'Repeat cancel')
  expect(replay.runId).toBe(canceled.runId)
  expect(replay.status).toBe('canceled')
})

it('projects a TaskManager timeout into a terminal Work Run without a passing result', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'timeout-work-01', title: 'Timed Work', goal: 'Exercise timeout projection' })
  const createdRun = await host.createWorkRun({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'timeout-run-01', executorType: 'test_engine',
  })
  const timedOutTask = task({
    workRunId: createdRun.run.runId, status: 'timed_out', timedOut: true, timeoutMs: 60000,
    finishedAt: '2026-11-18T10:02:00.000Z', archiveComplete: false, effectivePass: false,
    message: 'Timed out after 60000ms', exitCode: null,
  })
  Object.assign(host, {
    manager: { taskForWorkRun: () => timedOutTask },
    history: async () => [],
  })
  const refreshed = await host.refreshWorkTestRun(created.work.workId, createdRun.run.runId)
  expect(refreshed).toMatchObject({ status: 'timed_out', effectivePass: false, archiveComplete: false, metrics: { timedOut: true, timeoutMs: 60000 } })
  expect(refreshed.endedAt).toBeTruthy()
})

it('reconciles a persisted active Work Run to interrupted when TaskManager recovered its Task', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'recover-work-01', title: 'Recover Work', goal: 'Reconcile interrupted execution' })
  const createdRun = await host.createWorkRun({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'recover-run-01', executorType: 'test_engine',
  })
  let work = await host.getWork(created.work.workId)
  let run = await host.updateWorkRun({
    workId: created.work.workId, runId: createdRun.run.runId,
    expectedWorkRevision: work!.revision, expectedRevision: createdRun.run.revision,
    status: 'starting', reason: 'Starting before Host restart',
  })
  work = await host.getWork(created.work.workId)
  run = await host.updateWorkRun({
    workId: created.work.workId, runId: createdRun.run.runId,
    expectedWorkRevision: work!.revision, expectedRevision: run.revision,
    status: 'running', reason: 'Running before Host restart',
  })
  const recoveredTask = task({
    workRunId: createdRun.run.runId, status: 'interrupted',
    finishedAt: new Date(Date.now() + 60_000).toISOString(), message: 'Host restarted; execution was interrupted',
  })
  Object.assign(host, { manager: { taskForWorkRun: () => recoveredTask } })
  const reconcile = (host as unknown as { reconcileActiveWorkRuns: () => Promise<void> }).reconcileActiveWorkRuns.bind(host)
  await reconcile()
  const refreshed = await host.getWorkRun(created.work.workId, createdRun.run.runId)
  expect(refreshed).toMatchObject({ status: 'interrupted', effectivePass: false })
})

it('does not mark a Work Run canceled while TaskManager cleanup is still incomplete', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'cancel-cleanup-work-01', title: 'Cleanup Work', goal: 'Preserve cancellation truth' })
  const createdRun = await host.createWorkRun({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'cancel-cleanup-run-01', executorType: 'test_engine',
  })
  let work = await host.getWork(created.work.workId)
  let run = await host.updateWorkRun({
    workId: created.work.workId, runId: createdRun.run.runId,
    expectedWorkRevision: work!.revision, expectedRevision: createdRun.run.revision,
    status: 'starting', reason: 'Task hand-off started',
  })
  work = await host.getWork(created.work.workId)
  run = await host.updateWorkRun({
    workId: created.work.workId, runId: createdRun.run.runId,
    expectedWorkRevision: work!.revision, expectedRevision: run.revision,
    status: 'running', reason: 'Task is running',
  })
  const cleanupFailed = task({
    workRunId: run.runId, status: 'cleanup-failed',
    finishedAt: '', archiveComplete: false, effectivePass: false,
    message: 'Managed process range cleanup is still incomplete',
  })
  Object.assign(host, {
    manager: {
      taskForWorkRun: () => cleanupFailed,
      stop: async () => cleanupFailed,
    },
    history: async () => [],
  })
  const canceled = await host.cancelWorkRun(work.workId, run.runId, 'Stop this execution')
  expect(canceled.status).toBe('running')
  expect(canceled.effectivePass).toBe(false)
  expect(canceled.endedAt).toBeUndefined()
})

it('interrupts a starting Work Run when Host recovery cannot find its Task hand-off', async () => {
  const host = setupHost()
  const created = await host.createWork({ idempotencyKey: 'recover-missing-work-01', title: 'Missing Task', goal: 'Close an orphaned Work Run' })
  const createdRun = await host.createWorkRun({
    workId: created.work.workId, expectedWorkRevision: created.work.revision,
    idempotencyKey: 'recover-missing-run-01', executorType: 'test_engine',
  })
  const work = await host.getWork(created.work.workId)
  await host.updateWorkRun({
    workId: created.work.workId, runId: createdRun.run.runId,
    expectedWorkRevision: work!.revision, expectedRevision: createdRun.run.revision,
    status: 'starting', reason: 'Host stopped during Task hand-off',
  })
  Object.assign(host, { manager: { taskForWorkRun: () => undefined } })
  const reconcile = (host as unknown as { reconcileActiveWorkRuns: () => Promise<void> }).reconcileActiveWorkRuns.bind(host)
  await reconcile()
  const recovered = await host.getWorkRun(created.work.workId, createdRun.run.runId)
  expect(recovered).toMatchObject({
    status: 'interrupted', effectivePass: false,
    errorSummary: 'Persisted Workbench Task is missing after Host recovery',
  })
})
