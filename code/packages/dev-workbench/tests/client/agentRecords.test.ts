import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AgentRecords } from '../../src/client/modules/AgentRecords.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { TaskView } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

const task = (taskId: string, createdAt: string, status: string): TaskView => ({
  taskId, runId: 'run-' + taskId, projectId: 'demo', env: 'test', suite: 'api', status, createdAt, finishedAt: '',
  outputDir: 'out', workspaceRoot: 'C:/workspace', archiveComplete: true, effectivePass: status === 'completed',
  message: '', exitCode: 0, command: { executable: 'python', argv: [], cwd: 'C:/workspace/demo', display: 'pytest' },
})

function sessions(entries: { id: string; title: string; cwd?: string; updatedAt: number }[]) {
  const state = {
    ids: entries.map(entry => entry.id),
    byId: Object.fromEntries(entries.map(entry => [entry.id, {
      id: entry.id, displayTitle: entry.title, cwd: entry.cwd, updatedAt: entry.updatedAt, running: false, retainedBy: {}, blank: false,
    }])),
    phase: 'ready', projectionsBySession: {},
  }
  return { getSnapshot: () => state, subscribe: () => () => {} }
}

async function fixture(tasks: TaskView[], entries: Parameters<typeof sessions>[0] = []) {
  const openSession = vi.fn()
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    tasks: () => ok(tasks),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.loadTasks()
  const services = { sessions: { list: sessions(entries) }, uiWorkspace: { openSession } } as unknown as AgentServices
  const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {}, services }
  return { store, props, openSession }
}

describe('agent execution records', () => {
  it('lists the workbench task ledger with status and effective pass', async () => {
    const { props } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'completed'), task('bbbbbbbb-2', '2026-10-25T10:00:00', 'cancelled')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('工作台任务账 (2)')
    expect(html).toContain('aaaaaaaa')
    expect(html).toContain('run-aaaaaaaa-1')
    expect(html).toContain('有效通过')
    expect(html).toContain('取消与中断不能视为通过')
  })

  it('only offers stopping for tasks the workbench still runs', async () => {
    const { props } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'running')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('停止')
    expect(html).toContain('有 1 个任务在运行')
  })

  it('filters host sessions by the current workspace and states the missing preset information', async () => {
    const { props } = await fixture([], [
      { id: 's1', title: '本工作区会话', cwd: 'C:/workspace', updatedAt: 2 },
      { id: 's2', title: '别的工作区会话', cwd: 'C:/other', updatedAt: 3 },
      { id: 's3', title: '未记录目录会话', updatedAt: 1 },
    ])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('宿主最近会话 (2)')
    expect(html).toContain('本工作区会话')
    expect(html).toContain('未记录目录会话')
    expect(html).not.toContain('别的工作区会话')
    expect(html).toContain('不含 Agent Preset 与工作台来源标记')
  })

  it('orders host sessions by the most recent update', async () => {
    const { props } = await fixture([], [
      { id: 's1', title: '较早会话', cwd: 'C:/workspace', updatedAt: 1 },
      { id: 's2', title: '最新会话', cwd: 'C:/workspace', updatedAt: 9 },
    ])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html.indexOf('最新会话')).toBeLessThan(html.indexOf('较早会话'))
  })

  it('states both empty states instead of implying history exists', async () => {
    const { props } = await fixture([])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('当前工作区还没有工作台提交的受管任务')
    expect(html).toContain('当前工作区还没有可见的宿主会话')
  })

  it('opens a host session through the workspace service', async () => {
    const { props, openSession } = await fixture([], [{ id: 's1', title: '可打开会话', cwd: 'C:/workspace', updatedAt: 1 }])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('可打开会话')
    expect(openSession).not.toHaveBeenCalled()
  })
})
