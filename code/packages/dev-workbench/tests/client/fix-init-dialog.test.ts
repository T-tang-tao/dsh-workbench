import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Cockpit, ProjectOverview } from '../../src/client/modules/Cockpit.js'
import { ProjectLifecycle } from '../../src/client/modules/ProjectLifecycle.js'
import { ProjectModal, Projects, joinWorkspacePath, mismatchedDirectoryName } from '../../src/client/Projects.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { ProjectInitSourceScan } from '../../src/shared/api.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const agentServices = {
  uiWorkspace: { pickDirectory: vi.fn().mockResolvedValue('') },
  workspaces: {},
  sessions: {},
} as unknown as AgentServices

const scan = (path: string, projectId = 'demo'): ProjectInitSourceScan => ({
  path,
  exists: true,
  isDirectory: true,
  manifestPath: `${path}/TEST_PROJECT.yaml`,
  projectId,
  projectRoot: path,
  assetsDir: `${path}/workspace`,
  codeDir: `${path}/code`,
  workspaceDir: `${path}/workspace`,
  hasCode: true,
  hasWorkspace: true,
  git: { isRepository: true, dirty: false, branch: 'main' },
})

/** 建项弹窗的最小可用替身：工作区一个项目，目录检查固定返回构造好的扫描结果。 */
async function modalFixture(root = 'C:/assets') {
  const row = { id: 'demo', name: '演示项目', path: 'C:/assets/projects/demo' }
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: root, pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-1', projects: [row], defaultProjectId: '' }),
    project: () => ok({ project: row, environments: [], cases: [], defaultEnv: '', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    inspectProjectInit: () => ok({ configured: true, workspaceRoot: root, expectedRevision: 'workspace-1', projects: [], warnings: [], source: scan('C:/assets/legacy-service', 'legacy-service') }),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  return store
}

/** 弹层由工作台根节点渲染；这里只取建项弹窗本身。 */
const renderModal = (store: WorkbenchStore) => {
  const state = store.getSnapshot()
  return renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(Projects, { store, state, services: agentServices, navigate: () => {} }),
    state.projectDialog ? React.createElement(ProjectModal, { key: state.projectDialog.mode, store, state, services: agentServices, dialog: state.projectDialog, busy: false }) : null,
  ))
}

/** 取某个按钮的完整 HTML，用于断言禁用态与可访问名。 */
const button = (html: string, label: string): string => (html.match(/<button[^>]*>[\s\S]*?<\/button>/g) || []).find(block => block.includes(label)) || ''

describe('project init dialog validation and directory access', () => {
  it('makes the initialization handoff explicit before leaving the workbench', async () => {
    const store = await modalFixture()
    store.openProjectInit()
    expect(button(renderModal(store), '继续到初始化会话')).toContain('继续到初始化会话')
  })

  it('keeps the directory picker usable before a path is typed', async () => {
    const store = await modalFixture()
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing' })
    const html = renderModal(store)
    // FB-20261031-016：目录输入为空时，「选择目录」必须还能点，否则只能手打路径才能用选择器。
    const pick = button(html, '选择目录')
    expect(pick).toContain('选择目录')
    expect(pick).not.toContain('disabled')
    expect(pick).toContain('打开系统目录选择器')
    // 没有目录时「检查目录」仍然无意义，但必须说明原因，而不是一个沉默的灰按钮。
    const check = button(html, '检查目录')
    expect(check).toContain('disabled=""')
    expect(check).toContain('先选择或填写目录，再检查')
  })

  it('blocks the project id that does not match the directory name', async () => {
    const store = await modalFixture()
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', id: 'order-service', path: 'C:/assets/legacy-service' })
    const html = renderModal(store)
    // FB-20261031-037：标识与目录不同名时，初始化会话只能回头追问目录归属，进会话前就要拦下。
    expect(html).toContain('项目标识「order-service」与项目目录名「legacy-service」不一致')
    expect(html).toContain('改用目录名 legacy-service')
    expect(button(html, '继续')).toContain('disabled')
    // 改名仍需成功完成只读检查；检查结果绑定当前目录。
    store.updateProjectDialog({ id: 'legacy-service' })
    expect(button(renderModal(store), '继续')).toContain('disabled')
    await store.scanProjectSource()
    const fixed = renderModal(store)
    expect(fixed).not.toContain('不一致')
    expect(button(fixed, '继续')).not.toContain('disabled')
  })

  it('reports a mismatching directory leaf only when both sides are known', () => {
    expect(mismatchedDirectoryName('order-service', 'C:/assets/legacy-service/')).toBe('legacy-service')
    expect(mismatchedDirectoryName('demo', 'C:\\assets\\demo')).toBe('')
    expect(mismatchedDirectoryName('', 'C:/assets/demo')).toBe('')
    expect(mismatchedDirectoryName('demo', '')).toBe('')
  })

  it('compares against the discovered project id instead of the directory name', async () => {
    // O7：自托管布局里目录名是资产目录名（workspace），已发现配置的标识是 dsh-workbench。
    const store = await modalFixture('C:/repo/workspace')
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', id: 'legacy-service', path: 'C:/repo/workspace' })
    await store.scanProjectSource()
    const html = renderModal(store)
    expect(html).not.toContain('与项目目录名「workspace」不一致')
    expect(button(html, '继续')).not.toContain('disabled')
  })

  it('offers the discovered id when the typed id contradicts the config', async () => {
    const store = await modalFixture('C:/repo/workspace')
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', id: 'repo', path: 'C:/repo/workspace' })
    await store.scanProjectSource()
    const html = renderModal(store)
    expect(html).toContain('目录里已有项目配置，项目标识是「legacy-service」')
    expect(html).toContain('改用配置标识 legacy-service')
    expect(button(html, '继续')).toContain('disabled')
    store.updateProjectDialog({ id: 'legacy-service' })
    expect(button(renderModal(store), '继续')).not.toContain('disabled')
  })

  it('renders the parsed project root and only-true facts from the manifest', async () => {
    const store = await modalFixture('C:/repo/workspace')
    store.openProjectInit()
    store.updateProjectDialog({ source: 'existing', id: 'legacy-service', path: 'C:/repo/workspace' })
    await store.scanProjectSource()
    const html = renderModal(store)
    // O6：清单里的 project.root/source.repo/assets 解析出的才是事实，不再按 <目录>/code 猜。
    expect(html).toContain('项目根')
    expect(html).toContain('C:/assets/legacy-service')
    expect(html).toContain('有代码（C:/assets/legacy-service/code）')
    expect(html).toContain('有项目文档目录')
  })

  it('explains an illegal project id inline instead of leaving the native bubble', async () => {
    const store = await modalFixture()
    store.openProjectInit()
    store.updateProjectDialog({ id: '订单 服务!' })
    const html = renderModal(store)
    // FB-20261031-040：非法标识不能只靠英文原生气泡，也不能让「继续」照旧可点。
    expect(html).toContain('项目标识只能用字母或数字开头')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="twb-project-identity-error"')
    expect(button(html, '继续')).toContain('disabled')
  })

  it('keeps the suggested directory on the workspace root separator', async () => {
    // FB-20261031-037 的衍生问题：Windows 工作区根拼出反斜杠混正斜杠的建议路径。
    expect(joinWorkspacePath('C:\\assets', 'demo')).toBe('C:\\assets\\demo')
    expect(joinWorkspacePath('project/', 'demo')).toBe('project/demo')
    const store = await modalFixture('C:\\assets')
    store.openProjectInit()
    store.updateProjectDialog({ id: 'demo' })
    expect(renderModal(store)).toContain('placeholder="C:\\assets\\demo"')
  })

  it('marks the free-form brief as optional', async () => {
    const store = await modalFixture()
    store.openProjectInit()
    const html = renderModal(store)
    expect(html).toContain('（可留空）')
    expect(html).toContain('留空也能继续')
    // 空 brief 必须能继续（Agent 先问目标），所以不能被必填属性挡住。
    expect(button(html, '继续')).not.toContain('disabled')
  })
})

/** 与 runtime/dev_workbench/cockpit.py 的真实返回结构一致：未知指标是 null，真实零是 0。 */
function cockpitSummary(counts: Record<string, number> = {}) {
  return { projects: 1, activeProjects: null as number | null, pending: 2, requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, pendingReviews: 0, apiDefinitions: 0, apiCases: 0, businessScenarios: 0, testPlans: 0, defects: 0, openDefects: 0, openFeedback: 0, openProposals: 0, ...counts }
}

function cockpitView(warnings: string[]) {
  const summary = cockpitSummary({ requirements: 3, coveredRequirements: 2, highRiskUncovered: 1, functionalCases: 4, pendingReviews: 2, openDefects: 1 })
  return {
    generatedAt: '2026-10-31T10:00:00+08:00',
    projectIds: ['demo'],
    ignoredProjectIds: [] as string[],
    projects: [{ id: 'demo', name: '示例', path: 'C:/workspace/demo', summary, pending: 2, risks: ['1 条高风险需求未覆盖用例'], errors: [] as string[], warnings }],
    todos: [{ id: 'FB-1', title: '登录失败缺少业务提示', source: 'feedback', sourceLabel: '问题反馈', projectId: 'demo', projectName: '示例', module: 'auth', status: 'open', priority: 'high', at: '2026-10-20', atLabel: '创建', section: 'feedback' }],
    summary,
    errors: [] as string[],
    warnings: [] as string[],
  }
}

async function cockpitFixture() {
  let slow = false
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    cockpit: () => slow ? new Promise(() => {}) : ok(cockpitView(['需求 REQ-2 缺少验收标准'])),
    tasks: () => slow ? new Promise(() => {}) : ok([]),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.loadCockpit()
  await store.loadTasks()
  return { store, slowDown: () => { slow = true } }
}

describe('cockpit readability of counts, buttons and loading state', () => {
  it('exposes each data warning instead of a dead count', async () => {
    const { store } = await cockpitFixture()
    // 数据提示与项目行同属「项目总览」；「我的工作」只承载等你决定的事与运行中任务。
    const html = renderToStaticMarkup(React.createElement(ProjectOverview, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // FB-20261031-042：只写「1 条数据提示」等于死数字，必须能展开、有 title 且能看到原文。
    expect(html).toContain('title="需求 REQ-2 缺少验收标准"')
    expect(html).toContain('1 条数据提示</summary><p>需求 REQ-2 缺少验收标准</p>')
  })

  it('combines the active project asset warnings with its overview row without duplication', async () => {
    const { store } = await cockpitFixture()
    const base = store.getSnapshot()
    const state = { ...base, filters: { ...base.filters, projectId: 'demo' },
      assets: { warnings: ['需求 REQ-2 缺少验收标准', '用例 CASE-3 未关联需求'] } as NonNullable<typeof base.assets> }
    const html = renderToStaticMarkup(React.createElement(ProjectOverview, { store, state, navigate: () => {}, onAgent: () => {} }))
    expect(html).toContain('2 条数据提示</summary><p>需求 REQ-2 缺少验收标准</p><p>用例 CASE-3 未关联需求</p>')
    const cockpit = state.cockpit!
    const incomplete = { ...state, cockpit: { ...cockpit, projects: cockpit.projects.map(project => ({ ...project, summary: null, errors: ['项目概览统计未返回'] })) } }
    const incompleteHtml = renderToStaticMarkup(React.createElement(ProjectOverview, { store, state: incomplete, navigate: () => {}, onAgent: () => {} }))
    expect(incompleteHtml).toContain('项目概览统计未返回')
    expect(incompleteHtml).toContain('2 条数据提示</summary>')
  })

  it('gives the repeated buttons a context in their accessible name', async () => {
    const { store } = await cockpitFixture()
    const overview = renderToStaticMarkup(React.createElement(ProjectOverview, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // FB-20261031-043：同名按钮在可访问树里必须能区分。
    expect(overview).toContain('aria-label="进入项目：示例"')
    const mine = renderToStaticMarkup(React.createElement(Cockpit, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // 待办动作在「我的工作」，按钮名带上记录标题，避免一屏多个同名「去处理」。
    expect(mine).toContain('aria-label="查看问题：登录失败缺少业务提示"')
    // 2026-11-05：驾驶舱收敛为「我的工作 + 项目总览」，不再有同屏范围切换。
    expect(mine).not.toContain('总览范围')
  })

  it('states the baseline rule next to the requirement count', async () => {
    const { store } = await cockpitFixture()
    const html = renderToStaticMarkup(React.createElement(ProjectOverview, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // FB-20261031-041：草稿不进基线，行内要写清口径，避免被读成需求没有落盘。
    expect(html).toContain('（基线口径，草稿不计入）')
  })

  it('marks the cockpit refresh buttons as busy while loading', async () => {
    const { store, slowDown } = await cockpitFixture()
    slowDown()
    void store.loadCockpit()
    void store.loadTasks(true)
    const html = renderToStaticMarkup(React.createElement(Cockpit, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // FB-20261031-044：加载态不能只有 disabled，还要 aria-busy 和变化的按钮文案。
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('正在汇总…')
    expect(html).toContain('正在读取…')
  })
})

async function lifecycleFixture() {
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    assets: () => ok({ projectId: 'demo', generatedAt: '', requirements: [{ id: 'REQ-1', title: '密码登录', description: '支持错误路径', module: 'auth', risk: 'high', status: 'ready', source: 'requirements/login.yaml', caseIds: ['login'], acceptanceCriteria: [{ id: 'AC-2', text: '密码错误时拒绝访问', caseIds: [] }] }], functionalCases: [], defects: [], proposals: [], modules: [], summary: { requirements: 1, coveredRequirements: 1, acceptanceCriteria: 1, coveredAcceptanceCriteria: 0, highRiskUncovered: 1, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 }, errors: [], warnings: [] }),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace(); await store.loadAssets()
  const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }
  return { store, props }
}

describe('product lifecycle requirement scope', () => {
  it('counts draft requirements instead of claiming there are none', async () => {
    const { store, props } = await lifecycleFixture()
    const current = store.getSnapshot().assets!
    const first = current.requirements[0]
    const assets = { ...current, requirements: [{ ...first, status: 'active' }, { ...first, id: 'REQ-2', title: '会话超时', status: 'draft' }], summary: { ...current.summary, requirements: 1 } }
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { ...props, state: { ...store.getSnapshot(), assets } }))
    // FB-20261031-051：同时保留基线和草稿数量，草稿不阻塞已启用需求的后续工作。
    expect(html).toContain('基线 1 · 待评审启用 1（草稿不计入基线）')
    expect(html).toContain('为基线需求设计功能用例')
    expect(html).not.toContain('尚无需求')
  })
})
