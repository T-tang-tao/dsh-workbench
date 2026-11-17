import { describe, expect, it } from 'vitest'
import { STAGE_TARGETS, gateSummary, stageProgress, stageSignals } from '../../src/client/stages.js'
import type { AssetSummary, AssetView, FunctionalCase, ProductDocsModule, ProductDocsState, ProductDocsView, ProposalRow, RequirementRow } from '../../src/shared/api.js'

// 可选口径（pendingReviews / openProposals）默认不写进 summary，只有断言「回退到快照计数」的用例才不传。
const summary: AssetSummary = { requirements: 0, coveredRequirements: 0, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 }
function requirement(id: string, status: string): RequirementRow { return { id, title: id, description: '', module: 'auth', risk: 'high', status, source: 'docs/功能模块/requirements.yaml', caseIds: [], acceptanceCriteria: [] } }
function proposal(id: string, status: string): ProposalRow { return { id, title: id, description: '', module: 'auth', kind: 'new-module', status, plan: '', impact: '', source: 'proposals.yaml', linkedRequirementIds: [], linkedFeedbackIds: [], created: '2026-10-31', updatedAt: '2026-10-31' } }
function testCase(caseId: string, reviewed: boolean): FunctionalCase { return { caseId, title: caseId, module: 'auth', suite: 'functional', priority: 'P0', preconditions: '', steps: '', expected: '', stage: 'design', status: 'ready', source: 'functional.csv', implemented: false, reviewed } }
function docModule(moduleId: string, state: ProductDocsState): ProductDocsModule {
  return {
    moduleId, name: moduleId, readmePath: `docs/功能模块/${moduleId}/README.md`, docPath: `docs/功能模块/${moduleId}/产品文档.md`,
    exists: state !== 'missing', state, status: state === 'ok' ? 'active' : 'draft', docId: `PD-${moduleId}`, version: '1.0', updated: '2026-11-01',
    activeRequirements: 1, coveredRequirements: state === 'ok' ? 1 : 0, missingSections: [], uncoveredRequirements: [], unknownRequirements: [], issues: [],
  }
}
/** 产品文档投影同样只读：summary 计数由模块列表推出，available=false 表示这次没算出来。 */
function docsView(modules: ProductDocsModule[], available = true): ProductDocsView {
  const count = (state: ProductDocsState) => modules.filter(row => row.state === state).length
  return { available, errors: [], warnings: [], modules, summary: { modules: modules.length, ok: count('ok'), draft: count('draft'), stale: count('stale'), missing: count('missing'), invalid: count('invalid') } }
}
/** 阶段只由项目资产快照推导：summary 缺省值按快照内容补齐，避免测试里出现第二个真相源。 */
function view(patch: { requirements?: RequirementRow[]; proposals?: ProposalRow[]; functionalCases?: FunctionalCase[]; summary?: Partial<AssetSummary>; errors?: string[]; gateFailures?: string[]; productDocs?: ProductDocsView } = {}): AssetView {
  const requirements = patch.requirements ?? []
  const functionalCases = patch.functionalCases ?? []
  return {
    projectId: 'demo', generatedAt: '', requirements, functionalCases, defects: [], feedback: [], proposals: patch.proposals ?? [], modules: [],
    summary: { ...summary, requirements: requirements.filter(row => row.status === 'active').length, functionalCases: functionalCases.length, ...patch.summary },
    errors: patch.errors ?? [], warnings: [],
    qualityGates: { failures: patch.gateFailures ?? [] },
    // 旧快照没有该字段：只有用例显式给值时才挂上，才能断言「缺字段」与「available=false」两种降级。
    ...(patch.productDocs ? { productDocs: patch.productDocs } : {}),
  }
}
const stateOf = (assets: AssetView, development?: 'required' | 'none'): Record<string, string> => Object.fromEntries(stageProgress(assets, development).steps.map(step => [step.id, step.state]))

describe('project main-flow stages', () => {
  it('starts a project without requirements at the drafting stage', () => {
    const stage = stageProgress(view())
    expect(stage.current).toBe('requirements')
    expect(stage.headline).toBe('先写需求草稿')
    expect(stage.action).toEqual({ label: '写第一条需求', page: 'requirements' })
    expect(stateOf(view())).toMatchObject({ requirements: 'current', baseline: 'pending', plan: 'pending', cases: 'pending', execution: 'unknown', delivery: 'unknown' })
  })
  it('allows active requirements to proceed while other requirements remain drafts', () => {
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active'), requirement('REQ-2', 'draft')] }))
    expect(stage.current).toBe('cases')
    expect(stage.steps.find(step => step.id === 'baseline')!.state).toBe('current')
    expect(stage.steps.find(step => step.id === 'plan')!.state).toBe('unknown')
  })
  it('does not infer development completion from proposal status', () => {
    for (const status of ['draft', 'accepted', 'implemented']) {
      const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active')], proposals: [proposal('PROP-1', status)] }))
      expect(stage.current).toBe('cases')
      expect(stage.steps.find(step => step.id === 'plan')!.state).toBe('unknown')
    }
  })
  it('ignores a legacy requirement-level code_impact flag and keeps the plan stage pending', () => {
    // 需求级「不需要开发」已删除：台账里遗留的 code_impact 不参与阶段判定，只看项目研发模式。
    const legacy = { ...requirement('REQ-2', 'active'), codeImpact: 'none' as const }
    const withLegacy = stageProgress(view({ requirements: [requirement('REQ-1', 'active'), legacy], summary: { openProposals: 0 } }))
    expect(withLegacy.steps.find(step => step.id === 'plan')!.state).toBe('unknown')
  })
  it('skips the whole plan stage when the project itself needs no development', () => {
    // 只看项目级开关：草稿方案与基线需求都不再拦住流程。
    const project = view({ requirements: [requirement('REQ-1', 'active')], proposals: [proposal('PROP-1', 'draft')], summary: { openProposals: 1 } })
    expect(stageProgress(project).steps.find(step => step.id === 'plan')!.state).toBe('unknown')
    const stage = stageProgress(project, 'none')
    expect(stage.current).toBe('cases')
    expect(stage.steps.find(step => step.id === 'plan')!.state).toBe('skipped')
    expect(stage.action).toEqual({ label: '设计功能用例', page: 'cases' })
  })
  it('counts open proposals from the snapshot when the summary does not carry them', () => {
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active')], proposals: [proposal('PROP-1', 'draft')] }))
    expect(stage.current).toBe('cases')
    expect(stage.steps.find(step => step.id === 'plan')!.state).toBe('unknown')
  })
  it('asks for case review before claiming anything is executed', () => {
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', false), testCase('FUNC-2', true)], summary: { openProposals: 0, pendingReviews: 1 } }), 'none')
    expect(stage.current).toBe('cases')
    expect(stage.action).toEqual({ label: '评审 1 个功能用例', page: 'cases', review: true })
  })
  it('stops at the execution stage without inventing a result the asset snapshot cannot see', () => {
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', true)], summary: { openProposals: 0, pendingReviews: 0 } }), 'none')
    expect(stage.current).toBe('execution')
    expect(stage.action).toEqual({ label: '核对需求测试条件', page: 'requirements' })
    expect(stage.detail).toContain('不能证明逐需求测试条件已满足')
    // 执行结果与版本测试计划都不在资产快照里：执行段只能是待确认；缺陷段接 openDefects，0 时标已完成。
    expect(stateOf(view({ requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', true)], summary: { openProposals: 0, pendingReviews: 0 } }), 'none')).toMatchObject({ plan: 'skipped', cases: 'done', execution: 'unknown', delivery: 'done' })
  })
  it('does not direct development-required projects to execute tests without completion evidence', () => {
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', true)] }))
    expect(stage.steps.find(step => step.id === 'plan')!.state).toBe('unknown')
    expect(stage.steps.find(step => step.id === 'execution')!.state).toBe('unknown')
    expect(stage.action).toEqual({ label: '核对需求测试条件', page: 'requirements' })
    expect(stage.detail).toContain('无法确认开发完成或测试结果')
  })
  it('stops at delivery while defects remain open and closes it once they are cleared', () => {
    const base = { requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', true)] }
    const stage = stageProgress(view({ ...base, summary: { openProposals: 0, pendingReviews: 0, openDefects: 2 } }), 'none')
    expect(stage.current).toBe('delivery')
    expect(stage.headline).toBe('缺陷待闭环')
    expect(stage.detail).toContain('有 2 个缺陷未关闭')
    expect(stage.action).toEqual({ label: '处理 2 个未关闭缺陷', page: 'defects' })
    expect(stage.steps.find(step => step.id === 'delivery')!.state).toBe('current')
    // 清零后：缺陷段标完成，流程回到执行段；执行段仍待确认，不臆造执行结果。
    const cleared = stageProgress(view({ ...base, summary: { openProposals: 0, pendingReviews: 0, openDefects: 0 } }), 'none')
    expect(cleared.current).toBe('execution')
    expect(cleared.steps.find(step => step.id === 'delivery')!.state).toBe('done')
    expect(cleared.detail).toContain('缺陷已闭环（未关闭 0 项）')
  })
  it('keeps delivery pending when the snapshot carries no open-defects number', () => {
    const legacy = view({ requirements: [requirement('REQ-1', 'active')], functionalCases: [testCase('FUNC-1', true)], summary: { openProposals: 0, pendingReviews: 0 } })
    delete legacy.summary!.openDefects
    const stage = stageProgress(legacy, 'none')
    expect(stage.current).toBe('execution')
    expect(stage.steps.find(step => step.id === 'delivery')!.state).toBe('unknown')
    expect(stage.detail).not.toContain('缺陷已闭环')
  })
  it('gives no stage conclusion at all when the project snapshot is unreadable', () => {
    const broken = stageProgress(view({ requirements: [requirement('REQ-1', 'draft')], errors: ['requirements.yaml: 无法解析'] }))
    expect(broken.current).toBeUndefined()
    expect(broken.headline).toBe('数据不可用')
    expect(broken.action).toBeUndefined()
    expect(broken.steps.every(step => step.state === 'unknown')).toBe(true)
    expect(stageProgress(undefined).headline).toBe('数据不可用')
  })
})

describe('product document sync on the baseline stage', () => {
  const active = [requirement('REQ-1', 'active')]

  it('keeps S2 current when baseline requirements still have missing, stale or invalid documents', () => {
    const stage = stageProgress(view({ requirements: active, productDocs: docsView([docModule('auth', 'missing'), docModule('billing', 'stale'), docModule('order', 'invalid'), docModule('report', 'draft'), docModule('gateway', 'ok')]) }))
    expect(stage.current).toBe('baseline')
    expect(stage.headline).toBe('需求已进基线，产品文档待同步')
    expect(stage.detail).toContain('3 个模块的产品文档缺失、过期或不合规')
    expect(stage.detail).toContain('逐需求审阅确认后')
    expect(stage.action).toEqual({ label: '更新 3 个模块的产品文档', page: 'docs' })
    expect(stateOf(view({ requirements: active, productDocs: docsView([docModule('auth', 'missing')]) }))).toMatchObject({ requirements: 'done', baseline: 'current', plan: 'unknown', cases: 'pending' })
  })

  it('checks the document gate before the plan stage so a synced doc never hides behind a proposal', () => {
    // 判定顺序：需求基线 → 产品文档 → 方案与开发；有草稿方案也不能把产品文档待同步压到后面。
    const stage = stageProgress(view({ requirements: active, proposals: [proposal('PROP-1', 'draft')], summary: { openProposals: 1 }, productDocs: docsView([docModule('auth', 'missing')]) }))
    expect(stage.current).toBe('baseline')
    expect(stage.action).toEqual({ label: '更新 1 个模块的产品文档', page: 'docs' })
  })

  it('lets draft-only documents through with a note instead of blocking the stage', () => {
    const stage = stageProgress(view({ requirements: active, productDocs: docsView([docModule('report', 'draft'), docModule('gateway', 'ok')]) }))
    expect(stage.current).toBe('cases')
    expect(stage.action).toEqual({ label: '设计功能用例', page: 'cases' })
    expect(stage.detail).toContain('另有 1 个模块的产品文档仍是草稿，待确认后同步。')
  })

  it('leaves earlier stages untouched and says nothing about documents when everything is confirmed', () => {
    const stage = stageProgress(view({ requirements: active, productDocs: docsView([docModule('gateway', 'ok')]) }))
    expect(stage.current).toBe('cases')
    expect(stage.steps.find(step => step.id === 'baseline')!.state).toBe('done')
    expect(stage.detail).not.toContain('产品文档')
  })

  it('keeps the previous judgement when the snapshot has no product docs status', () => {
    // 旧快照缺字段：阶段结论必须与接入前完全一致，只多一句待确认说明。
    const stage = stageProgress(view({ requirements: active }))
    expect(stage.current).toBe('cases')
    expect(stage.action).toEqual({ label: '设计功能用例', page: 'cases' })
    expect(stage.detail).toContain('产品文档状态待确认')
    expect(stage.detail).toContain('先不要据此判断是否已同步')
  })

  it('treats an unavailable product docs status as pending, never as synced', () => {
    const stage = stageProgress(view({ requirements: active, productDocs: docsView([docModule('auth', 'missing')], false) }))
    expect(stage.current).toBe('cases')
    expect(stage.detail).toContain('产品文档状态待确认')
    expect(stage.action).toEqual({ label: '设计功能用例', page: 'cases' })
  })

  it('still reports the baseline stage first while requirements have not been activated', () => {
    // 需求没进基线时产品文档不参与判定：先评审需求，再谈文档同步。
    const stage = stageProgress(view({ requirements: [requirement('REQ-1', 'draft')], productDocs: docsView([docModule('auth', 'missing')]) }))
    expect(stage.headline).toBe('需求待评审进入基线')
    expect(stage.action).toEqual({ label: '查看版本记录 1 条需求', page: 'requirements', lifecycle: 'draft' })
  })
})

describe('quality gates on the stage card', () => {
  it('reports the failures the snapshot carries instead of recomputing thresholds', () => {
    const gates = gateSummary(view({ gateFailures: ['需求覆盖率 12% 低于阈值 60%', '高风险 requirement REQ-1 零覆盖'] }))
    expect(gates.state).toBe('fail')
    expect(gates.failures).toHaveLength(2)
  })
  it('passes when the snapshot reports no failure and the denominator is non-zero', () => {
    expect(gateSummary(view({ summary: { requirements: 1 } }))).toEqual({ state: 'pass', failures: [] })
  })
  it('reports an uncomputed gate when the coverage denominator is zero', () => {
    expect(gateSummary(view())).toEqual({ state: 'uncomputed', failures: [] })
  })
  it('treats an older snapshot without the gate field as passing, not unknown', () => {
    const legacy = view({ summary: { requirements: 1 } })
    delete legacy.qualityGates
    expect(gateSummary(legacy).state).toBe('pass')
  })
  it('gives no gate conclusion when the snapshot is unreadable or missing', () => {
    expect(gateSummary(undefined)).toEqual({ state: 'unknown', failures: [] })
    // 资产读不通时字段可能是空的，但结论必须是待确认，不能写成 PASS。
    expect(gateSummary(view({ errors: ['requirements.yaml: 无法解析'], gateFailures: [] })).state).toBe('unknown')
  })
})

describe('stage signals', () => {
  it('maps every lifecycle stage to the page that owns its next action', () => {
    expect(STAGE_TARGETS).toEqual({ requirements: 'requirements', baseline: 'docs', plan: 'proposals', cases: 'cases', execution: 'execution', delivery: 'defects' })
  })

  it('explains each verdict from the same snapshot the stage card uses', () => {
    const signals = stageSignals(view({ requirements: [requirement('R-1', 'active'), requirement('R-2', 'draft')], functionalCases: [testCase('C-1', false)] }), 'required')
    expect(signals.map(signal => signal.id)).toEqual(['requirements', 'baseline', 'plan', 'cases', 'execution', 'delivery'])
    const basis = Object.fromEntries(signals.map(signal => [signal.id, signal.basis.join(' ')]))
    expect(basis.requirements).toContain('需求 2 条（基线 1 · 草稿 1）')
    expect(basis.baseline).toContain('基线需求 1 条 · 待启用 1 条')
    expect(basis.plan).toContain('需要开发的需求 1 条')
    expect(basis.cases).toContain('功能用例 1 个 · 待评审 1 个')
    expect(basis.execution).toContain('不在资产快照里')
    expect(basis.delivery).toContain('未关闭缺陷 0 个')
  })

  it('does not claim a verdict when the snapshot failed to load', () => {
    const signals = stageSignals(view({ errors: ['无法解析 requirements.yaml'] }), 'required')
    expect(signals).toHaveLength(6)
    for (const signal of signals) expect(signal.basis[0]).toBe('项目资产快照不可用，无法判定')
  })
})
