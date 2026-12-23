import { randomUUID } from 'node:crypto'
import type { RunView, TaskView } from '../shared/api.ts'
import type { Run, RunEvidenceRef, RunStatus } from './model.ts'

export interface WorkbenchRunProjection {
  targetStatus?: RunStatus
  taskId: string
  pythonRunId: string
  startedAt?: string
  endedAt?: string
  exitCode?: number
  errorSummary?: string
  archiveComplete: boolean
  effectivePass?: boolean
  metrics: Record<string, string | number | boolean>
  evidence: {
    evidenceId: string
    kind: 'log' | 'test_result' | 'output'
    sourceSystem: 'workbench' | 'python_runtime'
    sourceId: string
    locator: string
    title: string
    createdAt: string
    metadata: RunEvidenceRef['metadata']
  }[]
}

/** Project TaskManager lifecycle and Python Runtime report facts into one Work Run. */
export function projectWorkbenchRun(run: Run, task: TaskView, pythonRun?: RunView): WorkbenchRunProjection {
  let targetStatus: RunStatus | undefined
  if (task.status === 'starting') targetStatus = 'starting'
  else if (['running', 'cancelling', 'cleanup-failed'].includes(task.status)) targetStatus = 'running'
  else if (task.status === 'completed') targetStatus = 'succeeded'
  else if (task.status === 'failed') targetStatus = 'failed'
  else if (task.status === 'timed_out') targetStatus = 'timed_out'
  else if (task.status === 'cancelled') targetStatus = 'canceled'
  else if (task.status === 'interrupted' || task.status === 'orphaned') targetStatus = 'interrupted'

  const terminal = ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(run.status)
  if (terminal) targetStatus = undefined
  const archiveComplete = task.archiveComplete === true && (!pythonRun || pythonRun.archiveComplete === true)
  const effectivePass = task.status === 'completed'
    && archiveComplete
    && task.effectivePass === true
    && pythonRun?.archiveComplete === true
    && pythonRun.effectivePass === true
  const publishesEffectivePass = ['completed', 'failed', 'timed_out', 'cancelled', 'interrupted', 'orphaned', 'cleanup-failed'].includes(task.status)
  const errors = pythonRun?.errors ?? []
  const rawErrorSummary = errors.length > 0 ? errors.join('\n')
    : pythonRun && pythonRun.state !== 'passed' ? 'Python Runtime state: ' + pythonRun.state
    : ['failed', 'timed_out', 'interrupted', 'orphaned', 'cleanup-failed'].includes(task.status) ? task.message : undefined
  const errorSummary = rawErrorSummary?.slice(0, 5000)
  const createdAt = task.finishedAt || task.createdAt
  const existing = new Set(run.evidenceRefs.map(item => item.kind + ':' + item.sourceId))
  const evidence: WorkbenchRunProjection['evidence'] = []
  if (!existing.has('log:' + task.taskId)) {
    evidence.push({
      evidenceId: randomUUID(), kind: 'log', sourceSystem: 'workbench',
      sourceId: task.taskId, locator: 'workbench://tasks/' + task.taskId + '/logs',
      title: 'Workbench Task Log', createdAt,
      metadata: { taskId: task.taskId, status: task.status },
    })
  }
  if (pythonRun && !existing.has('test_result:' + pythonRun.runId)) {
    evidence.push({
      evidenceId: randomUUID(), kind: 'test_result', sourceSystem: 'python_runtime',
      sourceId: pythonRun.runId, locator: 'python-runtime://runs/' + pythonRun.runId,
      title: 'Python Runtime Test Report', createdAt,
      metadata: {
        taskId: task.taskId, pythonRunId: pythonRun.runId, state: pythonRun.state,
        archiveComplete: pythonRun.archiveComplete, effectivePass: pythonRun.effectivePass,
        ...(task.sourceRevision?.commit && task.sourceRevision.kind !== 'directory' ? { sourceCommit: task.sourceRevision.commit } : {}),
        ...(task.sourceRevision?.kind === 'directory' ? { sourceDirectoryDigest: task.sourceRevision.digest } : {}),
        ...(task.environmentRevision ? { environmentRevision: task.environmentRevision } : {}),
        errors: pythonRun.errors, ...(pythonRun.planId ? { planId: pythonRun.planId } : {}),
      },
    })
  }
  if (pythonRun?.outputDir && !existing.has('output:' + pythonRun.runId)) {
    evidence.push({
      evidenceId: randomUUID(), kind: 'output', sourceSystem: 'python_runtime',
      sourceId: pythonRun.runId, locator: 'python-runtime://runs/' + pythonRun.runId + '/artifacts',
      title: 'Python Runtime Artifacts', createdAt,
      metadata: { outputDir: pythonRun.outputDir, taskId: task.taskId },
    })
  }

  return {
    ...(targetStatus ? { targetStatus } : {}),
    taskId: task.taskId,
    pythonRunId: task.runId,
    ...(task.startedAt || (['running', 'cancelling', 'cleanup-failed', 'completed'].includes(task.status) ? task.createdAt : undefined)
      ? { startedAt: task.startedAt ?? task.createdAt } : {}),
    ...(task.finishedAt && ['completed', 'failed', 'timed_out', 'cancelled', 'interrupted', 'orphaned'].includes(task.status)
      ? { endedAt: task.finishedAt } : {}),
    ...(task.exitCode !== null ? { exitCode: task.exitCode } : {}),
    ...(errorSummary ? { errorSummary } : {}),
    archiveComplete,
    ...(effectivePass ? { effectivePass: true } : publishesEffectivePass ? { effectivePass: false } : {}),
    metrics: {
      projectId: task.projectId, environment: task.env, suite: task.suite, taskStatus: task.status,
      ...(task.timeoutMs ? { timeoutMs: task.timeoutMs } : {}),
      ...(task.timedOut ? { timedOut: true } : {}),
      ...(pythonRun ? { pythonState: pythonRun.state } : {}),
    },
    evidence,
  }
}
