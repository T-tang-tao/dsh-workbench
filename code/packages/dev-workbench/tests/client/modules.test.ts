import React from 'react'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from '../../src/client/store.js'
import { Requirements } from '../../src/client/modules/Requirements.js'
import { Proposals } from '../../src/client/modules/Proposals.js'
import { DevTasks } from '../../src/client/modules/DevTasks.js'
import { Cases } from '../../src/client/modules/Cases.js'
import { Defects } from '../../src/client/modules/Defects.js'
import { Artifacts } from '../../src/client/modules/Artifacts.js'
import { ExecutionScope } from '../../src/client/modules/ExecutionItems.js'
import { ProjectLifecycle } from '../../src/client/modules/ProjectLifecycle.js'
import { Cockpit, ProjectOverview, TODO_SECTION, TODO_VIEW } from '../../src/client/modules/Cockpit.js'
import { Automation } from '../../src/client/modules/Automation.js'
import { Changes, planRunOutcome } from '../../src/client/modules/Changes.js'
import { Workbench } from '../../src/client/Workbench.js'
import { ProjectInitPanel } from '../../src/client/modules/ProjectInitPanel.js'
import { ProjectConfig } from '../../src/client/modules/ProjectConfig.js'
import { domains, domainDefinition, legacyPanels, legacyTarget, needsEnvironment, needsProject, sectionDefinition, sidebarDomains } from '../../src/client/navigation.js'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { firstRunSetupSeen, markFirstRunSetupSeen, type WorkbenchConfig } from '../../src/client/modules/ConnectionSettings.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { DomainId } from '../../src/client/navigation.js'
import { ANCHOR_HIGHLIGHT_MS, isAnchorTarget, type ModuleProps } from '../../src/client/ui.js'
import { requirementTask } from '../../src/client/requirementTasks.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { ProjectInitDraft, ProjectInitPlan, ProjectView } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
/** 配置表单的最小可用替身；getSnapshot 必须返回稳定引用，否则 useSyncExternalStore 会判定快照一直在变。 */
function fakeForm(value: WorkbenchConfig = { workspaceRoot: 'project', pythonExecutable: 'python' }): ConfigForm<WorkbenchConfig> {
  const snapshot = { status: 'ready' as const, value, base: undefined, user: undefined, revision: 1, writable: true }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async () => true,
    set: async () => true,
    unset: async () => true,
  } as unknown as ConfigForm<WorkbenchConfig>
}
/** 与 runtime/dev_workbench/cockpit.py 的真实返回结构一致：未知指标是 null，真实零是 0。 */
function cockpitSummary(counts: Record<string, number> = {}) {
  const metrics = { requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, pendingReviews: 0, apiDefinitions: 0, apiCases: 0, businessScenarios: 0, testPlans: 0, defects: 0, openDefects: 0, openFeedback: 0, openProposals: 0, ...counts }
  return { projects: 1, activeProjects: null as number | null, pending: 2, ...metrics }
}
function cockpitView(overrides: Record<string, unknown> = {}) {
  const project = { id: 'demo', name: '示例', path: 'C:/workspace/demo' }
  const summary = cockpitSummary({ requirements: 3, coveredRequirements: 2, highRiskUncovered: 1, functionalCases: 4, pendingReviews: 2, openDefects: 1 })
  return {
    generatedAt: '2026-10-26T10:00:00+08:00',
    projectIds: ['demo'],
    ignoredProjectIds: [] as string[],
    projects: [{ ...project, summary, pending: 2, risks: ['1 条高风险需求未覆盖用例'], errors: [] as string[], warnings: [] as string[] }],
    todos: [
      { id: 'FB-1', title: '登录失败缺少业务提示', source: 'feedback', sourceLabel: '问题', projectId: 'demo', projectName: '示例', module: 'auth', status: 'open', priority: 'high', at: '2026-10-20', atLabel: '创建', section: 'feedback' },
      { id: 'cases:demo', title: '2 个功能用例待评审', source: 'cases', sourceLabel: '用例评审', projectId: 'demo', projectName: '示例', module: '', status: 'pending', priority: '', at: '', atLabel: '', section: 'cases', counter: 2 },
    ],
    summary: cockpitSummary({ requirements: 3, coveredRequirements: 2, highRiskUncovered: 1, functionalCases: 4, pendingReviews: 2, openDefects: 1 }),
    errors: [] as string[],
    warnings: [] as string[],
    ...overrides,
  }
}
async function fixture(artifactContent = '{broken') {
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    assets: () => ok({ projectId: 'demo', generatedAt: '', requirements: [{ id: 'REQ-1', title: '密码登录', description: '支持错误路径', module: 'auth', risk: 'high', status: 'ready', source: 'requirements/login.yaml', caseIds: ['login'], acceptanceCriteria: [{ id: 'AC-2', text: '密码错误时拒绝访问', caseIds: [] }] }], functionalCases: [{ caseId: 'FUNC-1', title: '错误密码', module: 'auth', suite: 'functional', priority: 'P0', preconditions: '账号存在', steps: '输入错误密码\n点击登录', expected: '显示认证失败\n不创建登录态', stage: 'design', status: 'ready', source: 'functional/login.csv', implemented: false }], defects: [{ id: 'BUG-1', title: '异常错误信息', module: 'auth', severity: 'high', status: 'resolved', expected: '显示业务提示', actual: '显示内部堆栈', caseIds: ['login'], regressionCaseIds: ['login'], evidence: ['reports/failure.txt'], source: 'defects/bugs.yaml' }], proposals: [{ id: 'PROP-1', title: '拆分结算模块', description: '订单与结算耦合过深', module: 'auth', kind: 'new-module', status: 'draft', plan: '拆出独立模块', impact: '订单与结算', source: 'feedback.yaml', linkedRequirementIds: ['REQ-1'], linkedFeedbackIds: ['FB-1'], created: '2026-10-23', updatedAt: '2026-10-23' }], modules: [], summary: { requirements: 1, coveredRequirements: 1, acceptanceCriteria: 1, coveredAcceptanceCriteria: 0, highRiskUncovered: 1, functionalCases: 1, automationCases: 0, implementedCases: 0, openDefects: 1 }, errors: [], warnings: [] }),
    cockpit: () => ok(cockpitView()),
    tasks: () => ok([]),
    artifact: () => ok({ name: 'result.json', content: artifactContent, contentType: 'application/json', run: { runId: 'run-broken', projectId: 'demo', env: 'test', suite: 'api', outputDir: 'out', state: 'completed', archiveComplete: false, effectivePass: false, errors: ['结果摘要不匹配'] } }),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace(); await store.loadAssets()
  const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }
  return { store, props }
}
describe('test engineer module content', () => {
  it('clears the displayed confirmation before submitting a new review', () => {
    const source = readFileSync(new URL('../../src/client/modules/ProductReview.tsx', import.meta.url), 'utf8')
    expect(source).toContain("setBusy(true); setError(''); setHistory(undefined); onStatus(undefined)")
  })
  it('summarises every accessible project, pending items and agent records on the cockpit page', async () => {
    const { store, props } = await fixture()
    await store.loadCockpit(); await store.loadTasks()
    const html = renderToStaticMarkup(React.createElement(Cockpit, { ...props, state: store.getSnapshot() }))
    // 2026-11-05：驾驶舱首屏回答「现在要做什么」，跨项目表格移到「项目总览」子页。
    for (const text of ['我的工作', '等我决定', '正在跑', '我负责的', '全部', '产品', '研发', '测试', '交付', '示例', '登录失败缺少业务提示', '去处理', '新建 / 接入项目', '项目设置']) expect(html).toContain(text)
    expect(html).not.toContain('全局概览')
    // 项目清单没有生命周期字段：恒为未知的「活跃项目数」已从驾驶舱删除，不再渲染占位指标。
    expect(html).not.toContain('活跃项目数')
    expect(html).not.toContain('项目清单未提供状态字段')
    expect(html).toContain('数据更新 2026-10-26T10:00:00+08:00')
  })
  it('keeps unknown cockpit metrics apart from real zeroes and never fabricates a project state', async () => {
    const { store, props } = await fixture()
    await store.loadCockpit()
    const view = { ...cockpitView(), summary: { ...cockpitView().summary, highRiskUncovered: null, openDefects: 0, pending: null } }
    // 「我负责的」口径由角色决定：注入上次选择的角色，不改组件接口也不依赖页面交互。
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'qa', setItem: () => {} } })
    try {
      const html = renderToStaticMarkup(React.createElement(Cockpit, { ...props, state: { ...store.getSnapshot(), cockpit: view, tasks: [] } }))
      // 未知显示暂不可用并给出原因，真实零仍然渲染 0。
      expect(html).not.toContain('存在项目读取失败，合计不可用')
      expect(html).toContain('高风险未覆盖')
      const metrics = html.match(/<div class="twb-metric[\s\S]*?<\/div>/g) || []
      expect(metrics.some(block => block.includes('暂不可用'))).toBe(true)
      expect(metrics.some(block => block.includes('未关闭缺陷') && block.includes('>0<'))).toBe(true)
      expect(html).not.toContain('项目清单未提供状态字段')
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
      else delete (globalThis as { localStorage?: Storage }).localStorage
    }
  })
  it('explains the cockpit when a project source cannot be read instead of showing zero', async () => {
    const { store, props } = await fixture()
    await store.loadCockpit()
    const broken = { ...cockpitView(), projects: [{ id: 'demo', name: '示例', path: 'C:/workspace/demo', summary: null, pending: null, risks: [], errors: ['docs/功能模块/requirements.yaml: 无法解析'], warnings: [] }], errors: ['demo: docs/功能模块/requirements.yaml: 无法解析'] }
    // 读取失败的项目行属于「项目总览」：首屏「我的工作」只承载待办与运行中任务。
    const html = renderToStaticMarkup(React.createElement(ProjectOverview, { ...props, state: { ...store.getSnapshot(), cockpit: broken, tasks: [] } }))
    expect(html).toContain('部分项目无法读取')
    expect(html).toContain('无法解析')
    expect(html).toContain('项目数据读取失败，进度未知')
    expect(html).not.toContain('无已知风险')
  })
  it('routes every cockpit todo source to the page that owns it', () => {
    // 后端 cockpit.py 的 source 取值是 feedback/defect/proposal/cases（单数 defect），
    // 页面 section 则是 defects；映射缺键会让「打开记录」直接失败，这里锁住四个方向。
    for (const source of ['feedback', 'defect', 'proposal', 'cases']) {
      expect(TODO_SECTION[source], `section for ${source}`).toBeTruthy()
      expect(TODO_VIEW[source], `view filter for ${source}`).toBeTruthy()
    }
    expect(TODO_SECTION.defect).toBe('defects')
    expect(TODO_VIEW.defect).toBe('defects')
    expect(TODO_VIEW.cases).toBe('functional')
    expect(TODO_SECTION.ticket).toBe('cockpit')
    expect(TODO_VIEW.ticket).toBe('cockpit')
    expect(Object.keys(TODO_SECTION).sort()).toEqual(['cases', 'defect', 'feedback', 'proposal', 'ticket'])
  })
  it('reveals the exact cockpit todo record through the existing search filter', async () => {
    // 驾驶舱下钻把稳定 ID 写进来源页已有的 query；列表只在「搜索词 === 记录 ID」时定位目标行，
    // 不新增 focus 之类的第二份状态。模糊搜索仍按子串匹配。
    expect(isAnchorTarget('PROP-1', 'PROP-1')).toBe(true)
    expect(isAnchorTarget(' PROP-1 ', 'PROP-1')).toBe(true)
    expect(isAnchorTarget('PROP-', 'PROP-1')).toBe(false)
    expect(isAnchorTarget('', '')).toBe(false)
    expect(ANCHOR_HIGHLIGHT_MS).toBe(2000)
    const { store } = await fixture()
    store.setViewFilter('proposals', { query: 'PROP-1', module: '', status: '', priority: '' })
    const html = renderToStaticMarkup(React.createElement(Proposals, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))
    // 目标行带稳定 ID 标记且可编程聚焦；容器交给 useAnchorReveal 查找并高亮 2 秒。
    expect(html).toContain('data-anchor-id="PROP-1"')
    expect(html).toContain('tabindex="-1"')
    expect(html).toContain('class="twb-object-list"')
  })
  it('renders the cockpit as my work first and keeps the project overview behind its own tab', async () => {
    const { store } = await fixture()
    await store.loadCockpit()
    const html = renderToStaticMarkup(React.createElement(Workbench, { store, domain: 'cockpit', navigate: () => {}, form: fakeForm(), agentServices: {} as AgentServices }))
    // 2026-11-05：首屏给「现在要做什么」，跨项目表格收进「项目总览」，不再同屏铺两层汇总。
    expect(html).toContain('我的工作')
    expect(html).toContain('等我决定')
    expect(html).not.toContain('全局概览')
    expect(html).not.toContain('aria-label="总览范围"')
    expect(html).not.toContain('准备 Agent 任务')
    const overview = renderToStaticMarkup(React.createElement(Workbench, { store, domain: 'cockpit', section: 'projects', navigate: () => {}, form: fakeForm(), agentServices: {} as AgentServices }))
    expect(overview).toContain('项目总览')
    expect(overview).toContain('全局指标')
    expect(overview).toContain('进入项目')
  })
  it('prompts for the project data root on first open and stops prompting once acknowledged', async () => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, String(value)) },
      removeItem: (key: string) => { values.delete(key) },
    })
    try {
      const root = join(homedir(), '.dsh', 'dsh-workbench', 'project')
      const store = new WorkbenchStore({
        workspace: () => ok({ configured: false, workspaceRoot: root, pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [] }),
      } as unknown as WorkbenchRemote)
      await store.loadWorkspace()
      const render = () => renderToStaticMarkup(React.createElement(Workbench, { store, domain: 'cockpit', navigate: () => {}, form: fakeForm({ workspaceRoot: root, pythonExecutable: 'python' }), agentServices: {} as AgentServices }))
      const first = render()
      expect(first).toContain('首次使用：设置项目数据与 Python 解释器')
      expect(first).toContain('项目数据目录')
      expect(first).toContain('Python 解释器')
      expect(first).toContain(root)
      expect(firstRunSetupSeen()).toBe(false)
      markFirstRunSetupSeen()
      expect(render()).not.toContain('首次使用：设置项目数据与 Python 解释器')
    } finally { vi.unstubAllGlobals() }
  })
  it('offers both new and attach entries on the cockpit and workbench empty states', async () => {
    // O4：空态并列「接入已有项目」，不只是项目选择器旁那一处。
    const emptyCockpit = { ...cockpitView(), generatedAt: '', projectIds: [], projects: [], todos: [], errors: [] as string[], warnings: [] as string[], summary: cockpitSummary({ projects: 0 }) }
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: '', message: '', revision: 'workspace-1', projects: [], defaultProjectId: '' }),
      cockpit: () => ok(emptyCockpit),
      tasks: () => ok([]),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    await store.loadCockpit()
    await store.loadTasks(true)
    const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }
    const overview = renderToStaticMarkup(React.createElement(ProjectOverview, props))
    expect(overview).toContain('没有可展示的项目')
    expect(overview).toContain('新建项目')
    expect(overview).toContain('接入已有项目')
    const workbench = renderToStaticMarkup(React.createElement(Workbench, { store, domain: 'requirements', section: 'requirements', navigate: () => {}, form: fakeForm(), agentServices: {} as AgentServices }))
    expect(workbench).toContain('当前还没有项目')
    expect(workbench).toContain('初始化第一个项目')
    expect(workbench).toContain('接入已有项目')
  })
  it('keeps the cockpit panel mounted when the overview scope switches the current project', () => {
    // COCKPIT-002：切换总览范围会调用 selectProject；若面板 ErrorBoundary 的 key 仍带 projectId 与
    // 上下文代次，驾驶舱会被整体重建，范围立刻退回「全部项目」。驾驶舱是工作区级页面，key 只随工作区变化。
    const source = readFileSync(new URL('../../src/client/Workbench.tsx', import.meta.url), 'utf8')
    expect(source).toContain('activeSection === \'cockpit\' ? `cockpit:${state.workspace?.workspaceRoot}`')
    expect(source).not.toContain('key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`}')
  })
  it('shows the current project workbench without any multi-project summary control', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    // 单项目范围：项目头部 + 当前项目指标 + 风险待处理 + 项目资产入口。
    for (const text of ['产品生命线', '示例', '项目信息', 'C:/workspace/demo', '功能用例', '待评审功能用例', '接口定义', '单接口用例', '业务场景', '测试计划', '缺陷数', '风险与待处理', '项目内容', '产品文档', '需求', '项目资料', '从这里开始工作', '最近变更']) expect(html).toContain(text)
    expect(html).toContain('aria-label="产品生命线"')
    expect(html).toContain('aria-label="当前项目数据统计"')
    // 需求 3.3-5 与 AC-001：多项目选择、汇总范围与明细表必须从单项目范围里消失。
    expect(html).not.toContain('已选 ')
    expect(html).not.toContain('twb-project-picker')
    expect(html).not.toContain('项目明细')
    expect(html).not.toContain('>全部<')
    expect(html).not.toContain('aria-label="项目测试资产统计"')
    // COCKPIT-002：单项目范围不再重复提供「切换项目」「项目配置」入口，切换只在驾驶舱顶部的总览范围。
    expect(html).not.toContain('切换项目</button>')
    expect(html).not.toContain('项目配置</button>')
    expect(html).not.toContain('aria-label="总览范围"')
  })
  it('splits requirement totals into baselines and pending activation on the overview', async () => {
    const { store, props } = await fixture()
    const state = store.getSnapshot()
    const first = state.assets!.requirements[0]
    const assets = { ...state.assets!, requirements: [{ ...first, status: 'active' }, { ...first, id: 'REQ-2', title: '会话超时', status: 'draft' }], summary: { ...state.assets!.summary, requirements: 2 } }
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { ...props, state: { ...state, assets } }))
    // 概览要能看出「还有几条没进基线」，否则需求状态流转在首页不可见。
    expect(html).toContain('基线 1 · 待评审启用 1')
  })
  it('leads the overview with the current stage and exactly one next action', async () => {
    const { props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    // 用户反馈「流程不流畅」：概览必须先说清现在停在哪一步、下一步点哪里，而不是只给一堆指标。
    expect(html).toContain('aria-label="当前阶段与下一步"')
    expect(html).toContain('需求待评审进入基线')
    expect(html).toContain('aria-label="当前阶段下一步：查看版本记录 1 条需求"')
    // 执行之后的阶段在资产快照里没有可信来源，只能标待确认。
    expect(html).toContain('待确认')
    expect(html.split('当前阶段下一步').length - 1).toBe(1)
    // 阶段与门禁是两件事：阶段说下一步做什么，门禁说基线是否达标，同一张卡上并列展示。
    expect(html).toContain('aria-label="质量门禁"')
    expect(html).toContain('质量门禁 PASS')
  })
  it('keeps the requirement lifecycle filter in the store so a stage action can pre-filter the list', async () => {
    const { store, props } = await fixture()
    store.setViewFilter('requirements', { lifecycle: 'draft' })
    const html = renderToStaticMarkup(React.createElement(Requirements, { ...props, state: store.getSnapshot() }))
    expect(html).toContain('aria-label="按生命周期筛选"')
    // 阶段主按钮只写 ViewFilter，不新建页面状态：需求页的筛选器必须直接反映它。
    expect(html).toMatch(/value="draft" selected/)
    expect(store.getSnapshot().viewFilters.requirements?.lifecycle).toBe('draft')
  })
  it('shows no stage conclusion when the project snapshot is unreadable', async () => {
    const { store } = await fixture()
    const current = store.getSnapshot().assets!
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { store, state: { ...store.getSnapshot(), assets: { ...current, errors: ['requirements.yaml: 无法解析'] } }, navigate: () => {}, onAgent: () => {} }))
    expect(html).toContain('数据不可用')
    expect(html).not.toContain('当前阶段下一步')
    // 快照读不通时门禁不能写 PASS，只能是待确认。
    expect(html).toContain('质量门禁：待确认')
  })
  it('lists the gate failures the snapshot reports instead of recomputing them in the page', async () => {
    const { store } = await fixture()
    const current = store.getSnapshot().assets!
    const skills = ['需求覆盖率 12% 低于阈值 60%', '高风险 requirement REQ-1 零覆盖']
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { store, state: { ...store.getSnapshot(), assets: { ...current, qualityGates: { failures: skills } } }, navigate: () => {}, onAgent: () => {} }))
    expect(html).toContain('质量门禁 FAIL · 2 项')
    for (const message of skills) expect(html).toContain(message)
  })
  it('renders a metric with no trustworthy source as plain text that cannot be clicked', async () => {
    const { store, props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    // AC-003：来源不明或不支持定位的指标不能伪装成按钮；来源明确的指标才渲染成可点击按钮。
    const blocks = html.match(/<(?:div|button) class="twb-metric[^"]*"[^>]*>[\s\S]*?<\/p><\/(?:div|button)>/g) || []
    const block = (label: string): string => blocks.find(item => item.includes(`<span>${label}</span>`)) || ''
    expect(block('待评审功能用例')).toContain('twb-metric-gray')
    expect(block('待评审功能用例')).not.toContain('twb-metric-button')
    expect(block('待评审功能用例')).toContain('暂不可用')
    expect(block('功能用例')).toContain('twb-metric-button')
    // 项目资料没有可信来源：同样是不可点击的文本。
    const assetSection = html.slice(html.indexOf('aria-label="项目内容"'))
    expect(assetSection).toContain('项目资料')
    expect(assetSection).toContain('需求文档、表格与截图')
    expect(store.getSnapshot().filters.projectId).toBe('demo')
  })
  it('gives the shared-asset archive page an entry from the overview', async () => {
    const { props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    // 共同资产（`assets`）是 hidden 档案页：全项目只有产品生命线这一处能进入，
    // 缺了它页面就永远打不开，87db6bb 修的状态标签也只能靠单测覆盖。
    const blocks = html.match(/<(?:div|button) class="twb-metric[^"]*"[^>]*>[\s\S]*?<\/p><\/(?:div|button)>/g) || []
    const block = blocks.find(item => item.includes('<span>共同资产</span>')) || ''
    expect(block).toContain('twb-metric-button')
    expect(block).toContain('模块矩阵与关联断链')
  })
  it('guides an empty requirement ledger instead of printing a zero on the entry', async () => {
    const { store, props } = await fixture()
    const current = store.getSnapshot().assets!
    const empty = { ...current, summary: { ...current.summary, requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0 } }
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { ...props, state: { ...store.getSnapshot(), assets: empty } }))
    // AC-006：无需求时给引导式空状态，入口上不出现数字 0。
    expect(html).toContain('尚无需求，可前往需求页创建或导入')
    expect(html).toContain('尚无需求')
    expect(html).not.toContain('>0</strong>')
  })
  it('offers API definitions and cases with the API/business partition switch required by the spec', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(Automation, props))
    for (const text of ['新建接口', '导入 OpenAPI', '单接口用例']) expect(html).toContain(text)
    // 规格：自动化测试顶部为接口测试、业务测试（workbench.md 第 655、691 行）。
    expect(html).toContain('role="tablist"')
    for (const text of ['接口测试', '业务测试']) expect(html).toContain(text)
    expect(html).toContain('role="tabpanel"')
    expect(html).toContain('aria-selected="true"')
  })
  it('makes remote source, explicit schedule and reviewed test plans visible without accepting a login', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(Changes, props))
    for (const text of ['远端代码仓库', '每日检查更新', '手动分析', '版本测试计划', '加密令牌']) expect(html).toContain(text)
    expect(html).toContain('type="password"')
  })
  it('maps the latest plan run to a user-facing outcome', () => {
    expect(planRunOutcome(undefined)).toEqual({ label: '未执行', tone: 'gray' })
    expect(planRunOutcome({ runId: 'r1', state: 'completed', archiveComplete: true, effectivePass: true })).toEqual({ label: '成功', tone: 'green' })
    expect(planRunOutcome({ runId: 'r2', state: 'completed', archiveComplete: true, effectivePass: false })).toEqual({ label: '失败', tone: 'red' })
    expect(planRunOutcome({ runId: 'r3', state: 'cancelled', archiveComplete: false, effectivePass: false })).toEqual({ label: '已中断', tone: 'amber' })
    expect(planRunOutcome({ runId: 'r4', state: 'executed', archiveComplete: false, effectivePass: false })).toEqual({ label: '未完成', tone: 'gray' })
  })
  it('shows the latest plan run while keeping reviewed plans comparable', async () => {
    const { store, props } = await fixture()
    const plan = { id: 'PLAN-1', name: 'v1 回归', analysisId: 'ANA-1', version: 'v1', status: 'reviewed' as const, caseIds: ['login'], manualCaseIds: [], apiIds: [], moduleIds: [], requirementIds: [], notes: '', createdAt: '', reviewedAt: '2026-11-01', runIds: ['run-1'] }
    const impact = { projectId: 'demo', source: { url: '', branch: '', credentialId: '', scheduleEnabled: false, scheduleTime: '' }, mappings: [], analyses: [], plans: [{ ...plan, latestRun: { runId: 'run-1', state: 'completed', archiveComplete: true, effectivePass: true } }, { ...plan, id: 'PLAN-2', name: 'v2', latestRun: { runId: 'run-2', state: 'completed', archiveComplete: true, effectivePass: false } }, { ...plan, id: 'PLAN-3', name: 'v3' }], cursor: '', lastAttemptAt: '', lastSuccessAt: '', lastError: '', revision: '', errors: [], warnings: [] }
    const html = renderToStaticMarkup(React.createElement(Changes, { ...props, state: { ...store.getSnapshot(), impact } }))
    expect(html).toContain('最近执行')
    expect(html).toContain('成功')
    expect(html).toContain('失败')
    expect(html).toContain('未执行')
  })
  it('shows requirement AC gaps, exact links and source without declaring tests passed', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(Requirements, props))
    for (const text of ['REQ-1', 'AC-2', '密码错误时拒绝访问', '尚无关联用例', 'requirements/login.yaml', 'login']) expect(html).toContain(text)
    expect(html).not.toContain('测试通过')
    expect(html).toContain('功能用例 · 自动化用例')
    expect(html).toContain('未映射功能用例')
  })
  it('keeps functional preconditions, steps and expectations readable in the case body', async () => {
    const { store, props } = await fixture(); store.setViewFilter('functional', { status: 'pending-review' }); const html = renderToStaticMarkup(React.createElement(Cases, { ...props, state: store.getSnapshot() }))
    for (const text of ['FUNC-1', '账号存在', '输入错误密码', '点击登录', '显示认证失败', '不创建登录态', 'functional/login.csv']) expect(html).toContain(text)
    expect(html).toContain('标记为已评审')
    expect(html).toContain('待评审')
    expect(html).toContain('role="tablist"')
  })
  it('shows proposal verdict, plan, impact and linked requirement without inflating coverage', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(Proposals, props))
    for (const text of ['方案审阅', 'PROP-1', '拆分结算模块', '新增模块', '草稿', '实施计划', '拆出独立模块', '影响范围', 'REQ-1', 'FB-1']) expect(html).toContain(text)
    // 页头已经交代页面用途，页内只报事实计数，不再复述一遍要做什么。
    expect(html).toContain('1 条方案 · 1 条待评审')
    expect(html).not.toContain('审阅需求或反馈')
    expect(html).not.toContain('不进入覆盖率分母')
  })
  it('keeps the dev task page to one level of padded cards without restating what the page does', async () => {
    const { store, props } = await fixture()
    const snapshot = store.getSnapshot()
    const assets = snapshot.assets!
    const state = {
      ...snapshot,
      assets: { ...assets, proposals: [{ ...assets.proposals[0], status: 'accepted' }] },
      impact: {
        projectId: 'demo', source: { url: '', branch: '', credentialId: '', scheduleEnabled: false, scheduleTime: '' }, mappings: [],
        analyses: [{ id: 'ANA-1', base: 'a', head: 'b', branch: 'main', createdAt: '', delayed: false, commits: [], files: [], matches: [], suggestions: [], unmapped: [], summary: '拆分结算', status: 'complete' as const }],
        plans: [{ id: 'PLAN-1', name: 'v1 回归', analysisId: 'ANA-1', version: 'v1', status: 'draft' as const, caseIds: [], manualCaseIds: [], apiIds: [], moduleIds: [], requirementIds: [], notes: '', createdAt: '', reviewedAt: '', runIds: [] }],
        cursor: '', lastAttemptAt: '', lastSuccessAt: '', lastError: '', revision: '', errors: [], warnings: [],
      },
    }
    const html = renderToStaticMarkup(React.createElement(DevTasks, { ...props, state }))
    // 卡片只有一层：三张来源卡 + 一张交接卡，不再有把它们包起来的外层卡。
    expect(html.match(/class="twb-card"/g)?.length).toBe(4)
    // 页头已给出标题与说明，页内不再重复「从……整理开发任务」，也不再逐卡交代「选择要带入……」。
    expect(html).not.toContain('从已采纳方案')
    expect(html).not.toContain('选择要带入')
    expect(html).not.toContain('未选择时包含全部可用来源')
    for (const text of ['已采纳方案 (1)', '版本测试计划 (1)', '提交影响分析 (1)', '本次交给 Agent', '交给 Agent 拆解开发任务']) expect(html).toContain(text)
    // 没有来源时只留一张空态卡，交接面板不出现。
    const bare = renderToStaticMarkup(React.createElement(DevTasks, { ...props, state: { ...snapshot, impact: undefined } }))
    expect(bare).toContain('还没有可用来源')
    expect(bare.match(/class="twb-card"/g)?.length).toBe(1)
    expect(bare).not.toContain('本次交给 Agent')
  })
  it('shows resolved defects for pending regression with expected, actual and evidence', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(Defects, props))
    // 状态与严重程度用中文标签：徽标、筛选下拉与行内选项同口径，不把 state 原值露给用户。
    for (const text of ['BUG-1', '已解决（历史兼容）', '显示业务提示', '显示内部堆栈', 'reports/failure.txt', '准备精确回归']) expect(html).toContain(text)
    expect(html).not.toContain('>resolved<'); expect(html).not.toContain('>high<')
    // 缺陷页可写：页头有登记入口，resolved 只能一步推进到 verified（标记回归通过），行仍带锚点供 1.2 定位复用。
    for (const text of ['登记缺陷', '标记回归通过', 'data-anchor-id="BUG-1"']) expect(html).toContain(text)
    // 状态推进按钮在保存前不出现；保存/取消只在选择下一状态后出现。
    expect(html).not.toContain('保存状态')
    expect(html).not.toContain('回归用例（关闭前必填）')
  })
  it('keeps damaged content visible beside the current failed integrity conclusion', async () => {
    const { store } = await fixture(); await store.openArtifact('run-broken')
    const html = renderToStaticMarkup(React.createElement(Artifacts, { store, state: store.getSnapshot() }))
    for (const text of ['证据完整', '当前有效通过', '目标记录检查未通过', '结果摘要不匹配', 'JSON 无法解析', '{broken']) expect(html).toContain(text)
  })
  // 系统测试：范围外跳过不否决门禁，但页面上只给「跳过 2」等于把口径藏起来——必须连数字带口径一起披露。
  it('discloses out-of-scope skips and the pass-rate basis beside the result counts', async () => {
    const content = JSON.stringify({
      summary: { selected: 3, executed: 1, success: 1, skipped: 2, p0_skipped: 0, out_of_scope_skipped: 2, pass_rate: '100%', pass_rate_basis: '1/1 executed (3 selected, 2 skipped, 2 范围外)' },
      cases: [
        { case_id: 'C-run', nodeid: 'tests.py::C-run', name: '实跑用例', status: 'success', priority: 'P0', executed: true, requirement_ids: ['REQ-1'], acceptance_criteria: [] },
        { case_id: 'C-scope', nodeid: 'tests.py::C-scope', name: '未评审用例', status: 'skipped', priority: 'P0', executed: false, out_of_scope: true },
      ],
    })
    const { store } = await fixture(content); await store.openArtifact('run-broken')
    const html = renderToStaticMarkup(React.createElement(Artifacts, { store, state: store.getSnapshot() }))
    expect(html).toContain('范围外 2')
    expect(html).toContain('未评审或已停用的用例不参与有效通过判定')
    expect(html).toContain('口径 1/1 executed (3 selected, 2 skipped, 2 范围外)')
    // 范围外用例在结果表里单独带标记，不与普通跳过混为一谈（至少：口径条 1 处 + 用例标记 1 处）。
    expect(html.match(/范围外/g)?.length).toBeGreaterThanOrEqual(3)
  })
  it('puts the overview panels on the shared card shape with the padded body', async () => {
    const { props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    // 卡片只有一种形态：除阶段卡（自带 class）外的两张概览卡都走 Card 组件，正文都带统一留白。
    expect(html.match(/class="twb-card"/g)?.length).toBe(4)
    expect(html.match(/class="twb-card-body"/g)?.length).toBe(4)
    expect(html).toContain('<section class="twb-card" aria-label="风险与待处理">')
    expect(html).toContain('<section class="twb-card" aria-label="项目内容">')
  })
  it('keeps unknown metrics apart from real zeroes on the single project workbench', async () => {
    const { store, props } = await fixture()
    // fixture 的 summary 只给了必需口径：可选口径缺省即「没有可信来源」，必须显示暂不可用而不是 0。
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, props))
    expect(html).toContain('暂不可用')
    expect(html).toContain('项目数据暂不可用')
    // 真实 0 仍然渲染 0，不因为「可能未知」就把所有数字抹成暂不可用。
    const state = store.getSnapshot()
    // 把全部可选口径都补成真实数字后，「暂不可用」只能来自尚未读取的来源，不能出现在指标值里。
    const withZeroes = { ...state, assets: { ...state.assets!, summary: { ...state.assets!.summary, pendingReviews: 0, apiDefinitions: 0, apiCases: 0, businessScenarios: 0, testPlans: 0, defects: 0, openDefects: 2, openFeedback: 0, openProposals: 0 } } }
    const labelled = renderToStaticMarkup(React.createElement(ProjectLifecycle, { ...props, state: withZeroes }))
    expect(labelled).not.toContain('部分项目数据尚未读取')
    expect(labelled).toContain('未关闭 2 项')
  })
  it('keeps real asset read errors loud with a retry while asset entries stay reachable', async () => {
    const { store } = await fixture()
    const current = store.getSnapshot().assets!
    const render = (assets: typeof current) => {
      const state = { ...store.getSnapshot(), assets }
      return renderToStaticMarkup(React.createElement(ProjectLifecycle, { store, state, navigate: () => {}, onAgent: () => {} }))
    }
    const broken = render({ ...current, errors: ['requirements.yaml: 无法解析'] })
    expect(broken).toContain('当前项目数据存在读取问题')
    expect(broken).toContain('requirements.yaml: 无法解析')
    expect(broken).toContain('重试读取')
    const quiet = render({ ...current, errors: [] })
    expect(quiet).not.toContain('当前项目数据存在读取问题')
  })
  it('never shows another project snapshot as the current project while a switch is pending', async () => {
    const { store } = await fixture()
    const stale = store.getSnapshot().assets!
    // 资产快照仍属于上一个项目：指标必须退回「暂不可用」，不能把上个项目的数字挂在当前项目头上。
    const state = { ...store.getSnapshot(), assets: { ...stale, projectId: 'other' } }
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { store, state, navigate: () => {}, onAgent: () => {} }))
    expect(html).toContain('部分项目数据尚未读取')
    // 上个项目的 1 条功能用例与 1 条需求都不能继续渲染在当前项目头上。
    expect(html).not.toContain('<span>功能用例</span><strong>1</strong>')
    expect(html).not.toContain('验收标准覆盖')
    expect(html).toContain('部分项目数据尚未读取')
  })
  it('offers every CLI suite and only CLI-supported priorities for collection', async () => {
    const { props } = await fixture(); const html = renderToStaticMarkup(React.createElement(ExecutionScope, props))
    for (const suite of ['all', 'api', 'workflow', 'ui', 'perf']) expect(html).toContain(`value="${suite}"`)
    expect(html).not.toContain('value="business"')
    expect(html).not.toContain('P3')
  })
})

describe('requirement handoff', () => {
  const render = async (page: 'requirements') => {
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
      assets: () => ok({ projectId: 'demo', generatedAt: '', requirements: [{ id: 'TEST-REQ-001', title: '台账唯一真相源', description: '只登记一处', module: '需求编写', risk: 'high', status: 'draft', source: 'docs/功能模块/README.md', updatedAt: '2026-10-23', caseIds: [], acceptanceCriteria: [{ id: 'TEST-REQ-001-AC-001', text: '审计 errors 为空', caseIds: [] }] }, { id: 'TEST-REQ-002', title: '文档补全不需要改代码', description: '只改文档', module: '需求编写', risk: 'medium', status: 'active', source: 'docs/功能模块/README.md', updatedAt: '2026-10-23', caseIds: [], acceptanceCriteria: [] }], functionalCases: [], defects: [], modules: [{ id: '网关', name: '网关与鉴权', requirements: 0, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0 }, { id: '需求编写', name: '需求编写与质量门', requirements: 2, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0 }], changes: [{ date: '2026-10-23', requirementId: 'TEST-REQ-001', actor: '需求分析师', action: 'created', from: '', to: 'draft', summary: '登记台账唯一真相源', source: '用户确认' }], summary: { requirements: 2, coveredRequirements: 0, acceptanceCriteria: 1, coveredAcceptanceCriteria: 0, highRiskUncovered: 1, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 }, errors: [], warnings: [] }),
      automation: () => ok({ projectId: 'demo', apis: [], apiCases: [], scenarios: [], revision: 'r', errors: [], warnings: [] }),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace(); await store.loadAssets()
    const drafts: unknown[] = []
    const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: context => { drafts.push(context) } }
    const html = renderToStaticMarkup(React.createElement(Requirements, props))
    return { html, drafts }
  }
  it('offers a write-requirement entry that carries intent, module scope and existing IDs', async () => {
    const { html } = await render('requirements')
    expect(html).toContain('写需求')
    const task = requirementTask({
      mode: 'create', moduleId: '需求编写', intent: '希望按模块统计需求评审通过率',
      risk: 'medium', source: '用户 2026-10-23 确认', moduleOptions: ['网关', '需求编写'],
      existingRequirementIds: ['TEST-REQ-001'], duplicateCandidates: [{ id: 'TEST-REQ-001', title: '台账唯一真相源' }],
    })
    expect(task.preset).toBe('requirement-engineer')
    expect(task.mode).toBe('create')
    expect(task.moduleId).toBe('需求编写')
    expect(task.intent).toBe('希望按模块统计需求评审通过率')
    expect(task.risk).toBe('medium')
    expect(task.sources).toEqual(['用户 2026-10-23 确认'])
    expect(task.moduleOptions).toEqual(['网关', '需求编写'])
    expect(task.existingRequirementIds).toEqual(['TEST-REQ-001'])
    expect(task.duplicateCandidates).toEqual([{ id: 'TEST-REQ-001', title: '台账唯一真相源' }])
    expect(task.expected.join(' ')).toContain('dsh_dev_create_requirement_draft')
    expect(task.expected.join(' ')).toContain('完整快照')
  })
  it('freezes active requirements: review mode asks for material only and never for body edits', () => {
    const task = requirementTask({ mode: 'review', moduleId: '网关', intent: '为 GATEWAY-001 准备评审材料', requirementIds: ['DEV_WORKBENCH-GATEWAY-001'] })
    expect(task.mode).toBe('review')
    expect(task.requirementIds).toEqual(['DEV_WORKBENCH-GATEWAY-001'])
    expect(task.expected.join(' ')).toContain('不修改 active 需求')
    expect(task.objective).toContain('评审材料')
  })
  it('does not expose the retired activation mode to the agent', () => {
    const task = requirementTask({ mode: 'review', moduleId: '网关', requirementIds: ['DEV_WORKBENCH-GATEWAY-001'] })
    expect(task.mode).not.toBe('activate')
    expect(task.reviewConclusion).toBeUndefined()
    expect(task.expected.join(' ')).toContain('人工确认')
  })
  it('shows each requirement lifecycle and keeps it apart from the coverage filter', async () => {
    const { html } = await render('requirements')
    // draft 需求徽章标草稿，版本记录入口承载人工审批与启用证据。
    expect(html).toContain('>草稿</span>')
    expect(html).toContain('版本记录')
    // 基线行才是「发起变更」，草稿行是「完善此需求」：两种状态各走各的出口。
    expect(html).toContain('发起变更')
    expect(html).toContain('完善此需求')
    expect(html).toContain('aria-label="按生命周期筛选"')
    expect(html).toContain('aria-label="按覆盖情况筛选"')
    // F13：需求卡改显示功能用例条数，不再显示按 AC 编号的 0/15 覆盖比。
    expect(html).not.toContain('用例覆盖 0/')
  })
  it('keeps development and case design closed until product document confirmation is loaded', async () => {
    const { store, props } = await fixture()
    const snapshot = store.getSnapshot()
    const original = snapshot.assets!.requirements[0]
    const renderButtons = (status: string, project: typeof snapshot.project) => {
      const assets = { ...snapshot.assets!, requirements: [{ ...original, status }] }
      const html = renderToStaticMarkup(React.createElement(Requirements, { ...props, state: { ...snapshot, assets, project } }))
      const button = (label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label} REQ-1"[^>]*>`))?.[0] || ''
      return { development: button('需求开发'), cases: button('设计功能用例') }
    }
    const active = renderButtons('active', snapshot.project)
    expect(active.development).toContain('aria-label="需求开发 REQ-1"')
    expect(active.cases).toContain('aria-label="设计功能用例 REQ-1"')
    expect(active.development).toContain('disabled')
    expect(active.cases).toContain('disabled')
    const draft = renderButtons('draft', snapshot.project)
    expect(draft.development).toContain('disabled')
    expect(draft.cases).toContain('disabled')
    const unloaded = renderButtons('active', null)
    expect(unloaded.development).toContain('disabled')
    expect(unloaded.cases).toContain('disabled')
    const noDevelopment = renderButtons('active', { ...snapshot.project!, development: 'none' })
    expect(noDevelopment.development).toContain('disabled')
    expect(noDevelopment.cases).toContain('disabled')
  })
  it('keeps a requirement row to three inline entrances and folds the rest behind 更多', async () => {
    const { html } = await render('requirements')
    // 需求级「不需要开发」已删除：不再有徽章与标记入口，是否开发由项目研发模式与主控判断。
    expect(html).not.toContain('aria-label="标记需要开发 TEST-REQ-002"')
    expect(html).not.toContain('aria-label="标记不需要开发 TEST-REQ-001"')
    // 恒不可用的死入口连同说明句一起删除。
    expect(html).not.toContain('准备关联用例执行')
    // 行内只留主操作、次操作与交给主控推进。
    expect(html).toContain('aria-label="评审并启用 TEST-REQ-001"')
    expect(html).toContain('aria-label="交给主控推进 TEST-REQ-001"')
    expect(html).toContain('aria-label="完善此需求 TEST-REQ-001"')
    expect(html).toContain('aria-label="版本记录 TEST-REQ-001"')
    expect(html).toContain('aria-label="版本记录 TEST-REQ-002"')
    // 其余三项收进「更多」，默认收起且键盘可展开。
    expect(html).toContain('aria-label="更多操作 TEST-REQ-001"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-label="Agent 评审需求 TEST-REQ-001"')
    // 禁用原因在菜单顶部用 role="status" 说一次，不逐项重复。
    expect(html).toContain('需求未激活：目标版本完成人工审批且通过启用预检后才能开发或设计功能用例。')
    expect(html).toContain('请先审阅并确认当前需求的产品文档。')
  })
  it('lists declared modules with zero requirements in the navigation', async () => {
    const { html } = await render('requirements')
    // fixture 里 需求编写 模块有 1 条需求，空模块 网关 只有声明
    expect(html).toContain('>网关<')
    expect(html).toContain('需求编写')
  })
  it('renders the change timeline and the per-requirement updated date', async () => {
    const { html } = await render('requirements')
    expect(html).toContain('最近变更')
    expect(html).toContain('更新于 2026-10-23')
    expect(html).toContain('新建')
  })
  it('renders the draft requirement with its acceptance criteria and no fabricated cases', async () => {
    const { html } = await render('requirements')
    expect(html).toContain('TEST-REQ-001')
    expect(html).toContain('TEST-REQ-001-AC-001')
    expect(html).toContain('尚无关联用例')
  })
})

describe('domain navigation', () => {
  const render = (store: WorkbenchStore, domain: DomainId, section?: Parameters<typeof sectionDefinition>[0]) => {
    // 旧页面入口仍以历史域名调用（requirements/testing/delivery/agents/config/cockpit）；先归一到当前域，
    // 历史域名对应的首个子页也显式落到 section，避免 Workbench 默认拿当前域的第一个子页。
    const resolvedDomain = domainDefinition(domain).id
    const legacySection = ({ requirements: 'requirements', testing: 'cases', delivery: 'changes', agents: 'agents', config: 'config', cockpit: 'cockpit', 'work-center': 'work-center' } as Record<string, string>)[String(domain)]
    return renderToStaticMarkup(React.createElement(Workbench, { store, domain: resolvedDomain, section: (section ?? legacySection) as Parameters<typeof sectionDefinition>[0], navigate: () => {}, form: fakeForm(), agentServices: {} as AgentServices }))
  }
  // 页面骨架分两段：一级导航（页面导航）与二级工具栏（页签/项目上下文）；取到内容区之前为止。
  const nav = (html: string) => {
    const start = html.indexOf('twb-primary-nav')
    if (start < 0) return ''
    const end = Math.min(...['<section', 'twb-module', 'twb-page-content', 'twb-empty'].map(marker => {
      const index = html.indexOf(marker, start)
      return index < 0 ? Number.MAX_SAFE_INTEGER : index
    }))
    return html.slice(start, end)
  }
  // 页头片段：执行记录页卡头自身也有「刷新」，判断页头动作只能按 header 切入，不能整页找文案。
  const header = (html: string) => html.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] || ''
  const ordered = (text: string, labels: readonly string[]) => {
    const positions = labels.map(label => text.indexOf(label))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((left, right) => left - right))
  }
  it('exposes the six sidebar entries along the delivery flow', () => {
    expect(sidebarDomains.map(domain => domain.label)).toEqual(['工作首页', '工作任务', '项目空间', 'Agent 中心', '运行中心', '设置与治理'])
    expect(sidebarDomains.map(domain => domain.key)).toEqual(['dev-workbench-home', 'dev-workbench-works', 'dev-workbench-project-space', 'dev-workbench-agent-center', 'dev-workbench-run-center', 'dev-workbench-settings'])
    expect(sidebarDomains[0].sections.map(section => section.label)).toEqual(['工作首页'])
    expect(sidebarDomains[1].sections.map(section => section.label)).toEqual(['工作任务'])
    expect(sidebarDomains[2].sections.map(section => section.label)).toEqual(['项目空间', '产品生命线', '关联工作', '共同资产', '工作入口', '需求', '产品文档', '项目资料', '问题', '方案', '开发任务', '测试用例', '接口与场景', '测试执行', '测试分析', '缺陷', '代码变更与评审'])
    expect(sidebarDomains[3].sections.map(section => section.label)).toEqual(['能力目录', '团队与策略'])
    expect(sidebarDomains[4].sections.map(section => section.label)).toEqual(['运行中心', '执行记录'])
    expect(sidebarDomains[5].sections.map(section => section.label)).toEqual(['项目配置', '迁移与对账', '界面偏好'])
  })
  it('keeps the requirement domain project-scoped after absorbing project files and feedback', async () => {
    const { store } = await fixture()
    const html = render(store, 'requirements', 'feedback'); const navigation = nav(html)
    // 页签固定在左侧，项目上下文收在右侧，页签起点不再随上下文显隐而漂移。
    ordered(navigation, ['需求', '产品文档', '项目资料', '问题', 'aria-label="当前项目"'])
    expect(html).not.toContain('aria-label="当前测试环境"')
    for (const old of ['连接测试工作区', '快照与连接信息', 'twb-context-address']) expect(html).not.toContain(old)
    for (const action of ['新建 / 接入项目', '移除当前项目']) expect(navigation).toContain(action)
    // 项目配置与 Agent 执行记录不占侧栏位次，导航条里没有它们，入口固定在页头动作区。
    expect(navigation).not.toContain('项目配置')
    expect(html).toContain('项目配置')
    expect(html).toContain('Agent 执行记录')
    expect(render(store, 'requirements', 'files')).toContain('项目资料')
  })
  it('keeps the single section delivery domain project scoped', async () => {
    const { store } = await fixture(); const html = render(store, 'delivery', 'changes'); const navigation = nav(html)
    // 交付分区只有一个子页：二级工具栏显示页面说明而不是空页签，项目上下文仍固定在右侧。
    expect(navigation).toContain('代码变更与评审')
    expect(navigation).toContain('aria-label="当前项目"')
    expect(html).toContain('<h1>代码变更与评审</h1>')
  })
  it('moves requirements and product docs into the second sidebar domain', async () => {
    const { store } = await fixture()
    const navigation = nav(render(store, 'requirements', 'requirements'))
    ordered(navigation, ['需求', '产品文档', '项目资料', '问题', 'aria-label="当前项目"'])
    expect(render(store, 'requirements', 'docs')).toContain('<h1>产品文档</h1>')
  })
  it('orders testing sections by execution order and keeps project context after them', async () => {
    const { store } = await fixture(); const navigation = nav(render(store, 'testing', 'cases'))
    ordered(navigation, ['测试用例', '接口与场景', '测试执行', '测试分析', 'aria-label="当前项目"', 'aria-label="当前测试环境"', '环境管理'])
  })
  it('keeps the section tabs at the same offset whether or not the environment selector shows', async () => {
    const { store } = await fixture()
    // 页签始终排在最前，起点与项目选择器一致；环境选择器紧跟其后。
    for (const section of ['cases', 'defects'] as const) {
      const navigation = nav(render(store, 'testing', section))
      expect(navigation.indexOf('测试用例')).toBeLessThan(navigation.indexOf('aria-label="当前项目"'))
    }
  })
  it('exposes environments only for the testing sections that need one', async () => {
    const { store } = await fixture()
    for (const section of ['analysis', 'cases', 'automation', 'execution', 'defects'] as const) expect(nav(render(store, 'testing', section))).toContain('aria-label="当前测试环境"')
    for (const section of ['docs', 'requirements', 'feedback', 'files'] as const) expect(needsEnvironment(section)).toBe(false)
    for (const section of ['proposals', 'tasks', 'changes', 'agents', 'config'] as const) expect(needsEnvironment(section)).toBe(false)
  })
  it('shows feedback as its own subsection with its own header instead of an inner view switch', async () => {
    const { store } = await fixture()
    const html = render(store, 'requirements', 'feedback'); const navigation = nav(html)
    // 两级页签：项目分区（一级）+ 当前分区页面（二级）。
    expect(navigation.match(/role="tablist"/g)).toHaveLength(2)
    expect(navigation).not.toContain('需求台账')
    expect(html).toContain('<h1>问题</h1>')
    expect(render(store, 'requirements', 'requirements')).toContain('<h1>需求</h1>')
  })
  it('renders the agent records domain as a single page without project switching', async () => {
    const { store } = await fixture(); const html = render(store, 'agents')
    // 运行中心只有「运行中心 / 执行记录」两个页签，不显示项目选择器。
    expect(nav(html)).toContain('执行记录')
    expect(html).not.toContain('aria-label="当前项目"')
    expect(html).toContain('Agent 任务')
    expect(html).not.toContain('最近对话')
    expect(render(store, 'agents')).not.toContain('当前工作区尚无可用项目')
    // 该页不占侧栏位次，页头入口标出当前所在位置。
    expect(html).toContain('aria-current="page"')
  })
  it('renders the project config domain without project or environment controls', async () => {
    const { store } = await fixture(); const html = render(store, 'config')
    // 设置与治理域有自己的三个页签，但不显示项目/环境选择器。
    expect(nav(html)).toContain('项目配置')
    expect(nav(html)).toContain('迁移与对账')
    expect(html).not.toContain('aria-label="当前项目"')
    expect(html).not.toContain('aria-label="当前测试环境"')
    expect(html).toContain('项目默认设置')
    expect(html).toContain('项目列表')
    // 配置入口统一收敛到「项目配置」页：宿主连接设置与存量项目迁移都在这一页。
    expect(html).toContain('项目数据与 Python 解释器')
    expect(html).toContain('项目数据目录')
    expect(html).toContain('Python 解释器')
    expect(html).toContain('项目目录迁移')
    expect(html).not.toContain('DSH 设置')
  })
  it('offers project creation and project settings from the cockpit header', async () => {
    const { store } = await fixture(); const html = render(store, 'cockpit')
    // 驾驶舱原先没有任何项目动作入口，用户只能记住侧栏「项目配置」。
    expect(html).toContain('我的工作')
    expect(html).toContain('新建 / 接入项目')
    expect(html).toContain('项目设置')
  })
  it('returns to the cockpit from the pages that have no sidebar entry', async () => {
    const { store } = await fixture()
    // 「Agent 执行记录」「项目配置」只由页头进入，没有侧栏位次，进页后必须能一键回到驾驶舱。
    for (const page of ['agents', 'config'] as const) expect(render(store, page)).toContain('aria-label="返回驾驶舱"')
    expect(render(store, 'cockpit')).not.toContain('aria-label="返回驾驶舱"')
    expect(render(store, 'requirements')).not.toContain('aria-label="返回驾驶舱"')
  })
  it('opens the project dialog from the pages that have no project context', async () => {
    // 驾驶舱与项目配置都没有项目上下文导航，弹层原先只挂在项目选择器里，点入口只会改状态、不出现弹窗。
    const { store } = await fixture()
    store.openProjectInit()
    for (const page of ['cockpit', 'config'] as const) {
      const html = render(store, page)
      expect(html).toContain('twb-project-dialog')
      expect(html).toContain('aria-label="新建 / 接入项目"')
    }
    store.closeProjectDialog()
    expect(render(store, 'cockpit')).not.toContain('twb-project-dialog')
  })
  it('keeps every header action inside one right-hand cluster', async () => {
    const { store } = await fixture(); const page = header(render(store, 'requirements'))
    // 左簇只装标题、右簇装全部动作：动作不再各自成一个 flex 子项被 space-between 摊到页头中部。
    expect(page.match(/twb-header-lead/g)).toHaveLength(1)
    expect(page.match(/twb-header-actions/g)).toHaveLength(1)
    expect(page.indexOf('twb-header-lead')).toBeLessThan(page.indexOf('twb-header-actions'))
    // 动作区内先就地动作「刷新」，再用分隔线分开工作区级的两个入口。
    ordered(page, ['刷新', 'twb-header-divider', 'Agent 执行记录', '项目配置'])
    expect(page).toContain('aria-hidden="true"')
  })
  it('keeps the workspace back button inside the right-hand action cluster', async () => {
    const { store } = await fixture()
    // 「返回驾驶舱」原先占页头最左，抢了标题的位置；它属于动作区，和它要回去的那两个入口同组。
    for (const page of ['agents', 'config'] as const) {
      const html = header(render(store, page))
      const lead = html.slice(html.indexOf('twb-header-lead'), html.indexOf('twb-header-actions'))
      const actions = html.slice(html.indexOf('twb-header-actions'))
      expect(lead).not.toContain('返回驾驶舱')
      expect(actions).toContain('返回驾驶舱')
      ordered(actions, ['返回驾驶舱', 'twb-header-divider', 'Agent 执行记录', '项目配置'])
    }
  })
  it('drops the header refresh button on the pages that provide their own actions', async () => {
    const { store } = await fixture()
    // 「刷新」是页级动作：只有带资产快照的页面需要它，Agent 执行记录与项目配置各自提供所需操作。
    expect(header(render(store, 'cockpit'))).toContain('刷新')
    expect(header(render(store, 'requirements'))).toContain('刷新')
    for (const page of ['agents', 'config'] as const) expect(header(render(store, page))).not.toContain('刷新')
  })
  it('switches and removes every project from the config project list', async () => {
    const { store } = await fixture(); const html = render(store, 'config')
    expect(html).toContain('<th>操作</th>')
    // 当前项目按 WCAG 2.5.3 让可访问名包含可见文本「当前项目」；其他项目才是「切换到 <名称>」。
    expect(html).toContain('aria-label="当前项目 示例"')
    expect(html).toContain('aria-label="移除 示例"')
    // 当前项目不再给「切换」，避免点了没有反应。
    expect(html).toContain('当前项目')
  })
  it('switches the whole project to needing no development on the config page', async () => {
    const { store } = await fixture()
    const view = (development: 'required' | 'none'): ProjectView => ({ project: { id: 'demo', name: '示例', path: 'C:/workspace/demo' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json', development, revision: 'manifest-1' })
    const page = (development: 'required' | 'none') => renderToStaticMarkup(React.createElement(ProjectConfig, { store, state: { ...store.getSnapshot(), project: view(development) }, navigate: () => {}, onAgent: () => {}, form: fakeForm() }))
    const on = page('required')
    expect(on).toContain('aria-label="研发模式"')
    expect(on).toContain('aria-label="项目研发模式"')
    expect(on).toContain('<option value="required" selected="">需要开发</option>')
    expect(on).toContain('<option value="none">不需要开发</option>')
    // 选项收敛为短标签，两个选项的后果合并进一条说明行，不再把整句塞进下拉框。
    // 文案以 docs/modules/workbench.md「研发模式选项标签收敛」为准：需求基线后先落技术方案，再进入功能用例。
    expect(on).toContain('需要开发：需求基线后先落技术方案，再进入功能用例；不需要开发：直接做功能用例。')
    // 值没变就说明已经生效，避免同值重复提交。
    expect(on).toContain('已生效')
    // 关掉之后页面反映当前状态，仍可切回需要开发。
    expect(page('none')).toContain('<option value="none" selected=""')
  })
  it('warns on the config page when the project conventions are not initialised', async () => {
    const { store } = await fixture()
    const base: ProjectView = { project: { id: 'demo', name: '示例', path: 'C:/workspace/demo' }, environments: [], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json', development: 'required', revision: 'manifest-1' }
    const page = (project: ProjectView) => renderToStaticMarkup(React.createElement(ProjectConfig, { store, state: { ...store.getSnapshot(), project }, navigate: () => {}, onAgent: () => {}, form: fakeForm() }))
    const missing = page({ ...base, conventions: { ok: false, present: ['README.md'], missing: ['AGENTS.md', 'docs/产品文档模板.md'], checked: ['README.md', 'AGENTS.md', 'docs/产品文档模板.md'] } })
    expect(missing).toContain('项目约定未初始化')
    expect(missing).toContain('AGENTS.md')
    expect(missing).toContain('docs/产品文档模板.md')
    expect(missing).toContain('该项目尚未启用项目约定（不影响工作台内使用）')
    // 齐备（ok=true）或后端还没投影该字段时不渲染提示卡，既有布局与文案保持不变。
    const ready = page({ ...base, conventions: { ok: true, present: ['README.md', 'AGENTS.md', 'docs/产品文档模板.md'], missing: [], checked: ['README.md', 'AGENTS.md', 'docs/产品文档模板.md'] } })
    expect(ready).not.toContain('项目约定未初始化')
    const absent = page(base)
    expect(absent).not.toContain('项目约定未初始化')
    expect(absent).toContain('研发模式')
  })
  it('keeps the DSH global settings free of a workbench section', async () => {
    // 回归守卫：插件不再注册 settings.section，配置只走侧栏「项目配置」。
    const source = await import('node:fs/promises').then(fs => fs.readFile(new URL('../../src/client/index.ts', import.meta.url), 'utf8'))
    expect(source).not.toContain('settings.section')
  })
  it('keeps legacy panel keys addressable so saved links keep working', async () => {
    const { store } = await fixture()
    expect(legacyTarget('dev-workbench')).toMatchObject({ domain: 'home', section: 'home' })
    expect(legacyTarget('dev-workbench-dev')).toMatchObject({ domain: 'projects', section: 'proposals' })
    // 'dev-workbench-requirements' 已成为需求域 key，不再走别名。
    expect(legacyTarget('dev-workbench-requirements')).toBeUndefined()
    expect(legacyTarget('dev-workbench-environments')).toMatchObject({ domain: 'projects', section: 'analysis', openEnvironment: true })
    expect(new Set(legacyPanels.map(panel => panel.key)).size).toBe(legacyPanels.length)
    expect(legacyPanels.every(panel => domainDefinition(panel.domain).sections.some(section => section.id === panel.section))).toBe(true)
    expect(render(store, 'testing', 'analysis')).toContain('环境与配置检查')
  })
  it('offers apply for structured plan edits and enables execution after re-freezing', async () => {
    const git = { isRepository: false, dirty: null, branch: '' }
    const draft: ProjectInitDraft = {
      mode: 'unified', projectId: 'new-project', name: '新项目',
      projectRoot: 'C:/workspace/new-project', assetsDir: 'C:/workspace/new-project/workspace',
      projectRootRelative: 'new-project', assetsDirRelative: 'new-project/workspace',
      acquisition: 'empty', workspaceGit: 'init', projectGit: 'init', remoteUrl: '', branch: '',
      localCodePath: '', sourceRepo: 'code',
      requirementDraft: { title: '初始化订单服务', description: '建立项目骨架', moduleId: 'order', acceptance: '项目可以通过工作台打开' },
      verification: [], existingManifest: false, manifestPath: '', sourcePath: '', publishStrategy: 'publish', expectedRevision: 'workspace-1',
    }
    const plan: ProjectInitPlan = {
      schemaVersion: 1, initId: 'init-1', expectedRevision: 'workspace-1', planDigest: 'digest-1', createdAt: '',
      draft,
      detected: { sourcePath: '', sourceExists: false, sourceIsDirectory: false, manifestPath: '', existingProjectId: '', existingProjectRoot: '', existingAssetsDir: '', hasCode: false, hasWorkspace: false, projectGit: git, assetsGit: git, workspaceGit: git },
      actions: { create: [], clone: '', preserve: [], never: [] }, warnings: [], blockingIssues: [],
    }
    let prepared = false
    const appliedDraft: ProjectInitDraft = { ...draft, name: '本地项目名', requirementDraft: { ...draft.requirementDraft, title: '本地需求标题' } }
    const appliedPlan: ProjectInitPlan = { ...plan, planDigest: 'digest-2', draft: appliedDraft }
    const prepareProjectInit = vi.fn(() => {
      prepared = true
      return ok({
        initId: 'init-1', planDigest: 'digest-2', expectedRevision: 'workspace-1', plan: appliedPlan,
        draft: appliedDraft, detected: appliedPlan.detected, warnings: [], blockingIssues: [],
        mode: 'unified' as const, projectId: 'new-project', state: 'prepared',
      })
    })
    const executeProjectInit = vi.fn()
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', revision: 'workspace-1', projects: [] }),
      getProjectInitStatus: () => ok({ initId: 'init-1', state: 'prepared', stage: 'prepared', stages: [], plan: prepared ? appliedPlan : plan, planDigest: prepared ? 'digest-2' : 'digest-1', expectedRevision: 'workspace-1', updatedAt: '', error: '', cancelRequested: false }),
      prepareProjectInit,
      executeProjectInit,
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    store.startProjectInitSession({ initId: 'init-1', sessionId: 'session-1', workspaceRoot: 'C:/workspace', source: 'unified', brief: '新建项目', path: '', remoteUrl: '', branch: '', assetsDir: draft.assetsDir })
    await store.refreshProjectInit('init-1')
    store.editProjectInitPlan('init-1', { name: '本地项目名', requirementDraft: { title: '本地需求标题' } })
    let html = renderToStaticMarkup(React.createElement(ProjectInitPanel, { store, services: {} as AgentServices }))
    expect(html).toContain('aria-label="初始化项目名称"')
    expect(html).toContain('value="本地项目名"')
    // 初始化不写业务需求（规格 workbench.md:304）：面板不再提供「首条需求草稿」编辑区，草稿里的需求标题不渲染。
    expect(html).not.toContain('value="本地需求标题"')
    expect(html).not.toContain('twb-init-requirement-head')
    expect(html).not.toContain('twb-init-requirement-fields')
    expect(html).toContain('有未应用的修改')
    expect(html).toContain('应用修改')
    expect(html).toContain('还原方案值')
    expect(html).toMatch(/<button[^>]*aria-label="确认并初始化"[^>]*disabled=""/)
    expect(html).toContain('请先点击')
    expect(prepareProjectInit).not.toHaveBeenCalled()
    expect(executeProjectInit).not.toHaveBeenCalled()

    expect(await store.applyProjectInitPlanEdits('init-1')).toBe(true)
    expect(prepareProjectInit).toHaveBeenCalledTimes(1)
    html = renderToStaticMarkup(React.createElement(ProjectInitPanel, { store, services: {} as AgentServices }))
    expect(html).not.toContain('有未应用的修改')
    expect(html).not.toContain('应用修改')
    expect(html).not.toMatch(/<button[^>]*aria-label="确认并初始化"[^>]*disabled=""/)
  })
  it('keeps guided project initialization available without an existing project', async () => {
    const store = new WorkbenchStore({ workspace: () => ok({ configured: true, workspaceRoot: 'C:/empty', projects: [], message: '' }) } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    const html = render(store, 'requirements', 'requirements')
    expect(nav(html)).toContain('新建 / 接入项目')
    expect(nav(html)).toContain('初始化第一个项目')
    expect(html).toContain('当前还没有项目')
    expect(html).toContain('新建或接入项目后，即可开始管理文档、需求、测试和开发任务')
  })
  it('routes an unconfigured workspace to connection settings before project creation', async () => {
    const store = new WorkbenchStore({ workspace: () => ok({ configured: false, workspaceRoot: '', projects: [], message: '请选择资产工作区' }) } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    const html = render(store, 'requirements', 'requirements')
    expect(nav(html)).toContain('去配置')
    expect(html).toContain('尚未配置项目数据')
    expect(html).toContain('请先选择项目数据目录并检查 Python 解释器')
    expect(html).toContain('初始化第一个项目')
  })
})
