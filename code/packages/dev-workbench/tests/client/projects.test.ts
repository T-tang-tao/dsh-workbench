import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ProjectModal, Projects, suggestProjectId } from '../../src/client/Projects.js'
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

async function fixture(empty = false, overrides: Partial<WorkbenchRemote> = {}, defaultProjectId = '') {
  const row = { id: 'demo', name: '演示项目', path: 'C:/assets/projects/demo' }
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/assets', pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-1', projects: empty ? [] : [row], defaultProjectId }),
    project: () => ok({ project: row, environments: [], cases: [], defaultEnv: '', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    inspectProjectInit: () => ok({ configured: true, workspaceRoot: 'C:/assets', expectedRevision: 'workspace-1', projects: [], warnings: [], source: scan() }),
    ...overrides,
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  return store
}
const render = (store: WorkbenchStore) => {
  const state = store.getSnapshot()
  // 弹层由工作台根节点渲染（驾驶舱、项目配置这类没有项目上下文导航的页面也要能弹出），这里同步挂上。
  return renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(Projects, { store, state, services: agentServices, navigate }),
    state.projectDialog ? React.createElement(ProjectModal, { key: state.projectDialog.mode, store, state, services: agentServices, dialog: state.projectDialog, busy: false }) : null,
  ))
}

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
    for (const text of ['项目从哪里来？', '新建统一仓库项目', '接入已有项目', '远端代码 + 独立文档', '我不确定，让 Agent 判断', '项目目标描述', '项目名称（可选）', '项目标识（可选）', '不需要选择技术栈']) expect(html).toContain(text)
    expect(html).toContain('role="dialog"')
    expect(html).not.toContain('技术栈（必选）')
  })

  it('allows an empty brief into the native Agent session without inventing a project ID or path', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    const html = render(store)
    const continueButton = html.match(/<button type="button" class="twb-primary"[^>]*>继续到初始化会话<\/button>/)?.[0] || ''
    expect(continueButton).toContain('继续')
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
    for (const text of ['已有项目目录', '检查目录', '目录检查', '项目配置', '已发现', 'legacy', '有代码', '有项目文档目录', 'feature/init', '有未提交变更', '目录检查不会改动任何文件']) expect(html).toContain(text)
  })

  it('collects remote code and separate docs without providing a token field', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({ source: 'remote-code-separate-docs', brief: '远端代码，独立维护文档', remoteUrl: 'https://example.test/team/service.git' })
    const html = render(store)
    for (const text of ['远端仓库地址', '远端分支', '项目数据目录', '本地代码目录（可选）', 'Git 访问令牌不会保存在这里']) expect(html).toContain(text)
    expect(html).not.toContain('name="token"')
    expect(html).not.toContain('aria-label="Git token"')
  })

  it('lets an unsure user ask the Agent to choose the project mode', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({ source: 'unsure', brief: '我还不确定代码和文档应不应该放在一起' })
    const html = render(store)
    expect(html).toContain('我不确定，让 Agent 判断')
    expect(html).toContain('继续')
  })

  it('reopens the same native initialization session instead of creating another draft', async () => {
    const store = await fixture(true)
    const opener = vi.fn()
    store.setProjectInitOpener(opener)
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: 'C:/assets', source: 'unified', brief: '新建订单服务', path: '', remoteUrl: '', branch: '', assetsDir: 'C:/assets/order/workspace' })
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

  it('sets the default project from the switcher menu instead of asking for another page', async () => {
    // 默认项目是「打开工作台时选哪个项目」：入口必须在切换项目的地方，否则用户会以为没有这个配置。
    const updateWorkspaceConfig = vi.fn((request: { defaultProjectId?: string }) => ok({
      configured: true, workspaceRoot: 'C:/assets', pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-2',
      projects: [{ id: 'demo', name: '演示项目', path: 'C:/assets/projects/demo' }], defaultProjectId: request.defaultProjectId,
    }))
    const store = await fixture(false, { updateWorkspaceConfig } as unknown as Partial<WorkbenchRemote>)
    const html = render(store)
    expect(html).toContain('设为默认项目')
    expect(html).not.toContain('取消默认项目')
    expect(html).toContain('<option value="demo"')
    expect(html).not.toContain('（默认）')
    await store.setDefaultProject('demo')
    expect(updateWorkspaceConfig).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: 'C:/assets', expectedRevision: 'workspace-1', defaultProjectId: 'demo' }))
    // 只写默认项目，默认项目目录不跟着提交。
    expect(updateWorkspaceConfig.mock.calls[0]?.[0]).not.toHaveProperty('projectsRoot', expect.anything())
    expect(store.getSnapshot().workspace?.defaultProjectId).toBe('demo')
  })

  it('marks the default project in the select and offers to cancel it', async () => {
    const html = render(await fixture(false, {}, 'demo'))
    expect(html).toContain('演示项目（默认）')
    expect(html).toContain('取消默认项目')
    expect(html).not.toContain('设为默认项目')
  })

  it('suggests safe unique IDs for Latin and Chinese names and lets the UI use a manually supplied ID', () => {
    expect(suggestProjectId('My Project', ['my-project'])).toBe('my-project-2')
    expect(suggestProjectId('项目名称', ['project', 'project-2'])).toBe('project-3')
    expect(suggestProjectId('../../ unsafe <name>', [])).toBe('unsafe-name')
  })

  it('opens the same dialog preset to the existing-project source from the empty state', async () => {
    // O4：空态并列「接入已有项目」，点它进的是同一个建项弹窗，只是来源预设为 existing。
    const store = await fixture(true)
    const html = render(store)
    expect(html).toContain('接入已有项目')
    store.openProjectAttach()
    expect(store.getSnapshot().projectDialog?.source).toBe('existing')
    expect(store.getSnapshot().projectDialog?.mode).toBe('init')
  })
})

describe('desktop demo project source regression', () => {
  it('does not carry selected repository metadata or a stale target path into a pasted repository', async () => {
    const store = await fixture(true, { inspectGithubRepository: () => ok({
      nameWithOwner: 'example/old', description: '', updatedAt: '', isPrivate: false,
      url: 'https://github.com/example/old', defaultBranch: 'main',
    }) })
    store.openProjectInit()
    store.updateProjectDialog({ source: 'repository', remoteUrl: 'example/old', codeSource: 'github' })
    await store.inspectRepository('example/old')
    expect(store.getSnapshot().projectDialog?.repository?.nameWithOwner).toBe('example/old')
    store.updateProjectDialog({ codeSource: 'paste' })
    store.updateProjectDialog({ remoteUrl: 'https://github.com/example/new.git' })
    store.updateProjectDialog({ id: 'new-demo', name: 'New Demo', branch: 'master' })
    expect(store.getSnapshot().projectDialog?.repository).toBeFalsy()
    expect(store.getSnapshot().projectDialog?.path).toBe('')
    expect(store.getSnapshot().projectDialog).toMatchObject({ id: 'new-demo', branch: 'master', remoteUrl: 'https://github.com/example/new.git' })
    const html = render(store)
    expect(html).toContain('目标目录')
    expect(html).toContain('C:/assets/new-demo')
    expect(html).not.toContain('C:/assets/old')

  })

  it('clears only automatically suggested identity when changing to a different repository', async () => {
    const store = await fixture(true, { inspectGithubRepository: () => ok({
      nameWithOwner: 'example/old', description: '', updatedAt: '', isPrivate: false,
      url: 'https://github.com/example/old', defaultBranch: 'main',
    }) })
    store.openProjectInit()
    store.updateProjectDialog({source:'repository',remoteUrl:'example/old',codeSource:'github'})
    await store.inspectRepository('example/old')
    expect(store.getSnapshot().projectDialog).toMatchObject({name:'old',id:'old',branch:'main'})
    store.updateProjectDialog({codeSource:'paste'})
    store.updateProjectDialog({remoteUrl:'https://github.com/example/new.git'})
    expect(store.getSnapshot().projectDialog).toMatchObject({name:'',id:'',branch:'',path:'',remoteUrl:'https://github.com/example/new.git'})
    expect(render(store)).not.toContain('C:/assets/old')

    store.closeProjectDialog();store.openProjectInit()
    store.updateProjectDialog({source:'repository',remoteUrl:'example/old',codeSource:'github',name:'Explicit project',id:'my-custom'})
    await store.inspectRepository('example/old')
    expect(store.getSnapshot().projectDialog).toMatchObject({name:'Explicit project',id:'my-custom'})
    store.updateProjectDialog({remoteUrl:'https://github.com/example/new.git',codeSource:'paste'})
    expect(store.getSnapshot().projectDialog).toMatchObject({name:'Explicit project',id:'my-custom'})
  })

  it('does not let a late GitHub inspection overwrite another source selection', async () => {
    let resolve!: (result: Awaited<ReturnType<WorkbenchRemote['inspectGithubRepository']>>) => void
    const store = await fixture(true, { inspectGithubRepository: () => new Promise(r => { resolve = r }) })
    store.openProjectInit()
    store.updateProjectDialog({ source: 'repository', remoteUrl: 'example/old', codeSource: 'github' })
    const pending = store.inspectRepository('example/old')
    store.updateProjectDialog({ codeSource: 'paste', name: 'Manual Name', id: 'manual-demo', branch: 'custom' })
    resolve({ ok: true, value: { nameWithOwner: 'example/old', description: '', updatedAt: '', isPrivate: false, defaultBranch: 'main' } })
    await pending
    expect(store.getSnapshot().projectDialog).toMatchObject({ name: 'Manual Name', id: 'manual-demo', branch: 'custom', codeSource: 'paste' })
    expect(store.getSnapshot().projectDialog?.repository).toBeFalsy()
  })

  it('blocks an existing directory whose scanned project ID is already registered', async () => {
    const store = await fixture(false, { inspectProjectInit: () => ok({
      configured: true, workspaceRoot: 'C:/assets', expectedRevision: 'workspace-1', projects: [], warnings: [],
      source: scan({ projectId: 'demo' }),
    }) })
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', path: 'C:/assets/legacy' })
    await store.scanProjectSource()
    const html = render(store)
    expect(html).toContain('已登记到工作台')
    expect(html.match(/<button type="button" class="twb-primary"[^>]*>继续到初始化会话<\/button>/)?.[0]).toContain('disabled')
  })
})


describe('repository initialization mode-specific preconditions', () => {
  const button = (html: string) => html.match(/<button type="button" class="twb-primary"[^>]*>[^<]+<\/button>/)?.[0] || ''
  it('remote-only registers a remote without displaying clone actions or account checks', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({source:'repository',codeSource:'remote-only',remoteUrl:'https://github.com/example/repo.git',id:'example'})
    const html = render(store)
    expect(html).toContain('\u4ec5\u767b\u8bb0 https://github.com/example/repo.git')
    expect(html).not.toContain('clone https://github.com/example/repo.git')
    expect(html).not.toContain('\u68c0\u67e5 GitHub \u767b\u5f55\u5e76\u5217\u51fa\u4ed3\u5e93')
    expect(button(html)).not.toContain('disabled')
  })
  it('local mode requires a scanned local code directory instead of a remote address', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({source:'repository',codeSource:'local'})
    let html=render(store)
    expect(html).toContain('aria-label="\u672c\u5730\u4ee3\u7801\u76ee\u5f55"')
    expect(html).not.toContain('aria-label="\u4ed3\u5e93\u5730\u5740"')
    expect(button(html)).toContain('disabled')
    store.updateProjectDialog({path:'C:/assets/legacy/code'})
    expect(button(render(store))).toContain('disabled')
    await store.scanProjectSource()
    html=render(store)
    expect(html).toContain('<code>C:/assets/legacy</code>')
    expect(button(html)).not.toContain('disabled')
  })
  it('uses the configured project directory for repository preview and asset prerequisites', async () => {
    const store=await fixture(true,{workspace:()=>ok({configured:true,workspaceRoot:'C:/assets',projectsRoot:'projects',pythonExecutable:'python',runtimeRoot:'',message:'',revision:'workspace-1',projects:[]})})
    store.openProjectInit()
    store.updateProjectDialog({source:'repository',codeSource:'remote-only',remoteUrl:'https://github.com/example/repo.git',id:'example',assetSource:'local',assetsDir:'C:/assets/projects/example/workspace'})
    const html=render(store)
    expect(html).toContain('<code>C:/assets/projects/example</code>')
    expect(button(html)).not.toContain('disabled')
  })
  it('requires explicit asset source inputs without accepting hidden values', async () => {
    const store = await fixture(true)
    store.openProjectInit()
    store.updateProjectDialog({source:'repository',codeSource:'paste',remoteUrl:'https://github.com/example/repo.git',id:'example',assetSource:'clone'})
    expect(button(render(store))).toContain('disabled')
    store.updateProjectDialog({assetRemoteUrl:'https://github.com/example/docs.git'})
    expect(button(render(store))).not.toContain('disabled')
    store.updateProjectDialog({assetSource:'preserve'})
    expect(render(store)).toContain('aria-label="\u672c\u5730\u8d44\u4ea7\u76ee\u5f55"')
    expect(button(render(store))).toContain('disabled')
    store.updateProjectDialog({assetsDir:'C:/assets/other/workspace'})
    expect(button(render(store))).toContain('disabled')
    store.updateProjectDialog({assetsDir:'C:/assets/example/workspace'})
    expect(button(render(store))).not.toContain('disabled')
    store.updateProjectDialog({assetsDir:'workspace'})
    expect(button(render(store))).not.toContain('disabled')
  })
})
