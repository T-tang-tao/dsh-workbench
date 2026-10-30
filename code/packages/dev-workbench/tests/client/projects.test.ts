import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Projects, suggestProjectId } from '../../src/client/Projects.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { ProjectInitSourceScan } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const agentServices = {
  uiWorkspace: { pickDirectory: vi.fn().mockResolvedValue('') },
  workspaces: {},
  sessions: {},
} as unknown as AgentServices
const navigate = vi.fn()

const scan = (overrides: Partial<ProjectInitSourceScan> = {}): ProjectInitSourceScan => ({
  path: 'C:/assets/legacy',
  exists: true,
  isDirectory: true,
  manifestPath: 'C:/assets/legacy/TEST_PROJECT.yaml',
  projectId: 'legacy',
  projectRoot: 'C:/assets/legacy',
  assetsDir: 'C:/assets/legacy/workspace',
  codeDir: 'C:/assets/legacy/code',
  workspaceDir: 'C:/assets/legacy/workspace',
  hasCode: true,
  hasWorkspace: true,
  git: { isRepository: true, dirty: true, branch: 'feature/init' },
  ...overrides,
})

async function fixture(empty = false, overrides: Partial<WorkbenchRemote> = {}) {
  const row = { id: 'demo', name: '演示项目', path: 'C:/assets/projects/demo' }
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/assets', pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-1', projects: empty ? [] : [row] }),
    project: () => ok({ project: row, environments: [], cases: [], defaultEnv: '', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    inspectProjectInit: () => ok({ configured: true, workspaceRoot: 'C:/assets', expectedRevision: 'workspace-1', projects: [], warnings: [], source: scan() }),
    ...overrides,
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  return store
}
const render = (store: WorkbenchStore) => renderToStaticMarkup(React.createElement(Projects, { store, state: store.getSnapshot(), services: agentServices, navigate }))

describe('project lifecycle controls', () => {
  it('offers both menu and first-project entry points when the workspace has no projects', async () => {
    const html = render(await fixture(true))
    expect(html).toContain('新建 / 接入项目')
    expect(html).toContain('初始化第一个项目')
    expect(html).not.toContain('移除项目')
    expect(html).not.toContain('disabled=""')
  })

  it('keeps the project select for switching only and moves lifecycle commands into a menu', async () => {
    const html = render(await fixture())
    const select = html.match(/<select[^>]*aria-label="当前项目"[\s\S]*?<\/select>/)?.[0] || ''
    expect(select).toContain('<option value="demo"')
    for (const command of ['新建 / 接入项目', '继续初始化草稿', '移除当前项目', '#create', '#register', '#remove']) expect(select).not.toContain(command)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-label="项目管理操作"')
    expect(html).toContain('hidden=""')
    expect(html).toContain('新建 / 接入项目')
    expect(html).toContain('移除当前项目')
  })

  it('starts with source selection and a free-form brief instead of asking for a technology stack', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    const html = render(store)
    for (const text of ['项目从哪里来？', '新建统一仓库项目', '接入已有项目', '远端代码 + 独立文档', '我不确定，让 Agent 判断', '项目目标描述', '项目名称（可选）', '项目 ID（可选）', '不需要选择技术栈']) expect(html).toContain(text)
    expect(html).toContain('role="dialog"')
    expect(html).not.toContain('技术栈（必选）')
  })

  it('allows an empty brief into the native Agent session without inventing a project ID or path', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    const html = render(store)
    const continueButton = html.match(/<button type="button" class="twb-primary"[^>]*>继续到 Agent<\/button>/)?.[0] || ''
    expect(continueButton).toContain('继续到 Agent')
    expect(continueButton).not.toContain('disabled')
    expect(html).not.toContain('&lt;项目ID&gt;')
    expect(html).not.toContain('<项目ID>')
  })
  it('scans an existing directory read-only and shows the detected sources and Git state', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', brief: '接入已有订单服务', path: 'C:/assets/legacy' })
    await store.scanProjectSource()
    const html = render(store)
    for (const text of ['已有项目目录', '只读扫描', '扫描摘要', 'TEST_PROJECT.yaml', 'legacy', '有代码', '有文档工作区', 'feature/init', '有未提交变更', '扫描只读，不会创建、移动或覆盖任何文件']) expect(html).toContain(text)
  })

  it('collects remote code and separate docs without providing a token field', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({ source: 'remote-code-separate-docs', brief: '远端代码，独立维护文档', remoteUrl: 'https://example.test/team/service.git' })
    const html = render(store)
    for (const text of ['远端仓库 URL', '远端分支', '文档目录', '本地已有代码路径（可选）', 'Git token 不在这里填写']) expect(html).toContain(text)
    expect(html).not.toContain('name="token"')
    expect(html).not.toContain('aria-label="Git token"')
  })

  it('lets an unsure user ask the Agent to choose the project mode', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({ source: 'unsure', brief: '我还不确定代码和文档应不应该放在一起' })
    const html = render(store)
    expect(html).toContain('Agent 会先问业务目标与已有资产')
    expect(html).toContain('继续到 Agent')
  })

  it('reopens the same native initialization session instead of creating another draft', async () => {
    const store = await fixture(true)
    const opener = vi.fn()
    store.setProjectInitOpener(opener)
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/assets/order/workspace' })
    store.openProjectInitSession()
    expect(opener).toHaveBeenNthCalledWith(1, 'session-1')
    expect(opener).toHaveBeenNthCalledWith(2, 'session-1')
    expect(store.getSnapshot().projectInit).toMatchObject({ initId: 'init-1', sessionId: 'session-1' })
    expect(store.getSnapshot().projectDialog).toBeUndefined()
  })

  it('states the exact removal scope and offers an opt-in directory deletion that is off by default', async () => {
    const store = await fixture(); store.openProjectDialog('remove')
    const html = render(store)
    for (const text of ['当前项目', '移除当前项目', '移除项目', '文件', '脚本', '报告', '配置', 'C:/assets/projects/demo']) expect(html).toContain(text)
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
