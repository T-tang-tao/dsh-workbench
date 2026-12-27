import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiDefinition, DefectRow, FunctionalCase, ImpactAnalysis, ImpactMapping, ImpactMatch, ImpactView, ModuleRow, VersionTestPlan } from '../../src/shared/api.js'
import type { ModuleProps } from '../../src/client/ui.js'
import { AutomationEditor, apiIdConflict, revealEditorPanel } from '../../src/client/modules/Automation.js'
import { DefectForm, DefectItem, RegressionPicker } from '../../src/client/modules/Defects.js'
import { Analysis, REVIEW_SAVE_CONFIRM, lastCheckSummary, mappingEntryOf, mappingPatternWarning, mergeSuggestion, saveDraftNeedsReview, sourceDraftErrors } from '../../src/client/modules/Changes.js'

const store = {
  api: {} as ModuleProps['store']['api'],
  getSnapshot: () => ({ filters: { projectId: 'p1' } }),
  notify: () => {},
  fail: () => {},
  loading: [] as string[],
  configureSource: async () => true,
  clearEditorDraft: () => {},
} as unknown as ModuleProps['store']

const props = { store, state: { loading: [] }, navigate: () => {}, onAgent: () => {} } as unknown as ModuleProps

const defect = (patch: Partial<DefectRow> = {}): DefectRow => ({
  id: 'BUG-1', title: '登录失败', module: 'AUTH', severity: 'high', status: 'fixed',
  expected: '错误密码给出业务提示', actual: '显示内部堆栈', caseIds: ['login-fail'],
  regressionCaseIds: ['login-fail'], evidence: ['reports/failure.txt'], source: 'agent', requirementIds: ['AUTH-REQ-1'],
  ...patch,
})

const functionalCase = (patch: Partial<FunctionalCase> = {}): FunctionalCase => ({
  caseId: 'FUNC-1', title: '错误密码', module: 'AUTH', suite: 'auth', priority: 'P0',
  preconditions: '', steps: '', expected: '', stage: 'draft', status: 'draft', source: 'manual', implemented: false,
  ...patch,
})

const match = (patch: Partial<ImpactMatch> = {}): ImpactMatch => ({
  path: 'src/auth/**', moduleIds: ['AUTH'], requirementIds: ['AUTH-REQ-1'], caseIds: ['FUNC-1'], apiIds: ['API-1'],
  source: 'agent', rationale: '改动集中在认证模块', ...patch,
})

const analysis = (patch: Partial<ImpactAnalysis> = {}): ImpactAnalysis => ({
  id: 'AN-1', base: 'main', head: 'abc123', branch: 'main', createdAt: '2026-11-01T08:00:00Z', delayed: false,
  commits: [{ sha: 'abc123', subject: 'fix: auth' }], files: [{ path: 'src/auth/login.ts', status: 'M' }],
  matches: [], suggestions: [match()], unmapped: ['docs/readme.md'], summary: '认证模块受影响', status: 'complete',
  ...patch,
})

const impactView = (patch: Partial<ImpactView> = {}): ImpactView => ({
  projectId: 'p1', source: { url: 'https://git.example.com/team/project.git', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' },
  mappings: [], analyses: [analysis()], plans: [], cursor: 'cursor-abcdef123456', lastAttemptAt: '', lastSuccessAt: '', lastError: '', revision: 'r1', errors: [], warnings: [],
  ...patch,
})

const buttonTag = (html: string, label: string): string => {
  const found = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))
  return found ? found[0] : ''
}

describe('F617 defect creation and detail carry run, case and requirement links', () => {
  it('renders requirement, case and run links plus the saved regression selection', () => {
    const html = renderToStaticMarkup(React.createElement(DefectItem, { item: defect(), collecting: false, cases: [functionalCase()], store, onAgent: props.onAgent, onUpdateStatus: async () => true }))
    expect(html).toContain('关联需求：AUTH-REQ-1')
    expect(html).toContain('<h3>关联用例</h3><p>login-fail</p>')
    expect(html).toContain('关联运行：未关联')
    expect(html).toContain('login-fail（已选择 1 条回归用例）')
    expect(buttonTag(html, '准备精确回归')).not.toContain('disabled')
  })

  it('shows the discovered run when the projection provides it', () => {
    const linked = { ...defect(), discoveredIn: 'run-42' } as DefectRow
    const html = renderToStaticMarkup(React.createElement(DefectItem, { item: linked, collecting: false, cases: [functionalCase()], store, onAgent: props.onAgent, onUpdateStatus: async () => true }))
    expect(html).toContain('关联运行：run-42')
  })

  it('offers the three optional links in the creation dialog', () => {
    const html = renderToStaticMarkup(React.createElement(DefectForm, { modules: [{ id: 'AUTH', name: '认证' } as ModuleRow], onClose: () => {}, onSubmit: () => {} }))
    expect(html).toContain('关联运行编号（可选）')
    expect(html).toContain('关联功能用例编号（可选）')
    expect(html).toContain('关联需求编号（可选）')
  })
})

describe('F616 regression picker replaces the silent no-op button', () => {
  it('lists selectable functional cases with the current selection count', () => {
    const html = renderToStaticMarkup(React.createElement(RegressionPicker, { itemId: 'BUG-1', cases: [functionalCase(), functionalCase({ caseId: 'FUNC-2', title: '账号锁定' })], selected: ['FUNC-1'], onClose: () => {}, onConfirm: () => {} }))
    expect(html).toContain('为缺陷 BUG-1 选择回归用例')
    expect(html).toContain('错误密码')
    expect(html).toContain('账号锁定')
    expect(html).toContain('已选择 1 条回归用例')
    expect(html).toContain('确定选择')
  })

  it('disables opening the picker when the defect is closed or no functional case exists', () => {
    const closed = renderToStaticMarkup(React.createElement(DefectItem, { item: defect({ status: 'closed' }), collecting: false, cases: [functionalCase()], store, onAgent: props.onAgent, onUpdateStatus: async () => true }))
    expect(buttonTag(closed, '准备精确回归')).toContain('disabled')
    const empty = renderToStaticMarkup(React.createElement(DefectItem, { item: defect(), collecting: false, cases: [], store, onAgent: props.onAgent, onUpdateStatus: async () => true }))
    expect(buttonTag(empty, '准备精确回归')).toContain('disabled')
    expect(empty).toContain('当前项目没有可用的功能用例')
  })
})

describe('F611 duplicate API id is rejected before the ledger is overwritten', () => {
  const api = (patch: Partial<ApiDefinition> = {}): ApiDefinition => ({ id: 'API-1', name: '登录', module: 'AUTH', method: 'GET', path: '/login', requestSchemaJson: '{}', responseSchemaJson: '{}', source: 'manual', deprecated: false, ...patch })
  type Editor = Parameters<typeof apiIdConflict>[1]
  const editor = (id: string, existingId?: string): Editor => ({ kind: 'api', existingId, asset: api({ id }) }) as Editor

  it('reports a conflict for a new API reusing an existing id', () => {
    expect(apiIdConflict([api()], editor('API-1'))).toContain('接口编号 API-1 已存在')
  })

  it('stays quiet for a fresh id, an existing API edit and non-API editors', () => {
    expect(apiIdConflict([api()], editor('API-2'))).toBe('')
    expect(apiIdConflict([api()], editor('API-1', 'API-1'))).toBe('')
    expect(apiIdConflict([api()], { kind: 'api-case', asset: { caseId: 'CASE-1' } } as unknown as Editor)).toBe('')
  })

  it('shows the conflict next to the id field with aria-invalid', () => {
    const html = renderToStaticMarkup(React.createElement(AutomationEditor, {
      editor: editor('API-1'), apis: [api()], onChange: () => {}, idError: '接口编号 API-1 已存在；请改用其他编号，或从列表里编辑已有接口。', onClearIdError: () => {},
    }))
    expect(html).toContain('接口编号 API-1 已存在')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('role="alert"')
  })
})

describe('F-20261125 opening the automation editor scrolls it into view', () => {
  // 面板在资产卡上方：只打开面板不滚到可见区，点击「新建接口」看起来没有任何反应。
  const panel = (focus?: () => void) => {
    const scrollIntoView = vi.fn()
    return {
      element: { scrollIntoView, querySelector: () => (focus ? { focus } : null) } as unknown as Parameters<typeof revealEditorPanel>[0],
      scrollIntoView,
    }
  }

  it('scrolls the panel to the nearest visible edge and focuses the first editable field', () => {
    const focus = vi.fn()
    const { element, scrollIntoView } = panel(focus)
    revealEditorPanel(element, true)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'auto' })
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('keeps smooth scrolling unless the user asks for reduced motion', () => {
    const { element, scrollIntoView } = panel(vi.fn())
    revealEditorPanel(element)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' })
  })

  it('stays quiet when the panel is not mounted or has no editable field', () => {
    expect(() => revealEditorPanel(null)).not.toThrow()
    expect(() => revealEditorPanel(panel().element)).not.toThrow()
  })
})

describe('F-20261125 API editor follows the request-line and section-tab layout', () => {
  // 参照 Postman / MeterSphere：请求方法、接口路径常驻请求行，字段按基本信息/请求/响应分区页签。
  const api = (patch: Partial<ApiDefinition> = {}): ApiDefinition => ({ id: '', name: '', module: '', method: 'GET', path: '', requestSchemaJson: '{}', responseSchemaJson: '{}', source: 'manual', deprecated: false, ...patch })
  const render = (editor: Parameters<typeof AutomationEditor>[0]['editor']) => renderToStaticMarkup(React.createElement(AutomationEditor, { editor, apis: [], onChange: () => {}, idError: '', onClearIdError: () => {} }))

  it('keeps the request method and path on a request line above the section tabs', () => {
    const html = render({ kind: 'api', asset: api() })
    expect(html).toContain('aria-label="请求方法"')
    expect(html).toContain('aria-label="接口路径"')
    expect(html).toContain('role="tablist"')
    for (const label of ['基本信息', '请求定义', '响应定义']) expect(html).toContain(label)
    expect(html).toContain('aria-labelledby="twb-editor-tab-basic"')
  })

  it('gives each asset kind its own section tabs', () => {
    const caseHtml = render({ kind: 'api-case', asset: { caseId: '', title: '', module: '', apiId: '', priority: 'P1', requirementIds: [], functionalCaseIds: [], inputJson: '{}', assertionsJson: '[]', reviewed: false, enabled: true } })
    for (const label of ['基本信息', '请求覆盖', '断言']) expect(caseHtml).toContain(label)
    const scenarioHtml = render({ kind: 'scenario', asset: { caseId: '', title: '', module: '', priority: 'P1', requirementIds: [], functionalCaseIds: [], steps: [], cleanupSteps: [], variablesJson: '{}', reviewed: false, enabled: true } })
    for (const label of ['基本信息', '初始变量', '业务步骤', '清理步骤']) expect(scenarioHtml).toContain(label)
  })
})

describe('O618 duplicate mapping patterns are refused instead of silently saved', () => {
  it('flags the first duplicated pattern', () => {
    expect(mappingPatternWarning([{ pattern: 'src/auth/**' }, { pattern: ' src/auth/** ' }])).toContain('影响映射存在重复 pattern：src/auth/**')
  })

  it('accepts unique patterns', () => {
    expect(mappingPatternWarning([{ pattern: 'src/auth/**' }, { pattern: 'src/billing/**' }])).toBe('')
  })

  it('refuses an entry whose pattern is blank', () => {
    // 空白 pattern 不命中任何路径，却会把未映射文件清零，看起来像「都关联好了」。
    expect(mappingPatternWarning([{ pattern: 'src/auth/**' }, { pattern: '  ' }])).toContain('影响映射第 2 条缺少 pattern')
    expect(mappingPatternWarning([{ pattern: '' }])).toContain('影响映射第 1 条缺少 pattern')
  })

  it('keeps the duplicate warning inside the mappings field of sourceDraftErrors', () => {
    const errors = sourceDraftErrors({
      source: { url: 'https://git.example.com/team/project.git', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' },
      mappings: [],
      mappingsJson: '[{"pattern":"src/auth/**","moduleIds":["AUTH"]},{"pattern":"src/auth/**","moduleIds":["BILL"]}]',
    })
    expect(Object.keys(errors).sort()).toEqual(['branch', 'mappings', 'schedule', 'url'])
    expect(errors.mappings).toContain('重复 pattern')
  })
})

describe('F618 agent suggestions can be merged into the impact mappings', () => {
  it('appends a new pattern and merges ids for an existing one', () => {
    const mappings: ImpactMapping[] = [{ pattern: 'src/auth/**', moduleIds: ['AUTH'], requirementIds: [], caseIds: [], apiIds: [] }]
    const merged = mergeSuggestion(mappings, match({ moduleIds: ['AUTH', 'SEC'], requirementIds: ['AUTH-REQ-1'] }))
    expect(merged).toHaveLength(1)
    expect(merged[0].moduleIds).toEqual(['AUTH', 'SEC'])
    expect(merged[0].requirementIds).toEqual(['AUTH-REQ-1'])
    const added = mergeSuggestion(mappings, match({ path: 'src/billing/**', moduleIds: ['BILL'], requirementIds: [], caseIds: [], apiIds: [] }))
    expect(added.map(entry => entry.pattern)).toEqual(['src/auth/**', 'src/billing/**'])
  })

  it('turns a suggestion into a mapping entry and copies the id arrays', () => {
    const suggestion = match()
    const entry = mappingEntryOf(suggestion)
    expect(entry).toEqual({ pattern: 'src/auth/**', moduleIds: ['AUTH'], requirementIds: ['AUTH-REQ-1'], caseIds: ['FUNC-1'], apiIds: ['API-1'] })
    entry.moduleIds.push('MUTATED')
    expect(suggestion.moduleIds).toEqual(['AUTH'])
  })

  it('renders apply and ignore actions with the JSON that would be written', () => {
    const html = renderToStaticMarkup(React.createElement(Analysis, { ...props, analysis: analysis(), onApplySuggestion: async () => {} }))
    expect(html).toContain('应用到映射')
    expect(html).toContain('忽略')
    expect(html).toContain('&quot;pattern&quot;: &quot;src/auth/**&quot;')
  })
})

describe('F620 the check status agrees with the existing analysis', () => {
  it('falls back to the latest analysis when no check state is reported', () => {
    const summary = lastCheckSummary(impactView())
    expect(summary.label).toBe('最近分析')
    expect(summary.checked).toContain('2026-11-01')
    expect(summary.detail).toBe('1 文件 · 1 未映射')
    expect(summary.detail).not.toContain('未建立')
  })

  it('prefers the reported check state when it exists', () => {
    const summary = lastCheckSummary({ ...impactView(), checks: [{}] } as ImpactView & { checks: unknown[] })
    expect(summary.label).toBe('上次检查')
    expect(summary.detail).toContain('当前进度 cursor-abcde')
  })

  it('says nothing has run when there is neither a check nor an analysis', () => {
    const summary = lastCheckSummary(impactView({ analyses: [], lastAttemptAt: '', lastSuccessAt: '', cursor: '' }))
    expect(summary.checked).toBe('尚未分析')
    expect(summary.detail).toContain('未建立')
  })
})

describe('F619 saving a reviewed plan back to draft asks first', () => {
  it('detects reviewed plans', () => {
    expect(saveDraftNeedsReview({ status: 'reviewed' } as VersionTestPlan)).toBe(true)
    expect(saveDraftNeedsReview({ status: 'draft' } as VersionTestPlan)).toBe(false)
    expect(saveDraftNeedsReview(undefined)).toBe(false)
  })

  it('states the consequence in the confirmation copy', () => {
    expect(REVIEW_SAVE_CONFIRM).toContain('回到草稿')
    expect(REVIEW_SAVE_CONFIRM).toContain('重新审阅')
  })
})
