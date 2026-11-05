import { describe, expect, it } from 'vitest'
import { buildAssetIndex, countAssets, neighbours } from '../../src/client/relations.js'
import type { AssetView, AutomationView, DocumentList } from '../../src/shared/api.js'

function assets(): AssetView {
  return {
    projectId: 'demo',
    generatedAt: '2026-01-01T00:00:00Z',
    modules: [
      { id: '订单', name: '订单模块', requirements: 2, functionalCases: 1 },
    ],
    requirements: [
      { id: 'R-1', title: '下单', module: '订单', status: 'active', risk: 'high' },
      { id: 'R-2', title: '取消', module: '订单', status: 'draft', risk: 'low' },
    ],
    functionalCases: [
      { caseId: 'C-1', title: '下单成功', module: '订单', priority: 'P0', reviewed: true, requirementIds: ['R-1'], automationCaseIds: ['AC-1'] },
    ],
    defects: [
      { id: 'D-1', title: '重复下单', module: '订单', severity: 'high', status: 'open', caseIds: ['C-1'], regressionCaseIds: [] },
      { id: 'D-2', title: '引用不存在的用例', module: '订单', severity: 'low', status: 'open', caseIds: ['C-404'], regressionCaseIds: ['C-404'] },
    ],
    proposals: [
      { id: 'PROP-1', title: '下单改造', module: '订单', kind: 'iterate', status: 'draft', linkedRequirementIds: ['R-1'] },
      { id: 'PROP-2', title: '孤立草稿', module: '订单', kind: 'iterate', status: 'draft', linkedRequirementIds: [] },
    ],
    feedback: [
      { id: 'FB-1', title: '下单慢', module: '订单', status: 'open', linkedRequirementId: 'R-1' },
    ],
    productDocs: {
      available: true, errors: [], warnings: [],
      modules: [{ moduleId: '订单', name: '订单模块', state: 'ok', uncoveredRequirements: ['R-2'] }],
      summary: { modules: 1, ok: 1, draft: 0, stale: 0, missing: 0, invalid: 0 },
    },
    summary: {
      requirements: 2, coveredRequirements: 1, acceptanceCriteria: 2, coveredAcceptanceCriteria: 1,
      highRiskUncovered: 0, functionalCases: 1, automationCases: 1, implementedCases: 1, openDefects: 2,
    },
    errors: [], warnings: [],
  } as unknown as AssetView
}

function automation(): AutomationView {
  return {
    projectId: 'demo', revision: '1', errors: [], warnings: [],
    apis: [{ id: 'API-1', method: 'POST', path: '/orders', module: '订单' }],
    apiCases: [{ caseId: 'AC-1', title: '下单接口', module: '订单', reviewed: true, requirementIds: ['R-1'], functionalCaseIds: ['C-1'] }],
    scenarios: [],
  } as unknown as AutomationView
}

function documents(): DocumentList {
  return {
    projectId: 'demo', roots: ['docs'], errors: [], warnings: [],
    documents: [{ path: 'docs/订单/README.md', title: '订单说明', module: '订单', bytes: 10, mtime: '2026-01-01' }],
  } as unknown as DocumentList
}

describe('asset relation index', () => {
  it('indexes every asset kind without inventing relations for missing references', () => {
    const index = buildAssetIndex({ assets: assets(), automation: automation(), documents: documents() })
    expect(countAssets(index)).toEqual({
      module: 1, requirement: 2, case: 1, automation: 1, api: 1, defect: 2,
      proposal: 2, feedback: 1, document: 1, productDoc: 1,
    })
    // D-2 引用的 C-404 不存在：不产边，避免把「不知道」画成「没有关系」。
    expect(index.edges.some(edge => edge.to === 'case:C-404')).toBe(false)
    expect(index.nodes.has('case:C-404')).toBe(false)
  })

  it('derives edges from existing fields in one direction only', () => {
    const index = buildAssetIndex({ assets: assets(), automation: automation(), documents: documents() })
    const find = (from: string, to: string) => index.edges.find(edge => edge.from === from && edge.to === to)
    expect(find('requirement:R-1', 'proposal:PROP-1')?.kind).toBe('细化为')
    expect(find('requirement:R-1', 'feedback:FB-1')?.kind).toBe('来源于')
    expect(find('case:C-1', 'requirement:R-1')?.kind).toBe('验证于')
    expect(find('automation:AC-1', 'case:C-1')?.kind).toBe('执行于')
    expect(find('defect:D-1', 'case:C-1')?.kind).toBe('发现')
    expect(find('document:docs/订单/README.md', 'module:订单')?.kind).toBe('归属于')
    expect(find('product-doc:订单', 'module:订单')?.kind).toBe('归属于')
  })

  it('reports gaps only when an asset exists but the relation is broken', () => {
    const index = buildAssetIndex({ assets: assets(), automation: automation(), documents: documents() })
    const titles = index.gaps.map(gap => gap.title)
    expect(titles).toContain('需求没有功能用例')
    expect(titles).toContain('需求未被产品文档覆盖')
    expect(titles).toContain('缺陷没有回归用例')
    expect(titles).toContain('方案未关联需求')
    // R-1 有用例、有覆盖、有方案与來源，不应产生需求缺口。
    expect(index.gaps.some(gap => gap.id === 'gap:req-case:R-1')).toBe(false)
    expect(index.gaps.some(gap => gap.id === 'gap:req-doc:R-1')).toBe(false)
    // D-2 有回归用例，不报回归缺口。
    expect(index.gaps.some(gap => gap.id === 'gap:defect:D-2')).toBe(false)
  })

  it('groups one-hop neighbours by relation phrase and de-duplicates', () => {
    const index = buildAssetIndex({ assets: assets(), automation: automation(), documents: documents() })
    const groups = neighbours(index, 'requirement:R-1')
    const labels = groups.map(group => group.label)
    expect(labels).toContain('细化为')
    expect(labels).toContain('被验证')
    expect(labels).toContain('归属于')
    const refined = groups.find(group => group.label === '细化为')
    expect(refined?.nodes.map(node => node.id)).toEqual(['proposal:PROP-1'])
    // 每个对方节点在结果里只出现一次。
    const ids = groups.flatMap(group => group.nodes.map(node => node.id))
    expect(new Set(ids).size).toBe(ids.length)
  })
})
