import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ArtifactPromotionService } from '../../src/work/promotion.ts'
import type { ArtifactPromotionPorts } from '../../src/work/promotion.ts'
import type { Artifact, ArtifactPromotion, Work } from '../../src/work/model.ts'

/**
 * Promotion 编排脱离 Host 后可独立验证：四种目标资产、外部写入失败归档、幂等重放与写前复核，
 * 都不需要起 Runtime 或伪造 Remote 调用。
 */
interface PromotionHarness {
  service: ArtifactPromotionService
  state: {
    getWorkCalls: number
    prepareCalls: number
    completeCalls: unknown[]
    requirementWrites: Record<string, unknown>[]
    ledgerWrites: { kind: string; projectId: string; body: Record<string, unknown> }[]
    indexWrites: Record<string, unknown>[]
  }
  overrides: Partial<ArtifactPromotionPorts>
  work: Work
  artifact: Artifact
  patch(mutate: (work: Work, artifact: Artifact) => void): void
}

const WORK_ID = randomUUID()
const ARTIFACT_ID = randomUUID()
const PROMOTION_ID = randomUUID()

function harness(type: Artifact['type'] = 'document'): PromotionHarness {
  const state: PromotionHarness['state'] = {
    getWorkCalls: 0, prepareCalls: 0, completeCalls: [], requirementWrites: [], ledgerWrites: [], indexWrites: [],
  }
  const work = {
    workId: WORK_ID, revision: 6, status: 'active',
    projectLinks: [{ projectId: 'project-alpha', relationType: 'context', isPrimary: false }],
  } as unknown as Work
  const artifact = {
    artifactId: ARTIFACT_ID, type, status: 'accepted', revision: 4, latestVersion: 1,
    versions: [{ version: 1 }],
  } as unknown as Artifact

  const overrides: Partial<ArtifactPromotionPorts> = {}

  const ports: ArtifactPromotionPorts = {
    getWork: async id => { state.getWorkCalls += 1; return id === WORK_ID ? work : null },
    getArtifact: async (workId, artifactId) => workId === WORK_ID && artifactId === ARTIFACT_ID ? artifact : null,
    preparePromotion: async () => {
      state.prepareCalls += 1
      return {
        promotionId: PROMOTION_ID, status: 'prepared', revision: 1,
        decisionId: randomUUID(), artifactRevision: 4,
      } as unknown as ArtifactPromotion
    },
    completePromotion: async request => {
      state.completeCalls.push(request)
      return { promotionId: PROMOTION_ID, status: request.status } as unknown as ArtifactPromotion
    },
    projectRegistered: async projectId => projectId === 'project-alpha',
    createRequirementDraft: async request => {
      state.requirementWrites.push(request)
      return { requirementId: 'REQ-2026-001', requirementVersionId: 'REQ-VER-001', revision: 1 }
    },
    writeLedger: async (kind, projectId, body) => {
      state.ledgerWrites.push({ kind, projectId, body })
      const id = kind === 'create-defect' ? 'BUG-2026-001' : 'PROP-2026-001'
      return { ok: true, rowJson: JSON.stringify({ id, revision: 1 }) }
    },
    indexUiBaseline: async (projectId, body) => {
      state.indexWrites.push({ projectId, ...body })
      return { ok: true, indexPath: 'ui/index.json', revision: 3 }
    },
  }

  const service = new ArtifactPromotionService({
    getWork: (...args) => (overrides.getWork ?? ports.getWork)(...args),
    getArtifact: (...args) => (overrides.getArtifact ?? ports.getArtifact)(...args),
    preparePromotion: (...args) => (overrides.preparePromotion ?? ports.preparePromotion)(...args),
    completePromotion: (...args) => (overrides.completePromotion ?? ports.completePromotion)(...args),
    projectRegistered: (...args) => (overrides.projectRegistered ?? ports.projectRegistered)(...args),
    createRequirementDraft: (...args) => (overrides.createRequirementDraft ?? ports.createRequirementDraft)(...args),
    writeLedger: (...args) => (overrides.writeLedger ?? ports.writeLedger)(...args),
    indexUiBaseline: (...args) => (overrides.indexUiBaseline ?? ports.indexUiBaseline)(...args),
  })

  return {
    service, state, overrides, work, artifact,
    patch: (mutate) => { mutate(work, artifact) },
  }
}

function promotionRequest(targetType: 'requirement' | 'proposal' | 'defect' | 'ui_baseline') {
  const base = {
    workId: WORK_ID, artifactId: ARTIFACT_ID,
    expectedWorkRevision: 6, expectedArtifactRevision: 4, artifactVersion: 1,
    projectId: 'project-alpha', idempotencyKey: 'promotion-' + targetType + '-0001',
    rationale: 'Promote the reviewed artifact',
  }
  if (targetType === 'requirement') return { ...base, targetType, payload: { expectedRevision: 0, moduleId: 'orders', title: 'Order payment flow' } }
  if (targetType === 'proposal') return { ...base, targetType, payload: { title: 'Payment plan', description: 'Iterate the payment flow' } }
  if (targetType === 'defect') return { ...base, targetType, payload: { title: 'Payment stuck', severity: 'high' as const, expected: 'paid', actual: 'pending', evidence: ['run://failure/report.json'] } }
  return { ...base, targetType, payload: { designId: 'UI-ORDER-01', designVersion: 2, manifestChecksum: 'a'.repeat(64) } }
}

describe('ArtifactPromotionService', () => {
  it('writes a Requirement draft and records the completed Promotion', async () => {
    const host = harness('document')
    await host.service.promote(promotionRequest('requirement'))
    expect(host.state.requirementWrites).toHaveLength(1)
    expect(host.state.requirementWrites[0]).toMatchObject({
      projectId: 'project-alpha', idempotencyKey: 'promotion-requirement-0001',
      source: expect.stringContaining(`work://${WORK_ID}/artifacts/${ARTIFACT_ID}/versions/1?decision=`),
    })
    expect(host.state.completeCalls[0]).toMatchObject({
      status: 'succeeded', targetAssetId: 'REQ-2026-001', targetRevision: 1, targetVersionId: 'REQ-VER-001',
    })
  })

  it('writes a Proposal through the ledger writer', async () => {
    const host = harness('analysis')
    await host.service.promote(promotionRequest('proposal'))
    expect(host.state.ledgerWrites[0]).toMatchObject({
      kind: 'create-proposal', projectId: 'project-alpha',
      body: { title: 'Payment plan', source: expect.stringContaining('work://') },
    })
    expect(host.state.completeCalls[0]).toMatchObject({ status: 'succeeded', targetAssetId: 'PROP-2026-001' })
  })

  it('writes a Defect and appends the Promotion source to the evidence', async () => {
    const host = harness('test_report')
    await host.service.promote(promotionRequest('defect'))
    const body = host.state.ledgerWrites[0]!.body
    expect(host.state.ledgerWrites[0]).toMatchObject({ kind: 'create-defect' })
    expect(body.evidence).toEqual(['run://failure/report.json', expect.stringContaining('work://')])
    expect(host.state.completeCalls[0]).toMatchObject({ status: 'succeeded', targetAssetId: 'BUG-2026-001' })
  })

  it('indexes a UI baseline and prefixes the resulting asset id', async () => {
    const host = harness('code_change')
    await host.service.promote(promotionRequest('ui_baseline'))
    expect(host.state.indexWrites[0]).toMatchObject({
      projectId: 'project-alpha', workId: WORK_ID, artifactId: ARTIFACT_ID, artifactVersion: 1,
    })
    expect(host.state.completeCalls[0]).toMatchObject({
      status: 'succeeded', targetAssetId: 'ui-design:ui/index.json', targetRevision: 3,
    })
  })

  it('archives a failed Promotion when the external write throws', async () => {
    const host = harness('document')
    host.overrides.createRequirementDraft = async () => { throw new Error('Temporary Project service failure') }
    await host.service.promote(promotionRequest('requirement'))
    expect(host.state.completeCalls[0]).toMatchObject({
      status: 'failed', errorCode: 'PROJECT_ASSET_PROMOTION_FAILED', errorMessage: 'Temporary Project service failure',
    })
  })

  it('archives a failed Promotion when the writer returns an incomplete identity', async () => {
    const host = harness('code_change')
    host.overrides.indexUiBaseline = async () => ({ ok: true })
    await host.service.promote(promotionRequest('ui_baseline'))
    expect(host.state.completeCalls[0]).toMatchObject({
      status: 'failed', errorCode: 'PROJECT_ASSET_PROMOTION_FAILED',
      errorMessage: expect.stringContaining('incomplete'),
    })
  })

  it('returns the existing Promotion on an idempotent replay without writing again', async () => {
    const host = harness('document')
    host.overrides.preparePromotion = async () => ({
      promotionId: PROMOTION_ID, status: 'succeeded', revision: 2, decisionId: randomUUID(), artifactRevision: 4,
    } as unknown as ArtifactPromotion)
    const replayed = await host.service.promote(promotionRequest('requirement'))
    expect(replayed).toMatchObject({ status: 'succeeded' })
    expect(host.state.requirementWrites).toHaveLength(0)
    expect(host.state.completeCalls).toHaveLength(0)
  })

  it('re-checks the Work and Artifact after preparing the Promotion', async () => {
    const terminal = harness('document')
    let reads = 0
    terminal.overrides.getWork = async () => {
      reads += 1
      return reads === 1 ? terminal.work : { ...terminal.work, status: 'completed' } as unknown as Work
    }
    await terminal.service.promote(promotionRequest('requirement'))
    expect(terminal.state.requirementWrites).toHaveLength(0)
    expect(terminal.state.completeCalls[0]).toMatchObject({
      status: 'failed', errorMessage: 'Work became terminal before Project Asset promotion',
    })

    const unlinked = harness('document')
    let workReads = 0
    unlinked.overrides.getWork = async () => {
      workReads += 1
      return workReads === 1 ? unlinked.work : { ...unlinked.work, projectLinks: [] } as unknown as Work
    }
    await unlinked.service.promote(promotionRequest('requirement'))
    expect(unlinked.state.completeCalls[0]).toMatchObject({
      status: 'failed', errorMessage: 'Promotion Project was unlinked from the Work before the write',
    })

    const mutated = harness('document')
    let artifactReads = 0
    mutated.overrides.getArtifact = async () => {
      artifactReads += 1
      return artifactReads === 1 ? mutated.artifact : { ...mutated.artifact, revision: 9 } as unknown as Artifact
    }
    await mutated.service.promote(promotionRequest('requirement'))
    expect(mutated.state.completeCalls[0]).toMatchObject({
      status: 'failed', errorMessage: 'Accepted Artifact version changed before Project Asset promotion',
    })
  })

  it('rejects a Promotion whose Artifact type does not match the target', async () => {
    const host = harness('analysis')
    await expect(host.service.promote(promotionRequest('requirement')))
      .rejects.toThrow('Requirement promotion requires a document Artifact')
    expect(host.state.prepareCalls).toBe(0)
  })

  it('rejects a Promotion target Project that is not registered', async () => {
    const host = harness('document')
    host.overrides.projectRegistered = async () => false
    await expect(host.service.promote(promotionRequest('requirement')))
      .rejects.toThrow('Promotion Project is not registered in the current workspace')
    expect(host.state.prepareCalls).toBe(0)
  })
})
