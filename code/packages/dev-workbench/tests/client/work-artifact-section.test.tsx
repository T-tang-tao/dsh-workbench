import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Artifact, ArtifactDecision, ArtifactPromotion, Work } from '../../src/shared/api.js'
import { WorkArtifactSection } from '../../src/client/WorkArtifactSection.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const artifact = (patch: Partial<Artifact> = {}): Artifact => ({
  artifactId: '00000000-0000-4000-8000-000000000101',
  workId: '00000000-0000-4000-8000-000000000001',
  workRevision: 3,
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
      sourceType: 'project_asset',
      sourceId: 'REQ-BASE-001',
      projectId: 'project-alpha',
      sourceRevision: 'req-v1',
      locator: 'project://project-alpha/requirements/REQ-BASE-001',
    }],
    status: 'accepted',
    createdAt: '2026-11-19T01:00:00.000Z',
    createdBy: 'agent:product',
    metadata: {},
  }],
  createdAt: '2026-11-19T01:00:00.000Z',
  createdBy: 'agent:product',
  updatedAt: '2026-11-19T02:00:00.000Z',
  revision: 2,
  idempotencyKey: 'artifact-create-101',
  idempotencyPayloadHash: 'b'.repeat(64),
  ...patch,

  it('offers approve and reject controls only after a pending review has started', () => {
    const reviewingArtifact = artifact({
      status: 'under_review',
      versions: [{ ...artifact().versions[0], status: 'under_review' }],
    })
    const pendingReview: ArtifactDecision = {
      decisionId: '00000000-0000-4000-8000-000000000201', workId: '00000000-0000-4000-8000-000000000001',
      artifactId: '00000000-0000-4000-8000-000000000101', artifactRevision: 2, artifactVersion: 1,
      decisionType: 'artifact_review', status: 'pending', requestedBy: 'user', rationale: '等待人工评审。',
      reviewStartedAt: '2026-11-19T01:20:00.000Z', reviewStartIdempotencyKey: 'review-start-201',
      reviewStartPayloadHash: 'f'.repeat(64), policyRevision: 1, idempotencyKey: 'artifact-submit-201',
      idempotencyPayloadHash: 'c'.repeat(64), createdAt: '2026-11-19T01:10:00.000Z',
    }
    const html = render(work({ artifacts: [reviewingArtifact], artifactDecisions: [pendingReview], artifactPromotions: [] }))
    expect(html).toContain('批准')
    expect(html).toContain('拒绝')
    expect(html).toContain('评审中')
  })

})

const decision = (patch: Partial<ArtifactDecision> = {}): ArtifactDecision => ({
  decisionId: '00000000-0000-4000-8000-000000000201',
  workId: '00000000-0000-4000-8000-000000000001',
  artifactId: '00000000-0000-4000-8000-000000000101',
  artifactRevision: 2,
  artifactVersion: 1,
  decisionType: 'artifact_review',
  status: 'approved',
  requestedBy: 'user',
  decidedBy: 'reviewer',
  rationale: '来源完整，需求范围和验收标准清晰。',
  resolutionReason: '评审通过，可以晋升。',
  reviewStartedAt: '2026-11-19T01:20:00.000Z',
  policyRevision: 1,
  idempotencyKey: 'artifact-submit-201',
  idempotencyPayloadHash: 'c'.repeat(64),
  resolutionIdempotencyKey: 'artifact-resolve-201',
  resolutionPayloadHash: 'd'.repeat(64),
  resolvedArtifactRevision: 2,
  createdAt: '2026-11-19T01:10:00.000Z',
  decidedAt: '2026-11-19T01:30:00.000Z',
  ...patch,
})

const promotionDecision = (): ArtifactDecision => decision({
  decisionId: '00000000-0000-4000-8000-000000000202',
  decisionType: 'asset_promotion',
  targetProjectId: 'project-alpha',
  targetType: 'requirement',
  rationale: '将已评审需求纳入项目需求版本草稿。',
  idempotencyKey: 'asset-promotion-decision-202',
})

const promotion = (patch: Partial<ArtifactPromotion> = {}): ArtifactPromotion => ({
  promotionId: '00000000-0000-4000-8000-000000000401',
  decisionId: '00000000-0000-4000-8000-000000000202',
  workId: '00000000-0000-4000-8000-000000000001',
  artifactId: '00000000-0000-4000-8000-000000000101',
  artifactVersion: 1,
  artifactRevision: 2,
  projectId: 'project-alpha',
  targetType: 'requirement',
  status: 'succeeded',
  idempotencyKey: 'asset-promotion-401',
  requestHash: 'e'.repeat(64),
  targetAssetId: 'REQ-ORDER-001',
  targetRevision: 1,
  targetVersionId: 'RV-ORDER-001-0001',
  createdBy: 'user',
  createdAt: '2026-11-19T01:40:00.000Z',
  updatedAt: '2026-11-19T01:41:00.000Z',
  revision: 2,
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
  projectLinks: [{ linkId: '00000000-0000-4000-8000-000000000501', workId: '00000000-0000-4000-8000-000000000001', projectId: 'project-alpha', relationType: 'primary', isPrimary: true, linkedAt: '2026-11-19T00:00:00.000Z', linkedBy: 'user', revision: 1 }],
  plans: [],
  steps: [],
  runs: [],
  artifacts: [artifact()],
  artifactDecisions: [decision(), promotionDecision()],
  artifactPromotions: [promotion()],
  createdBy: 'user',
  createdAt: '2026-11-19T00:00:00.000Z',
  updatedAt: '2026-11-19T02:00:00.000Z',
  revision: 3,
  statusHistory: [],
  labels: [],
  ...patch,
})

const render = (value: Work) => renderToStaticMarkup(React.createElement(WorkArtifactSection, {
  api: { listWorkArtifacts: vi.fn().mockResolvedValue({ ok: true, value: value.artifacts }) } as unknown as WorkbenchRemote,
  work: value,
  onWorkUpdated: vi.fn(),
}))

describe('Work Artifact version and promotion UI', () => {
  it('shows immutable versions, source references, review decisions and formal asset identity', () => {
    const html = render(work())
    for (const label of ['成果与正式资产', '不可变版本', '项目资产', 'req-v1', '评审决策', '已批准', '正式资产晋升', '已晋升', 'REQ-ORDER-001', 'RV-ORDER-001-0001']) {
      expect(html).toContain(label)
    }
    expect(html).toContain('SHA256')
    expect(html).toContain('project-alpha')
  })

  it('offers human review submission for generated Artifacts without inventing a promotion', () => {
    const generated = artifact({
      status: 'generated',
      versions: [{ ...artifact().versions[0], status: 'generated' }],
    })
    const html = render(work({ artifacts: [generated], artifactDecisions: [], artifactPromotions: [] }))
    expect(html).toContain('提交评审')
    expect(html).toContain('尚未提交人工评审')
    expect(html).toContain('尚未晋升到 Project 正式资产')
  })

  it('keeps a failed promotion visible with its source error instead of presenting it as a success', () => {
    const failed: ArtifactPromotion = {
      promotionId: '00000000-0000-4000-8000-000000000401', decisionId: '00000000-0000-4000-8000-000000000202',
      workId: '00000000-0000-4000-8000-000000000001', artifactId: '00000000-0000-4000-8000-000000000101',
      artifactVersion: 1, artifactRevision: 2, projectId: 'project-alpha', targetType: 'requirement', status: 'failed',
      idempotencyKey: 'asset-promotion-401', requestHash: 'e'.repeat(64), errorCode: 'PROJECT_ASSET_PROMOTION_FAILED',
      errorMessage: '项目写入被拒绝', createdBy: 'user', createdAt: '2026-11-19T01:40:00.000Z',
      updatedAt: '2026-11-19T01:41:00.000Z', revision: 2,
    }
    const html = render(work({ artifactPromotions: [failed] }))
    expect(html).toContain('晋升失败')
    expect(html).toContain('PROJECT_ASSET_PROMOTION_FAILED')
    expect(html).toContain('项目写入被拒绝')
    expect(html).not.toContain('已晋升')
  })
})
