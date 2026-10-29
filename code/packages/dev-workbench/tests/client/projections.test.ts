import { describe, expect, it } from 'vitest'
import { filterRequirements, filterDefects, resultEvidence, requirementCoverage } from '../../src/client/projections.js'
import type { RequirementRow, DefectRow } from '../../src/shared/api.js'

const requirement: RequirementRow = { id: 'REQ-login', title: '登录', description: '', module: 'auth', risk: 'high', status: 'approved', source: 'req.yaml', caseIds: ['login'], acceptanceCriteria: [{ id: 'AC-1', text: '登录成功', caseIds: ['login'] }, { id: 'AC-2', text: '错误密码', caseIds: [] }] }
describe('engineering projections', () => {
  it('keeps requirement and acceptance-criterion coverage separate', () => {
    expect(requirementCoverage(requirement)).toEqual({ linked: true, criteria: 2, coveredCriteria: 1, complete: false })
    expect(filterRequirements([requirement], { query: '', module: '', status: 'gap', priority: '' })).toEqual([requirement])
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
  it('decodes actual result summaries, failed instances and diagnostics while preserving invalid JSON', () => {
    const text = JSON.stringify({ summary: { executed: 2, success: 1, fail: 1 }, cases: [{ case_id: 'login', nodeid: 'tests.py::test_login[second]', name: '登录', status: 'fail', error: 'expected 200 got 500', duration: .2 }] })
    expect(resultEvidence(text)).toMatchObject({ summary: { executed: 2, success: 1, fail: 1 }, cases: [{ nodeid: 'tests.py::test_login[second]', error: 'expected 200 got 500' }] })
    expect(resultEvidence('{broken').error).toContain('JSON')
    expect(resultEvidence('{broken').cases).toEqual([])
  })
})
