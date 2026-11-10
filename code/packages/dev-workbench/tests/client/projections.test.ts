import { describe, expect, it } from 'vitest'
import { filterRequirements, filterDefects, resultEvidence, requirementCoverage } from '../../src/client/projections.js'
import type { RequirementRow, DefectRow } from '../../src/shared/api.js'

const requirement: RequirementRow = { id: 'REQ-login', title: '登录', description: '', module: 'auth', risk: 'high', status: 'approved', source: 'req.yaml', caseIds: ['login'], acceptanceCriteria: [{ id: 'AC-1', text: '登录成功', caseIds: ['login'] }, { id: 'AC-2', text: '错误密码', caseIds: [] }] }
describe('engineering projections', () => {
  it('keeps requirement and acceptance-criterion coverage separate', () => {
    // 老快照没有 entryTotal：退回旧规则，AC 明细只用来展示。
    expect(requirementCoverage(requirement)).toEqual({ linked: true, entries: 0, coveredEntries: 0, criteria: 2, coveredCriteria: 1, complete: false })
    expect(filterRequirements([requirement], { query: '', module: '', status: 'gap', priority: '' })).toEqual([requirement])
  })
  it('counts requirement coverage by product doc entries anchored by reviewed cases', () => {
    const anchored = { ...requirement, entryTotal: 2, entryCovered: 1, productEntries: [{ entryId: 'F-01', covered: true, caseIds: ['login'] }, { entryId: 'BR-01', covered: false, caseIds: [] }] }
    expect(requirementCoverage(anchored)).toEqual({ linked: true, entries: 2, coveredEntries: 1, criteria: 2, coveredCriteria: 1, complete: false })
    expect(requirementCoverage({ ...anchored, entryCovered: 2 })).toMatchObject({ linked: true, complete: true })
    // 没有归属条目就是 0/0：既不进分母也无覆盖，与 audit 的 zero_coverage 同口径。
    expect(requirementCoverage({ ...anchored, entryTotal: 0, entryCovered: 0, productEntries: [] })).toMatchObject({ linked: false, complete: false, entries: 0 })
    expect(filterRequirements([{ ...anchored, entryTotal: 0, entryCovered: 0, productEntries: [] }], { query: '', module: '', status: 'gap', priority: '' })).toHaveLength(1)
  })
  it('filters real defects by their declared status and module without inventing failures as defects', () => {
    const defect = { id: 'BUG-1', title: '缺陷', module: 'auth', severity: 'high', status: 'open', expected: '', actual: '', caseIds: [], regressionCaseIds: [], evidence: [], source: '' } satisfies DefectRow
    expect(filterDefects([defect], { query: '', module: 'other', status: '', priority: '' })).toEqual([])
    expect(filterDefects([defect], { query: 'BUG-1', module: 'auth', status: 'open', priority: '' })).toEqual([defect])
  })
  it('matches a parent module filter to its child requirements and defects', () => {
    const child = { ...requirement, module: '项目管理/需求管理' }
    expect(filterRequirements([child], { query: '', module: '项目管理', status: '', priority: '' })).toEqual([child])
    expect(filterRequirements([child], { query: '', module: '项目管理/方案审阅', status: '', priority: '' })).toEqual([])
    const defect = { id: 'BUG-2', title: '缺陷', module: '项目管理/问题反馈', severity: 'high', status: 'open', expected: '', actual: '', caseIds: [], regressionCaseIds: [], evidence: [], source: '' } satisfies DefectRow
    expect(filterDefects([defect], { query: '', module: '项目管理', status: '', priority: '' })).toEqual([defect])
  })
  it('separates the requirement lifecycle from the coverage filter', () => {
    const draft = { ...requirement, id: 'REQ-draft', status: 'draft' }
    const active = { ...requirement, id: 'REQ-active', status: 'active' }
    const base = { query: '', module: '', status: '', priority: '' }
    // 生命周期是独立维度：只有草稿与基线是本工作台动作产生的两个状态，其余归到「其他状态」。
    expect(filterRequirements([draft, active], { ...base, lifecycle: 'draft' })).toEqual([draft])
    expect(filterRequirements([draft, active], { ...base, lifecycle: 'active' })).toEqual([active])
    expect(filterRequirements([requirement], { ...base, lifecycle: 'other' })).toEqual([requirement])
    // 不传 lifecycle 时保持原有语义：覆盖率筛选不受影响。
    expect(filterRequirements([draft, active], base)).toEqual([draft, active])
  })
  it('decodes actual result summaries, failed instances and diagnostics while preserving invalid JSON', () => {
    const text = JSON.stringify({ summary: { executed: 2, success: 1, fail: 1 }, cases: [{ case_id: 'login', nodeid: 'tests.py::test_login[second]', name: '登录', status: 'fail', error: 'expected 200 got 500', duration: .2 }] })
    expect(resultEvidence(text)).toMatchObject({ summary: { executed: 2, success: 1, fail: 1 }, cases: [{ nodeid: 'tests.py::test_login[second]', error: 'expected 200 got 500' }] })
    expect(resultEvidence('{broken').error).toContain('JSON')
    expect(resultEvidence('{broken').cases).toEqual([])
  })
  // 范围外跳过不否决门禁，但披露必须带口径：只有数字没有分母说明，等于说不清 100% 是怎么算出来的。
  it('publishes out-of-scope skips together with the pass-rate basis', () => {
    const declared = JSON.stringify({ summary: { success: 1, skipped: 2, p0_skipped: 0, out_of_scope_skipped: 2, pass_rate_basis: '1/1 executed (3 selected, 2 skipped, 2 范围外)' }, cases: [{ case_id: 'C1', status: 'success' }, { case_id: 'C2', status: 'skipped', out_of_scope: true }] })
    expect(resultEvidence(declared)).toMatchObject({ basis: '1/1 executed (3 selected, 2 skipped, 2 范围外)', outOfScopeSkipped: 2 })
    // 历史归档没有 out_of_scope_skipped 时按用例记录反推，不能把 1 条范围外显示成 0 条。
    const legacy = JSON.stringify({ summary: { success: 1, pass_rate_basis: '1/1 executed (2 selected, 1 skipped)' }, cases: [{ case_id: 'C1', status: 'success' }, { case_id: 'C2', status: 'skipped', out_of_scope: true }] })
    expect(resultEvidence(legacy)).toMatchObject({ basis: '1/1 executed (2 selected, 1 skipped)', outOfScopeSkipped: 1 })
    expect(resultEvidence('{broken')).toMatchObject({ basis: '', outOfScopeSkipped: 0 })
  })
})
