import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ModuleProps } from '../../src/client/ui.js'
import type { AssetView, AutomationView, CollaborationView, DocumentList } from '../../src/shared/api.js'
import { ProjectAssets } from '../../src/client/modules/ProjectAssets.js'
import { collaborationRepoLabel, ProjectLifecycle } from '../../src/client/modules/ProjectLifecycle.js'
import { ProjectOnboarding, onboardingSteps } from '../../src/client/modules/ProjectOnboarding.js'
import { Home } from '../../src/client/modules/Home.js'
import { ProjectWork } from '../../src/client/modules/ProjectWork.js'
import { WorkEntry } from '../../src/client/modules/WorkEntry.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'

function assets(): AssetView {
  return {
    projectId: 'demo', generatedAt: '2026-01-01T00:00:00Z',
    modules: [{ id: '订单', name: '订单模块', requirements: 1, requirementsTotal: 2, draftRequirements: 1, functionalCases: 1 }],
    requirements: [
      { id: 'R-1', title: '下单', module: '订单', status: 'active', risk: 'high' },
      { id: 'R-2', title: '取消', module: '订单', status: 'draft', risk: 'low' },
    ],
    functionalCases: [{ caseId: 'C-1', title: '下单成功', module: '订单', priority: 'P0', reviewed: false, requirementIds: [] }],
    defects: [{ id: 'D-1', title: '重复下单', module: '订单', severity: 'high', status: 'open', caseIds: ['C-1'], regressionCaseIds: [] }],
    proposals: [{ id: 'PROP-1', title: '下单改造', module: '订单', kind: 'iterate', status: 'draft', linkedRequirementIds: ['R-1'] }],
    feedback: [],
    changes: [{ date: '2026-01-02', requirementId: 'R-1', actor: '张三', action: '创建', from: 'draft', to: 'active', summary: '', source: '' }],
    productDocs: {
      available: true, errors: [], warnings: [],
      modules: [{ moduleId: '订单', name: '订单模块', state: 'ok', uncoveredRequirements: [] }],
      summary: { modules: 1, ok: 1, draft: 0, stale: 0, missing: 0, invalid: 0 },
    },
    summary: {
      requirements: 2, coveredRequirements: 1, acceptanceCriteria: 2, coveredAcceptanceCriteria: 1,
      highRiskUncovered: 1, functionalCases: 1, automationCases: 0, implementedCases: 0, openDefects: 1,
      pendingReviews: 1, apiDefinitions: 0, apiCases: 0, businessScenarios: 0, testPlans: 0,
      defects: 1, openFeedback: 0, openProposals: 1,
    },
    errors: [], warnings: [],
  } as unknown as AssetView
}

function documents(): DocumentList {
  return {
    projectId: 'demo', roots: ['docs'], errors: [], warnings: [],
    documents: [{ path: 'docs/订单/README.md', title: '订单说明', module: '订单', bytes: 10, mtime: '2026-01-01' }],
  } as unknown as DocumentList
}

function automation(): AutomationView {
  return {
    projectId: 'demo', revision: '1', errors: [], warnings: [],
    apis: [{ id: 'API-1', method: 'POST', path: '/orders', module: '订单' }],
    apiCases: [], scenarios: [],
  } as unknown as AutomationView
}

function state(): ModuleProps['state'] {
  return {
    workspace: { configured: true, workspaceRoot: 'C:/ws', projects: [{ id: 'demo', name: '示例', path: 'C:/demo', projectRoot: 'C:/demo' }] } as ModuleProps['state']['workspace'],
    project: {
      project: { id: 'demo', name: '示例', path: 'C:/demo', projectRoot: 'C:/demo' },
      environments: [], cases: [], defaultEnv: '', defaultSuite: '', defaultLevel: '', defaultReport: 'json',
      conventions: { ok: true, present: [], missing: [], checked: [] },
    } as ModuleProps['state']['project'],
    filters: { projectId: 'demo', env: '' } as ModuleProps['state']['filters'],
    assets: assets(), documents: documents(), automation: automation(),
    tasks: [], loading: [], sections: {} as ModuleProps['state']['sections'],
  } as unknown as ModuleProps['state']
}

function store(): ModuleProps['store'] {
  const snapshot = state()
  return {
    getSnapshot: () => snapshot,
    viewFilter: () => ({ query: '', module: '', status: '', priority: '' }),
    setViewFilter: vi.fn(),
    loadAssets: vi.fn(async () => undefined),
    loadDocuments: vi.fn(async () => undefined),
    loadAutomation: vi.fn(async () => undefined),
    loadTasks: vi.fn(async () => undefined),
    setCaseTab: vi.fn(),
    setAutomationTab: vi.fn(),
    selectProject: vi.fn(async () => undefined),
    openProjectInit: vi.fn(),
    fail: vi.fn(),
    notify: vi.fn(),
  } as unknown as ModuleProps['store']
}

const noop = (): void => undefined

describe('project lifecycle view', () => {
  it('shows the product history surface instead of a role-specific workbench', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { store: store(), state: state(), navigate: noop }))
    for (const text of ['产品生命线', '当前阶段与下一步', '阶段判定依据', '当前项目数据统计', '从这里开始工作', '风险与待处理', '最近变更', '项目内容']) expect(html).toContain(text)
    expect(html).toContain('需求与产品设计')
    expect(html).toContain('R-1')
    // 「业务背景」是项目前提，不单列为阶段门。
    expect(html).toContain('业务背景是项目的既定前提')
  })

  it('renders unknown metrics as unavailable instead of zero when the snapshot is missing', () => {
    const empty = { ...state(), assets: undefined, documents: undefined } as ModuleProps['state']
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, { store: store(), state: empty, navigate: noop }))
    expect(html).toContain('暂不可用')
    expect(html).not.toContain('>0</')
  })

  it('renders the read-only collaboration baseline from the project view', () => {
    const base = state()
    const collaboration: CollaborationView = {
      available: true, mode: 'git', baselineBranch: 'master', integrationBranch: 'dev', reason: '', errors: [],
      repos: [{
        repoRoot: 'C:/demo', kinds: ['assets', 'code'], branch: 'work/demo', baseline: 'master', head: 'abc1234',
        dirty: true, changedCount: 2, changed: ['docs/a.md', 'code/b.ts'], ahead: 1, behind: 2, merged: false,
        remote: 'https://github.com/acme/demo.git', error: '',
      }],
    }
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, {
      store: store(), state: { ...base, project: { ...base.project!, collaboration } }, navigate: noop,
    }))
    for (const text of ['协作基线', '资产与代码仓库', 'work/demo', 'master', '未提交 2 个文件', '领先 1', '落后 2', '只读 Git 状态', 'github.com/acme/demo', '推送分支', '创建 PR', 'PR 状态', '同步基线']) expect(html).toContain(text)
    expect(html).not.toContain('secret')
  })

  it('labels separate repositories and hides the collaboration card in local mode', () => {
    expect(collaborationRepoLabel(['assets'])).toBe('资产仓库')
    expect(collaborationRepoLabel(['code'])).toBe('代码仓库')
    expect(collaborationRepoLabel(['assets', 'code'])).toBe('资产与代码仓库')
    const base = state()
    const html = renderToStaticMarkup(React.createElement(ProjectLifecycle, {
      store: store(), state: { ...base, project: { ...base.project!, collaboration: { available: false, mode: 'local', reason: '未配置', repos: [], errors: [] } } }, navigate: noop,
    }))
    expect(html).not.toContain('协作基线')
  })

  it('offers a three-role onboarding entry and derives steps from real assets', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectOnboarding, { state: state(), navigate: noop }))
    for (const text of ['接手向导', '我是产品', '我是测试', '我是开发', '先选择你的角色']) expect(html).toContain(text)
    expect(onboardingSteps('product', {
      productDocs: state().assets!.productDocs,
      requirements: state().assets!.requirements,
      pendingFunctionalReviews: 1,
      functionalCases: 1,
      proposalCount: 0,
    }).map(step => step.state)).toEqual(['done', 'todo'])
    expect(onboardingSteps('test', {
      productDocs: state().assets!.productDocs,
      requirements: state().assets!.requirements,
      pendingFunctionalReviews: 1,
      functionalCases: 1,
      proposalCount: 0,
    }).map(step => step.page)).toEqual(['requirements', 'docs', 'requirements', 'cases', 'execution'])
  })
})

describe('project assets view', () => {
  it('shows the module matrix, relation anchor and relation gaps from existing fields', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectAssets, { store: store(), state: state(), navigate: noop }))
    for (const text of ['资产概览', '模块矩阵', '关系视图', '关联缺口', '项目文档', '订单', 'R-2', '取消']) expect(html).toContain(text)
    expect(html).toContain('aria-label="关系锚点"')
    // 缺口来自既有字段：R-2 没有用例、C-1 没有来源需求。
    expect(html).toContain('需求没有功能用例')
    expect(html).toContain('功能用例未关联需求')
    // 产品文档状态与产品文档页同一套口径（api.ts:194）：ok 是「机检通过」，不是「已确认」。
    expect(html).toContain('机检通过')
    expect(html).not.toContain('已确认')
    // 矩阵单元格与「项目文档」徽标都走同一个标签函数。
    expect((html.match(/机检通过/g) ?? []).length).toBeGreaterThanOrEqual(2)
    // 需求列显示全部需求，并显式拆出基线/草稿；未关联需求必须可见。
    expect(html).toContain('基线 1 · 草稿 1')
    expect(html).toContain('未关联需求 1')
  })

  it('degrades to a load placeholder when no snapshot is available', () => {
    const empty = { ...state(), assets: undefined, documents: undefined, automation: undefined } as ModuleProps['state']
    const html = renderToStaticMarkup(React.createElement(ProjectAssets, { store: store(), state: empty, navigate: noop }))
    // 未知不等于 0：没有快照时计数显示「待确认」，也不给关系锚点。
    expect(html).toContain('待确认')
    expect(html).toContain('资产快照暂不可用')
    expect(html).not.toContain('关系锚点')
  })
})

describe('project work view', () => {
  it('shows the project ticket panel without a second work composer', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectWork, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services: {}, projectId: 'demo' }))
    for (const text of ['示例 · 任务单', '最近执行记录', '结果去哪']) expect(html).toContain(text)
    // 正式工作入口只在 WorkEntry 的 Home 创建器里；项目辅助区不再出现第二套输入。
    expect(html).not.toContain('开始一次工作')
    expect(html).not.toContain('系统不问你是什么角色')
    expect(html).not.toContain('需求与产品设计')
  })

  it('explains the missing task service instead of breaking the page', () => {
    const html = renderToStaticMarkup(React.createElement(ProjectWork, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services: {}, projectId: 'demo' }))
    expect(html).toContain('未安装智能任务编排插件')
    expect(html).toContain('还没有执行记录')
  })

  it('opens the project board from the first open ticket and disables the action without one', () => {
    const open = vi.fn().mockResolvedValue(undefined)
    const services = {
      superagentProject: {
        list: vi.fn().mockResolvedValue([
          { ticketId: 'SA-1', title: '待推进任务', status: 'READY', stage: 'requirements', updatedAt: '', open: true, statusLabel: '待推进', stageLabel: '需求', taskTypeLabel: '需求', artifacts: [] },
          { ticketId: 'SA-2', title: '已完成任务', status: 'DONE', stage: 'delivery', updatedAt: '', open: false, statusLabel: '已完成', stageLabel: '交付', taskTypeLabel: '交付', artifacts: [] },
        ]),
        open,
        workflow: vi.fn().mockResolvedValue([]),
      },
    } as unknown as ModuleProps['services']
    const html = renderToStaticMarkup(React.createElement(ProjectWork, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services, projectId: 'demo' }))
    expect(html).toContain('打开项目看板')
    // SSR 首帧任务单尚未读回：按钮应禁用并说明正在读取，而不是先给一个可点击的空动作。
    expect(html).toMatch(/disabled="" title="正在读取任务单"/)
    const missing = renderToStaticMarkup(React.createElement(ProjectWork, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services: { superagentProject: { list: vi.fn().mockResolvedValue([]), open, workflow: vi.fn().mockResolvedValue([]) } } as unknown as ModuleProps['services'], projectId: 'demo' }))
    expect(missing).toContain('打开项目看板')
    expect(missing).toMatch(/disabled="" title="正在读取任务单"/)
  })

  it('renders the six quick-start intents in the single work composer', () => {
    const html = renderToStaticMarkup(React.createElement(Home, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services: {}, projectId: '', onProjectChange: noop }))
    expect(html.match(/class="twb-home-intent"/g)?.length).toBe(6)
    for (const text of ['修 Bug', '想法调研成需求', '需求到交付', '只分析问题', '测试设计与执行', '代码变更分析']) expect(html).toContain(text)
    expect(html).toContain('交给主控安排')
  })
})


it('shows the actual goal, prerequisite boundary and all expected deliverables on each available home scenario', () => {
  const entries = scenarioRegistry.list()
  const composition = { available: true, phase: 'idle', view: { projectId: 'demo', enabled: entries.map(entry => entry.id) } } as unknown as NonNullable<React.ComponentProps<typeof WorkEntry>['composition']>
  const html = renderToStaticMarkup(React.createElement(WorkEntry, { store: store(), state: state(), navigate: noop, onAgent: vi.fn(), services: {}, composition }))
  const sceneCards = html.match(/<button[^>]*class="twb-home-intent"[^>]*>[\s\S]*?<\/button>/g) ?? []
  for (const entry of entries) {
    const card = sceneCards.find(item => item.includes('<strong>'+entry.label+'</strong>'))
    expect(card, entry.id).toBeTruthy()
    expect(card, entry.id).toContain(entry.launch?.title)
    expect(card, entry.id).toContain(entry.launch?.boundary)
    for (const deliverable of entry.launch?.expected ?? []) expect(card, entry.id).toContain(deliverable)
  }
})
