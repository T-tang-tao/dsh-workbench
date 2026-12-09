import { expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestWorkbench } from '../../src/host/index.ts'
import { toolDescriptor } from '../../src/host/tools.ts'
import { QueryCache } from '../../src/host/query-cache.ts'

it('maps assets, paged history and refresh to explicit engineer intentions', () => {
  expect(toolDescriptor('assets')).toMatchObject({ name: 'dsh_dev_get_assets' })
  expect(toolDescriptor('historyPage').description).toMatch(/分页/)
  expect(toolDescriptor('refresh').description).toMatch(/刷新/)
  expect(() => toolDescriptor('unknown')).toThrow(/unknown/)
  expect(() => toolDescriptor('constructor')).toThrow(/constructor/)
  expect(toolDescriptor('overview')).toMatchObject({ name: 'dsh_dev_get_overview' })
  expect(toolDescriptor('analyzeChanges').description).toMatch(/只读/)
  expect(() => toolDescriptor('setRepositoryCredential')).toThrow(/not exposed/)
})

it('exposes read-only document and task ledger tools with explicit limits', () => {
  expect(toolDescriptor('documents')).toMatchObject({ name: 'dsh_dev_list_documents' })
  expect(toolDescriptor('documents').description).toMatch(/只读/)
  expect(toolDescriptor('documents').description).toMatch(/500/)
  expect(toolDescriptor('document')).toMatchObject({ name: 'dsh_dev_read_document' })
  expect(toolDescriptor('saveReleasePlan')).toMatchObject({ name: 'dsh_dev_save_release_plan' })
  expect(toolDescriptor('saveReleasePlan').description).toMatch(/RELEASE_LEDGER_CONFLICT/)
  expect(toolDescriptor('setReleaseStatus').name).toBe('dsh_dev_set_release_status')
  expect(toolDescriptor('setReleaseStatus').description).toMatch(/人工/)
  expect(toolDescriptor('document').description).toMatch(/512 KiB/)
  expect(toolDescriptor('tasks')).toMatchObject({ name: 'dsh_dev_list_tasks' })
  expect(toolDescriptor('tasks').description).toMatch(/倒序/)
  expect(toolDescriptor('tasks').description).toMatch(/不能视为通过/)
})

it('keeps asset revisions stable while the fingerprint is unchanged and only re-reads on change', async () => {
  let fingerprint = 'fingerprint-1'
  const query = vi.fn(async () => ({ projectId: 'demo', errors: [], warnings: [], requirements: [] }))
  const target = Object.assign(Object.create(TestWorkbench.prototype) as TestWorkbench, {
    closing: false, cache: new QueryCache(), snapshot: () => ({ workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'C:/runtime' }), query,
    fingerprint: async () => fingerprint,
  })
  const signal = new AbortController().signal
  const first = await target.assets('demo', signal)
  const second = await target.assets('demo', signal)
  expect(first.revision).toBe('fingerprint-1')
  expect(second.revision).toBe('fingerprint-1')
  expect(query).toHaveBeenCalledOnce()
  fingerprint = 'fingerprint-2'
  const third = await target.assets('demo', signal)
  expect(third.revision).toBe('fingerprint-2')
  expect(query).toHaveBeenCalledTimes(2)
})

it('passes paging arguments and rejects invalid offsets before invoking Python', async () => {
  const query = vi.fn(async () => ({ items: [], total: 0, offset: 20, limit: 10 }))
  const target = { query }
  const method = TestWorkbench.prototype.historyPage as unknown as (this: typeof target, request: { projectId: string; offset: number; limit: number }, signal: AbortSignal) => Promise<unknown>
  await method.call(target, { projectId: 'demo', offset: 20, limit: 10 }, new AbortController().signal)
  expect(query).toHaveBeenCalledWith('history-page', ['--project', 'demo', '--offset', '20', '--limit', '10'], expect.any(AbortSignal))
  await expect(method.call(target, { projectId: 'demo', offset: -1, limit: 10 }, new AbortController().signal)).rejects.toThrow(/offset/)
  expect(query).toHaveBeenCalledOnce()
})

it('keeps collection timestamps stable on cache hits and refreshes after asset or task changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dev-workbench-service-'))
  try {
    const project = join(root, 'project')
    await mkdir(project)
    await writeFile(join(root, 'DEV_WORKSPACE.yaml'), 'schema_version: 2\nprojects:\n  demo: project\n')
    await writeFile(join(project, 'TEST_PROJECT.yaml'), 'schema_version: 2\nproject:\n  id: demo\n')
    const config = { workspaceRoot: root, pythonExecutable: 'python', runtimeRoot: join(root, 'runtime') }
    const query = vi.fn(async (action:string) => action==='workspace'?{projects:[{id:'demo'}]}:{ items: [{ nodeid: 'test_demo.py::test_first' }], errors: [] })
    const collections=()=>query.mock.calls.filter(([action])=>action==='collect').length
    const target = Object.assign(Object.create(TestWorkbench.prototype) as TestWorkbench, {
      closing: false, cache: new QueryCache(), observedTerminalTasks: new Set(), snapshot: () => config, query,
      schedulePlans: new Map(), scheduleRetries: new Map(), scheduleSoon: () => {},
    })
    const request = { projectId: 'demo', env: 'mock', suite: 'all', level: 'all' }
    const first = await target.collect(request, new AbortController().signal)
    const cached = await target.collect(request, new AbortController().signal)
    expect(first.cacheHit).toBe(false)
    expect(cached.cacheHit).toBe(true)
    expect(cached.collectedAt).toBe(first.collectedAt)
    expect(collections()).toBe(1)
    await target.collect({ ...request, refresh: true }, new AbortController().signal)
    expect(collections()).toBe(2)
    await target.refresh('demo')
    await target.collect(request, new AbortController().signal)
    expect(collections()).toBe(3)
    await writeFile(join(project, 'conftest.py'), 'VALUE = 1\n')
    expect((await target.collect(request, new AbortController().signal)).cacheHit).toBe(false)
    expect(collections()).toBe(4)
    const observe = target as unknown as { observeTerminal: (task: { taskId: string; status: string; projectId: string; workspaceRoot: string }) => void }
    observe.observeTerminal({ taskId: 'task-1', status: 'completed', projectId: 'demo', workspaceRoot: root })
    await target.collect(request, new AbortController().signal)
    expect(collections()).toBe(5)
    observe.observeTerminal({ taskId: 'task-1', status: 'completed', projectId: 'demo', workspaceRoot: root })
    expect((await target.collect(request, new AbortController().signal)).cacheHit).toBe(true)
  } finally { await rm(root, { recursive: true, force: true }) }
})
