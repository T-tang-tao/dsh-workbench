import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Artifact, Work } from '../../src/shared/api.js'
import { WorkArtifactSection } from '../../src/client/WorkArtifactSection.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const artifact = (patch: Partial<Artifact> = {}): Artifact => ({
  artifactId: '00000000-0000-4000-8000-000000000101',
  workId: '00000000-0000-4000-8000-000000000001',
  workRevision: 1,
  type: 'document',
  title: '订单支付需求方案',
  status: 'accepted',
  latestVersion: 1,
  versions: [{
    version: 1,
    locator: 'work://00000000-0000-4000-8000-000000000001/artifacts/101/v1.md',
    mediaType: 'text/markdown',
    checksum: 'a'.repeat(64),
    sourceRefs: [{
      sourceType: 'project_asset', sourceId: 'REQ-BASE-001', projectId: 'project-alpha',
      sourceRevision: 'req-v1', locator: 'project://project-alpha/requirements/REQ-BASE-001',
    }],
    status: 'accepted', createdAt: '2026-11-19T01:00:00.000Z', createdBy: 'agent:product', metadata: {},
  }],
  createdAt: '2026-11-19T01:00:00.000Z',
  createdBy: 'agent:product',
  updatedAt: '2026-11-19T02:00:00.000Z',
  revision: 2,
  idempotencyKey: 'artifact-create-101',
  idempotencyPayloadHash: 'b'.repeat(64),
  ...patch,
})

const work = (patch: Partial<Work> = {}): Work => ({
  workId: '00000000-0000-4000-8000-000000000001',
  title: '订单支付改造',
  goal: '完成支付需求梳理与验证',
  description: '',
  status: 'in_progress',
  priority: 'high',
  origin: { kind: 'manual' },
  projectLinks: [],
  plans: [],
  steps: [],
  runs: [],
  artifacts: [artifact()],
  artifactDecisions: [],
  artifactPromotions: [],
  createdBy: 'user',
  createdAt: '2026-11-19T00:00:00.000Z',
  updatedAt: '2026-11-19T02:00:00.000Z',
  revision: 1,
  statusHistory: [],
  labels: [],
  ...patch,
})

const render = (value: Work) => renderToStaticMarkup(React.createElement(WorkArtifactSection, {
  api: {} as WorkbenchRemote,
  work: value,
  onWorkUpdated: () => {},
}))

describe('Work Artifact summary UI', () => {
  it('labels the exact current design instead of the artifact creation title', () => {
    const v2 = { ...artifact().versions[0], metadata: { uiKind: 'prototype', designId: 'UI-TEST001', designVersion: 2 } }
    const v3 = { ...v2, version: 2, metadata: { ...v2.metadata, designVersion: 3 } }
    const html = render(work({ artifacts: [artifact({ type: 'code_change', title: 'UI 原型 UI-TEST001 v2', latestVersion: 2, versions: [v2, v3] })] }))
    expect(html).toContain('UI 原型 UI-TEST001 v3')
    expect(html).not.toContain('UI 原型 UI-TEST001 v2')
  })


  it('shows the Artifact title, version and accepted status while details remain collapsed', () => {
    const html = render(work())
    expect(html).toContain('成果与正式资产')
    expect(html).toContain('订单支付需求方案')
    expect(html).toContain('文档 · v1 · 修订 2')
    expect(html).toContain('已接受')
    expect(html).toContain('aria-expanded="false"')
  })

  it('shows generated and under-review states in the collapsed summary', () => {
    const generated = render(work({ artifacts: [artifact({ status: 'generated' })] }))
    const reviewing = render(work({ artifacts: [artifact({ status: 'under_review' })] }))
    expect(generated).toContain('已生成')
    expect(reviewing).toContain('评审中')
  })

  it('shows an empty state when the Work has no Artifacts', () => {
    expect(render(work({ artifacts: [] }))).toContain('当前工作任务还没有成果')
  })
})
