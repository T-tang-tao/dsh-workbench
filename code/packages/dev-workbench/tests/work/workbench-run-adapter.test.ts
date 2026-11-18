import { describe, expect, it } from 'vitest'
import type { RunView, TaskView } from '../../src/shared/api.ts'
import type { Run } from '../../src/work/model.ts'
import { projectWorkbenchRun } from '../../src/work/workbench-run-adapter.ts'

const run = (overrides: Partial<Run> = {}): Run => ({
  runId: '00000000-0000-4000-8000-000000000401',
  workId: '00000000-0000-4000-8000-000000000402',
  stepId: '00000000-0000-4000-8000-000000000403',
  executorType: 'test_engine',
  status: 'queued',
  attempt: 1,
  taskId: undefined,
  logRefs: [],
  evidenceRefs: [],
  metrics: {},
  archiveComplete: false,
  idempotencyKey: 'python-run-test-001',
  idempotencyPayloadHash: 'b'.repeat(64),
  statusHistory: [],
  createdAt: '2026-11-18T10:00:00.000Z',
  updatedAt: '2026-11-18T10:00:00.000Z',
  revision: 1,
  ...overrides,
})

const task = (overrides: Partial<TaskView> = {}): TaskView => ({
  taskId: 'task-1',
  runId: 'python-run-1',
  workRunId: '00000000-0000-4000-8000-000000000401',
  projectId: 'project-1',
  env: 'test',
  suite: 'smoke',
  status: 'running',
  createdAt: '2026-11-18T10:00:00.000Z',
  startedAt: '2026-11-18T10:01:00.000Z',
  finishedAt: '',
  outputDir: 'reports/python-run-1',
  workspaceRoot: '/workspace',
  archiveComplete: false,
  effectivePass: false,
  message: 'Running',
  exitCode: null,
  command: { executable: 'python', argv: [], cwd: '/workspace', display: 'python' },
  ...overrides,
})

const pythonRun = (overrides: Partial<RunView> = {}): RunView => ({
  runId: 'python-run-1',
  projectId: 'project-1',
  env: 'test',
  suite: 'smoke',
  outputDir: 'reports/python-run-1',
  state: 'passed',
  archiveComplete: true,
  effectivePass: true,
  errors: [],
  ...overrides,
})

describe('Workbench / Python Runtime Run adapter', () => {
  it('maps TaskManager and Python Runtime identities separately', () => {
    const projected = projectWorkbenchRun(run(), task())
    expect(projected).toMatchObject({
      targetStatus: 'running', taskId: 'task-1', pythonRunId: 'python-run-1',
      startedAt: '2026-11-18T10:01:00.000Z', archiveComplete: false,
    })
    expect(projected.evidence.map(item => item.kind)).toEqual(['log'])
  })

  it('requires the completed archived Python report before setting effectivePass', () => {
    const completedTask = task({
      status: 'completed', finishedAt: '2026-11-18T10:03:00.000Z',
      archiveComplete: true, effectivePass: true, exitCode: 0, message: 'Completed',
    })
    const withoutReport = projectWorkbenchRun(run(), completedTask)
    expect(withoutReport.targetStatus).toBe('succeeded')
    expect(withoutReport.archiveComplete).toBe(true)
    expect(withoutReport.effectivePass).toBe(false)

    const withReport = projectWorkbenchRun(run(), completedTask, pythonRun())
    expect(withReport).toMatchObject({
      targetStatus: 'succeeded', archiveComplete: true, effectivePass: true, exitCode: 0,
      endedAt: '2026-11-18T10:03:00.000Z',
    })
    expect(withReport.evidence.map(item => item.kind)).toEqual(['log', 'test_result', 'output'])
  })

  it('keeps failed or interrupted Tasks from becoming effective passes', () => {
    const failed = projectWorkbenchRun(run(), task({
      status: 'failed', finishedAt: '2026-11-18T10:02:00.000Z',
      message: 'Runtime error', exitCode: 1,
    }), pythonRun())
    expect(failed.targetStatus).toBe('failed')
    expect(failed.effectivePass).toBe(false)
    expect(failed.errorSummary).toBe('Runtime error')
  })

  it('does not emit duplicate log or report references on refresh', () => {
    const existing = run({
      evidenceRefs: [{
        evidenceId: '00000000-0000-4000-8000-000000000404',
        kind: 'log', sourceSystem: 'workbench', sourceId: 'task-1',
        locator: 'workbench://tasks/task-1/logs', createdAt: '2026-11-18T10:00:00.000Z',
        metadata: {},
      }],
    })
    const projected = projectWorkbenchRun(existing, task(), pythonRun())
    expect(projected.evidence.map(item => item.kind)).toEqual(['test_result', 'output'])
  })
})
