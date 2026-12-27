import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { errorText } from '../../src/client/api.js'
import { Automation } from '../../src/client/modules/Automation.js'
import { Defects } from '../../src/client/modules/Defects.js'
import { Execution } from '../../src/client/modules/Execution.js'
import { filterFunctionalCases, resultEvidence } from '../../src/client/projections.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { FunctionalCase } from '../../src/shared/api.js'

const functionalCase = (patch: Partial<FunctionalCase> & Pick<FunctionalCase, 'caseId'>): FunctionalCase => ({
  caseId: patch.caseId, title: patch.caseId, module: 'auth', suite: 'api', priority: 'P1',
  preconditions: '', steps: '', expected: '', stage: '', status: '未执行', source: '', implemented: false, ...patch,
})

describe('test domain fixes', () => {
  // 系统测试 TP-09：评审状态与 CSV 实际状态（执行状态）是两个维度，各走各的筛选项。
  it('filters functional cases by review state and execution state as separate dimensions', () => {
    const items = [
      functionalCase({ caseId: 'C-reviewed', reviewed: true, status: '未执行' }),
      functionalCase({ caseId: 'C-pending', reviewed: false, status: '未执行' }),
      functionalCase({ caseId: 'C-executed', reviewed: true, status: '已执行' }),
    ]
    const base = { query: '', module: '', status: '', priority: '' }
    expect(filterFunctionalCases(items, base, '').map(item => item.caseId)).toEqual(['C-reviewed', 'C-pending', 'C-executed'])
    expect(filterFunctionalCases(items, { ...base, status: 'pending-review' }, '').map(item => item.caseId)).toEqual(['C-pending'])
    expect(filterFunctionalCases(items, { ...base, status: 'reviewed' }, '').map(item => item.caseId)).toEqual(['C-reviewed', 'C-executed'])
    expect(filterFunctionalCases(items, base, '未执行').map(item => item.caseId)).toEqual(['C-reviewed', 'C-pending'])
    expect(filterFunctionalCases(items, { ...base, status: 'reviewed' }, '未执行').map(item => item.caseId)).toEqual(['C-reviewed'])
    expect(filterFunctionalCases(items, { ...base, query: 'C-pending' }, '').map(item => item.caseId)).toEqual(['C-pending'])
  })
  // 系统测试 TP-11：setup/门禁阶段报错、实际未执行的实例标记 executed=false，页面据此显示「未执行」而不是 0.000s。
  it('marks unevaluated instances as not executed instead of zero duration', () => {
    const text = JSON.stringify({
      summary: { selected: 2, executed: 0, error: 1 },
      cases: [
        { case_id: 'E2E_CASE_PING', nodeid: 'automation/api-cases.yaml::E2E_CASE_PING', name: '探活', status: 'error', error: 'env-check 门禁失败', duration: null, executed: false },
        { case_id: 'C-ran', nodeid: 'tests.py::test_ran', name: '实际执行', status: 'fail', error: 'expected 200 got 500', duration: 0.236 },
      ],
    })
    const evidence = resultEvidence(text)
    expect(evidence.cases[0]).toMatchObject({ caseId: 'E2E_CASE_PING', status: 'error', executed: false, duration: 0 })
    // 历史归档没有 executed 字段时按已执行处理，保持既有展示。
    expect(evidence.cases[1]).toMatchObject({ caseId: 'C-ran', executed: true, duration: 0.236 })
  })
  // 系统测试 TP-12：运行结论里的英文门禁原文在渲染前本地化。
  it('localizes the runtime quality-gate sentence before rendering', () => {
    expect(errorText('Run did not pass execution and quality gates (exit 2)')).toBe('运行未通过执行与质量门禁（退出码 2）。')
  })
})
describe('desktop execution and defect page states', () => {
  const filter = { query: '', module: '', status: '', priority: '' }
  const store = { viewFilter: () => filter, collectionCurrent: () => false, api: {} }
  const base = {
    store, navigate: () => {}, onAgent: () => {},
    state: { loading: [], selected: [], selection: 'selected', filters: { projectId: 'demo', env: 'test', suite: 'api', level: 'all', report: 'json' }, logs: { text: '' } },
  }
  it('puts the only run action before detailed filters and keeps the uncollected reason', () => {
    const html = renderToStaticMarkup(React.createElement(Execution, base as unknown as ModuleProps))
    expect(html.match(/开始运行/g)).toHaveLength(1)
    expect(html.indexOf('开始运行')).toBeLessThan(html.indexOf('执行范围'))
    expect(html).toContain('环境：test · 未收集')
    expect(html).not.toContain('twb-primary twb-start')
    expect(html).toContain('先收集当前环境与筛选范围')
  })
  it('does not present an unhealthy or stale environment as ready to run', () => {
    const health = { projectId: 'demo', env: 'test', envRevision: 'rev', checkedAt: '2026-12-25T15:18:40Z', durationMs: 100, stale: false, passed: false, checks: [{ id: 'main-http', required: true, status: 'fail' }] }
    const render = (environmentHealth: unknown, loading: string[] = []) => renderToStaticMarkup(React.createElement(Execution, {
      ...base, store: { ...store, collectionCurrent: () => true },
      state: { ...base.state, loading, project: { project: { name: 'demo' } }, selected: ['test.py::test_add'], environmentHealth, collection: { key: 'one', elapsedMs: 100, request: { env: 'test', suite: 'api' }, value: { items: [{ title: 'test_add', nodeid: 'test.py::test_add', priority: 'P0', file: 'test.py', suite: 'api' }], errors: [] } } },
    } as unknown as ModuleProps))
    const failed = render(health)
    expect(failed).toContain('环境异常，重新检测通过后才会启动运行。')
    expect(failed).toContain('核对运行范围')
    expect(failed).not.toContain('确认运行')
    expect(failed).not.toContain('参数已准备，可以预览命令或开始运行。')
    const stale = render({ ...health, passed: true, stale: true, checks: [] })
    expect(stale).toContain('环境检测已过期')
    expect(stale).not.toContain('环境正常 ·')
    expect(render({ ...health, env: 'other' })).toContain('环境未检测，启动前会自动检测')
    const checking = render(undefined, ['environment-health'])
    expect(checking).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*<svg[\s\S]*?正在检测环境…/)
    expect(checking).not.toContain('参数已准备，可以预览命令或开始运行。')
  })
  it('separates a successfully loaded empty defect ledger from read failures', () => {
    const view = (errors: string[], assets = true) => renderToStaticMarkup(React.createElement(Defects, {
      ...base, state: { ...base.state, assets: assets ? { defects: [], modules: [], errors } : undefined },
    } as unknown as ModuleProps))
    expect(view([])).toContain('尚未登记缺陷')
    expect(view([])).not.toContain('>登记缺陷</button>')
    expect(view([])).toContain('登记第一条缺陷')
    expect(view(['defects.yaml: invalid YAML'])).toContain('缺陷记录未能读取')
    expect(view([], false)).toContain('重新读取')
    expect(view(['unrelated requirements.yaml'])).toContain('尚未登记缺陷')
  })
})

describe('接口与场景分区', () => {
  const automation = {
    revision: 'r1', errors: [], warnings: [],
    apis: [{ id: 'API-1', name: '创建订单', module: 'order', method: 'POST', path: '/orders', requestSchemaJson: '{}', responseSchemaJson: '{}', source: 'manual', deprecated: false }],
    apiCases: [{ caseId: 'API-CASE-1', title: '创建订单成功', module: 'order', apiId: 'API-1', priority: 'P1', requirementIds: [], functionalCaseIds: [], inputJson: '{}', assertionsJson: '[]', reviewed: true, enabled: true }],
    scenarios: [{ caseId: 'SC-1', title: '下单并核对', module: 'order', priority: 'P1', requirementIds: [], functionalCaseIds: [], steps: [{ id: 'step-1', apiId: 'API-1', inputJson: '{}', extractsJson: '{}', assertionsJson: '[]' }], cleanupSteps: [], variablesJson: '{}', reviewed: true, enabled: true }],
  }
  const render = (automationTab: 'api' | 'scenario'): string => {
    const store = {
      loadAutomation: () => Promise.resolve(), editorDraft: () => undefined, saveEditorDraft: () => {}, clearEditorDraft: () => {},
      viewFilter: () => ({ query: '', module: '', status: '', priority: '' }), setViewFilter: () => {}, saveAutomation: () => Promise.resolve(true),
      fail: () => {}, notify: () => {}, clearOpenApiPreview: () => {}, importOpenApi: () => Promise.resolve(), setAutomationTab: () => {},
    }
    const state = { automationTab, automation, loading: [], filters: { projectId: 'demo', env: 'selftest' } }
    const props = { store, state, navigate: () => {}, onAgent: () => {} }
    return renderToStaticMarkup(React.createElement(Automation, props as unknown as ModuleProps))
  }
  // 系统测试 TP-02：规格要求「自动化测试顶部为接口测试、业务测试」，业务场景分区与其「新建场景」入口必须可达。
  it('exposes the API/business partition switch and reaches the scenario partition', () => {
    const api = render('api')
    expect(api).toContain('role="tablist"')
    expect(api).toContain('aria-label="接口与业务测试分区"')
    expect(api).toContain('接口测试')
    expect(api).toContain('业务测试')
    expect(api).toContain('aria-controls="twb-automation-content"')
    expect(api).toContain('单接口用例')
    expect(api).toContain('创建订单成功')
    expect(api).not.toContain('新建场景')
    const business = render('scenario')
    expect(business).toContain('业务场景')
    expect(business).toContain('新建场景')
    expect(business).toContain('下单并核对')
    expect(business).not.toContain('新建接口')
  })
  // 系统测试 TP-08：tabpanel 必须由分区的 tablist 标注，不再出现无主 tabpanel 与空 tablist。
  it('labels the automation tabpanel with the active partition tab', () => {
    expect(render('api')).toContain('aria-labelledby="twb-automation-tab-api"')
    expect(render('scenario')).toContain('aria-labelledby="twb-automation-tab-scenario"')
  })
})
