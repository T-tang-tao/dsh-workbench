import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSET_DIGEST_LIMIT_BYTES, renderAssetDigest } from '../../src/host/asset-digest.ts'
import type { AssetView } from '../../src/shared/api.ts'

/** 只填工具层摘要会读到的字段；页面 Remote 的完整契约不在这里重复。 */
function assetView(requirementCount: number): AssetView {
  const requirements = Array.from({ length: requirementCount }, (_, index) => ({
    id: `REQ-${String(index).padStart(4, '0')}`,
    title: `需求标题 ${index}：`.padEnd(120, '说'),
    description: '需求正文'.repeat(60),
    module: index % 2 === 0 ? '网关' : '产品文档',
    risk: 'medium',
    status: index % 3 === 0 ? 'active' : 'draft',
    acceptanceCriteria: [{ acId: 'AC-1', text: '验收标准'.repeat(20) }],
  }))
  return {
    projectId: 'demo',
    generatedAt: '2026-11-09T00:00:00.000Z',
    requirements,
    functionalCases: [],
    defects: [],
    feedback: [],
    proposals: [],
    modules: [
      { id: '网关', name: '网关与鉴权', requirements: 2, coveredRequirements: 1, functionalCases: 3, automationCases: 1, implementedCases: 1, declared: true },
      { id: '产品文档', name: '产品文档页', requirements: 1, coveredRequirements: 0, functionalCases: 4, automationCases: 2, implementedCases: 2, declared: true },
    ],
    summary: {
      requirements: requirementCount, coveredRequirements: 1, acceptanceCriteria: requirementCount * 2, coveredAcceptanceCriteria: 1,
      highRiskUncovered: 0, functionalCases: 7, automationCases: 3, implementedCases: 2, openDefects: 5,
      pendingReviews: 4, defects: 6, openFeedback: 2, openProposals: 1,
    },
    errors: ['errors[0]', 'errors[1]'],
    warnings: ['warnings[0]'],
  } as unknown as AssetView
}

describe('get assets digest', () => {
  it('returns totals and module sizes without touching disk for a small snapshot', () => {
    const root = mkdtempSync(join(tmpdir(), 'asset-digest-small-'))
    const view = assetView(3)

    const { text, spill } = renderAssetDigest(view, { workspaceRoot: root, now: new Date('2026-11-09T00:00:00.000Z') })

    expect(spill).toBeUndefined()
    expect(existsSync(join(root, '.index', 'tmp'))).toBe(false)
    const digest = JSON.parse(text) as {
      totals: Record<string, number>
      modules: { id: string; cases: number }[]
      requirements: Array<{ id: string; title: string; module: string; risk: string; status: string }>
      errors: { count: number; sample: string[] }
    }
    expect(digest.totals).toEqual({ requirements: 3, acceptance: 6, cases: 7, pendingReviews: 4, automation: 3, defects: 6, feedback: 2, proposals: 1 })
    expect(digest.modules.map(module => module.id)).toEqual(['网关', '产品文档'])
    expect(digest.modules[0]!.cases).toBe(3)
    expect(digest.requirements).toHaveLength(3)
    expect(digest.requirements[0]).toEqual({ id: 'REQ-0000', title: '需求标题 0：'.padEnd(120, '说'), module: '网关', risk: 'medium', status: 'active' })
    expect(Object.keys(digest.requirements[0]!)).not.toContain('description')
    expect(Object.keys(digest.requirements[0]!)).not.toContain('acceptanceCriteria')
    expect(digest.errors).toEqual({ count: 2, sample: ['errors[0]', 'errors[1]'] })
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(ASSET_DIGEST_LIMIT_BYTES)
  })

  it('spills the full snapshot above 64KB and keeps the returned body small', () => {
    const root = mkdtempSync(join(tmpdir(), 'asset-digest-large-'))
    const view = assetView(400)
    const full = JSON.stringify(view)
    expect(Buffer.byteLength(full, 'utf8')).toBeGreaterThan(ASSET_DIGEST_LIMIT_BYTES)

    const { text, spill } = renderAssetDigest(view, { workspaceRoot: root, now: new Date('2026-11-09T00:00:00.000Z') })

    expect(spill).toBeDefined()
    expect(spill!.truncated).toBe(true)
    expect(spill!.bytes).toBe(Buffer.byteLength(full, 'utf8'))
    expect(spill!.path.startsWith(join(root, '.index', 'tmp'))).toBe(true)
    expect(readFileSync(spill!.path, 'utf8')).toBe(full)
    expect(JSON.parse(readFileSync(spill!.path, 'utf8'))).toEqual(JSON.parse(full))
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(ASSET_DIGEST_LIMIT_BYTES)
    const digest = JSON.parse(text) as { spill?: { path: string; bytes: number; truncated: true }; requirements: unknown[]; requirementsTruncated?: true }
    expect(digest.spill).toEqual(spill)
    expect(digest.requirementsTruncated).toBe(true)
    expect(digest.requirements.length).toBeLessThanOrEqual(300)
  })

  it('does not write a spill file when the workspace root is not configured', () => {
    const view = assetView(400)

    const { text, spill } = renderAssetDigest(view, { workspaceRoot: '' })

    expect(spill).toBeUndefined()
    expect(JSON.parse(text).spill).toBeUndefined()
  })
})
