import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Projects, suggestProjectId } from '../../src/client/Projects.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
async function fixture(empty = false) {
  const row = { id: 'demo', name: '演示项目', path: 'C:/assets/projects/demo' }
  const store = new WorkbenchStore({ workspace: () => ok({ configured: true, workspaceRoot: 'C:/assets', pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-1', projects: empty ? [] : [row] }), project: () => ok({ project: row, environments: [], cases: [], defaultEnv: '', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }) } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  return store
}
const render = (store: WorkbenchStore) => renderToStaticMarkup(React.createElement(Projects, { store, state: store.getSnapshot() }))
describe('project lifecycle controls', () => {
  it('keeps create and existing-project entry points available when the workspace has no projects', async () => {
    const html = render(await fixture(true))
    expect(html).toContain('新建项目'); expect(html).toContain('接入已有项目'); expect(html).not.toContain('移除项目')
    expect(html).not.toContain('disabled')
  })
  it('keeps the project select for switching only and moves lifecycle commands into a menu', async () => {
    const store = await fixture()
    const html = render(store)
    const select = html.match(/<select[^>]*aria-label="当前项目"[\s\S]*?<\/select>/)?.[0] || ''
    // 下拉只用于切换项目：命令项（#create/#register/#remove）不能再混进 select。
    expect(select).toContain('<option value="demo"')
    for (const command of ['新建项目', '接入已有项目', '移除当前项目', '#create', '#register', '#remove']) expect(select).not.toContain(command)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-label="项目管理操作"')
    // 菜单默认收起，但菜单项仍在 DOM 内（hidden 收敛），供键盘与读屏定位。
    expect(html).toContain('hidden=""')
    for (const action of ['新建项目', '接入已有项目', '移除当前项目']) expect(html).toContain(action)
  })
  it('shows the create name, stable ID and optional path with the actual default directory', async () => {
    const store = await fixture(true); store.openProjectDialog('create'); store.updateProjectDialog({ id: 'new-project', name: '中文项目' })
    const html = render(store)
    for (const text of ['项目名称', '项目 ID', '项目目录', 'C:/assets/new-project', '不会复制演示用例', 'code/', 'workspace/']) expect(html).toContain(text)
    expect(html).toContain('role="dialog"')
  })
  it('shows previewed schedule and warnings before offering registration', async () => {
    const store = await fixture(true); store.openProjectDialog('register')
    let html = render(store); expect(html).toContain('预览项目'); expect(html).not.toContain('确认接入')
    const state = store.getSnapshot()
    html = renderToStaticMarkup(React.createElement(Projects, { store, state: { ...state, projectDialog: { ...state.projectDialog!, preview: { project: { id: 'old', name: '已有项目', path: 'C:/old' }, revision: 'r1', source: { url: 'https://example.test/repo.git', branch: 'main', credentialId: '', scheduleEnabled: true, scheduleTime: '10:30' }, warnings: ['扫描配置将保留'] } } } }))
    for (const text of ['已有项目', 'old', 'C:/old', '每日 10:30', '扫描配置将保留', '确认接入']) expect(html).toContain(text)
  })
  it('states the exact removal scope and offers an opt-in directory deletion that is off by default', async () => {
    const store = await fixture(); store.openProjectDialog('remove')
    const html = render(store)
    for (const text of ['当前项目', '移除当前项目', '移除项目', '文件', '脚本', '报告', '配置', 'C:/assets/projects/demo']) expect(html).toContain(text)
    // 默认必须只取消登记：勾选框存在但未选中，且不出现不可恢复警告。
    expect(html).toContain('同时删除本地项目目录')
    expect(html).toContain('type="checkbox"')
    expect(html).not.toContain('checked=""')
    expect(html).not.toContain('不可恢复')
  })
  it('warns that directory deletion is irreversible once the option is ticked', async () => {
    const store = await fixture(); store.openProjectDialog('remove'); store.updateProjectDialog({ deleteFiles: true })
    const html = render(store)
    expect(html).toContain('不可恢复')
    expect(html).toContain('永久删除')
    expect(html).toContain('确认移除并删除文件')
  })
  it('suggests safe unique IDs for Latin and Chinese names and lets the UI use a manually supplied ID', () => {
    expect(suggestProjectId('My Project', ['my-project'])).toBe('my-project-2')
    expect(suggestProjectId('项目名称', ['project', 'project-2'])).toBe('project-3')
    expect(suggestProjectId('../../ unsafe <name>', [])).toBe('unsafe-name')
  })
})
