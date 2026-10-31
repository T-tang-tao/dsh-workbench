import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { TestWorkbench } from '../../src/host/index.ts'
import type { TaskView } from '../../src/shared/api.ts'

const ctx = (registry: unknown): Context => ({ get: () => registry }) as unknown as Context

const task = (taskId: string, sessionId?: string): TaskView => ({
  taskId, runId: 'run-' + taskId, projectId: 'demo', env: 'test', suite: 'api', status: 'completed', createdAt: '2026-10-26T10:00:00', finishedAt: '',
  outputDir: 'out', workspaceRoot: 'C:/workspace', archiveComplete: true, effectivePass: true, message: '', exitCode: 0,
  command: { executable: 'python', argv: [], cwd: 'C:/workspace/demo', display: 'pytest' }, ...(sessionId ? { sessionId } : {}),
})

const ledger = (tasks: TaskView[], registry: unknown): TestWorkbench => Object.assign(Object.create(TestWorkbench.prototype), {
  initialization: Promise.resolve(), ctx: ctx(registry), manager: { list: () => tasks },
}) as TestWorkbench

const read = (target: TestWorkbench): Promise<TaskView[]> => (TestWorkbench.prototype.tasks as (this: TestWorkbench) => Promise<TaskView[]>).call(target)

describe('agent execution records and archived sessions', () => {
  it('hides the records of archived sessions and keeps page-launched runs', async () => {
    const target = ledger([task('a', 's1'), task('b'), task('c', 's2')], { archivedSessionIds: ['s2'] })
    expect((await read(target)).map(row => row.taskId)).toEqual(['a', 'b'])
  })

  it('keeps every record when the archive set cannot be read, rather than hiding evidence', async () => {
    const target = ledger([task('a', 's1'), task('c', 's2')], undefined)
    expect((await read(target)).map(row => row.taskId)).toEqual(['a', 'c'])
  })
})
