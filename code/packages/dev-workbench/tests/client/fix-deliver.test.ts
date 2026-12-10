import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { AgentRecords } from '../../src/client/modules/AgentRecords.js'
import { Changes } from '../../src/client/modules/Changes.js'
import { ProjectConfig } from '../../src/client/modules/ProjectConfig.js'
import type { WorkbenchConfig } from '../../src/client/modules/ConnectionSettings.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { ImpactView, TaskView } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const FAILURE = '拉取远端仓库失败（git fetch 退出码 128）：请检查仓库地址、凭据与跟踪分支'

const workspace = {
  configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '',
  projectsRoot: 'C:/workspace/projects', defaultProjectId: 'demo', revision: 'w1',
  projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }, { id: 'other', path: 'C:/workspace/other', name: '另一个' }],
}
const project = {
  project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [], cases: [],
  defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json',
}
const impact = (patch: Partial<ImpactView> = {}): ImpactView => ({
  projectId: 'demo',
  source: { url: 'https://git.example.test/team/current.git', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' },
  mappings: [], analyses: [], plans: [], cursor: '', lastAttemptAt: '', lastSuccessAt: '',
  lastError: FAILURE, revision: 'r1', errors: [FAILURE], warnings: [], ...patch,
})

async function fixture(view: ImpactView | undefined, tasks: TaskView[]): Promise<ModuleProps> {
  const store = new WorkbenchStore({
    workspace: () => ok(workspace), project: () => ok(project), tasks: () => ok(tasks),
    impact: () => ok(view),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.selectProject('demo')
  await store.loadTasks()
  await store.loadImpact()
  return { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }
}

const form = {
  subscribe: () => () => {},
  getSnapshot: () => ({ status: 'ready' as const, writable: false, revision: 'c1', value: { workspaceRoot: 'C:/workspace', pythonExecutable: 'python' } }),
} as unknown as ConfigForm<WorkbenchConfig>

describe('deliver page fixes', () => {
  it('names the mapping editor and stops repeating the fetch failure twice', async () => {
    const props = await fixture(impact(), [])
    const html = renderToStaticMarkup(React.createElement(Changes, props))
    expect(html).toContain('aria-label="映射规则 JSON"')
    expect((html.match(/拉取远端仓库失败/g) || []).length).toBe(1)
    expect(html).not.toContain('数据检查问题')
    expect(html).toContain('上次更新检查未完成')
  })

  it('keeps the data check block for real asset errors', async () => {
    const props = await fixture(impact({ errors: ['requirements.yaml 引用了不存在的编号：DEMO-404'] }), [])
    const html = renderToStaticMarkup(React.createElement(Changes, props))
    expect(html).toContain('数据检查问题')
    expect(html).toContain('DEMO-404')
  })

  it('routes an empty task ledger according to project availability', async () => {
    const props = await fixture(undefined, [])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('工作区尚无 Agent 任务记录')
    expect(html).toContain('打开工作入口')
    expect(html).not.toContain('新建 / 接入项目')
    const state = { ...props.state, workspace: props.state.workspace && { ...props.state.workspace, projects: [] } }
    const withoutProjects = renderToStaticMarkup(React.createElement(AgentRecords, { ...props, state }))
    expect(withoutProjects).toContain('工作区尚未登记项目')
    expect(withoutProjects).toContain('新建 / 接入项目')
  })

  it('labels the current project row the way it reads on screen', async () => {
    const props = await fixture(undefined, [])
    const html = renderToStaticMarkup(React.createElement(ProjectConfig, { ...props, form }))
    expect(html).toContain('aria-label="当前项目 示例"')
    expect(html).toContain('aria-label="切换到 另一个"')
    expect(html).not.toContain('aria-label="切换到 示例"')
  })
})
