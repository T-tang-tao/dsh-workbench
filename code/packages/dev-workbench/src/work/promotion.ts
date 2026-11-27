import { createHash } from 'node:crypto'
import { artifactPromotionRequestSchema } from './model.ts'
import type { Artifact, ArtifactPromotion, ArtifactPromotionCompleteRequest, ArtifactPromotionPrepareRequest, ArtifactPromotionRequest, Work } from './model.ts'

/** Host 提供给 Promotion 编排的能力；Remote 只做身份与错误映射，不再承载跨领域流程。 */
export interface ArtifactPromotionPorts {
  getWork(workId: string): Promise<Work | null>
  getArtifact(workId: string, artifactId: string): Promise<Artifact | null>
  preparePromotion(request: ArtifactPromotionPrepareRequest, actor: string): Promise<ArtifactPromotion>
  completePromotion(request: ArtifactPromotionCompleteRequest): Promise<ArtifactPromotion>
  projectRegistered(projectId: string): Promise<boolean>
  createRequirementDraft(request: Record<string, unknown>): Promise<{ requirementId?: string; entityId?: string; revision?: number; requirementVersionId?: string; versionId?: string }>
  writeLedger(kind: 'create-proposal' | 'create-defect', projectId: string, body: Record<string, unknown>): Promise<{ ok: boolean; rowJson?: string; errorCode?: string; errorMessage?: string }>
  indexUiBaseline(projectId: string, body: Record<string, unknown>): Promise<{ ok: boolean; error?: { code?: string; message?: string }; indexPath?: string; revision?: number }>
}

const PROMOTION_ASSET_TYPES = {
  requirement: 'document',
  proposal: 'analysis',
  defect: 'test_report',
  ui_baseline: 'code_change',
} as const

/**
 * Artifact → Project Asset 的跨领域应用用例。
 *
 * 之前这一段直接写在 Host RPC 里，协议适配、权限、Work/Artifact 读取、类型校验、
 * 外部资产写入与失败归档混在一起。现在 Host 只传可信身份和请求，流程与补偿都在这里。
 *
 * crash window：外部资产可能已写入而 Promotion 尚未落盘。这里按「外部写入成功即记录
 * targetAssetId」处理；重复请求命中同一 idempotencyKey 时，下游按要求复用同一资产，
 * 因此重试不会产生第二份资产。
 */
export class ArtifactPromotionService {
  constructor(private readonly ports: ArtifactPromotionPorts) {}

  async promote(input: ArtifactPromotionRequest): Promise<ArtifactPromotion> {
    const request = artifactPromotionRequestSchema.parse(input)
    const work = await this.ports.getWork(request.workId)
    if (!work) throw new Error('Work not found: ' + request.workId)
    const artifact = await this.ports.getArtifact(request.workId, request.artifactId)
    if (!artifact) throw new Error('Artifact not found: ' + request.artifactId)
    const expectedType = PROMOTION_ASSET_TYPES[request.targetType]
    if (artifact.type !== expectedType) {
      const label = { requirement: 'Requirement', proposal: 'Proposal', defect: 'Defect', ui_baseline: 'UI baseline' }[request.targetType]
      throw new Error(`${label} promotion requires a ${expectedType} Artifact`)
    }
    const version = artifact.versions.find(item => item.version === request.artifactVersion)
    if (!version) throw new Error('Artifact version not found: ' + request.artifactVersion)
    if (!await this.ports.projectRegistered(request.projectId)) {
      throw new Error('Promotion Project is not registered in the current workspace')
    }
    const { expectedWorkRevision: _workRevision, expectedArtifactRevision: _artifactRevision, idempotencyKey: _idempotencyKey, ...promotionIntent } = request
    const requestHash = createHash('sha256').update(JSON.stringify(promotionIntent)).digest('hex')
    const promotion = await this.ports.preparePromotion({
      workId: request.workId, artifactId: request.artifactId,
      expectedWorkRevision: request.expectedWorkRevision, expectedArtifactRevision: request.expectedArtifactRevision,
      artifactVersion: request.artifactVersion, projectId: request.projectId, targetType: request.targetType,
      idempotencyKey: request.idempotencyKey, requestHash, rationale: request.rationale,
    }, 'user')
    // 幂等重放：上一次已经成功，直接返回既有 Promotion。
    if (promotion.status === 'succeeded') return promotion

    const sourceRef = `work://${request.workId}/artifacts/${request.artifactId}/versions/${request.artifactVersion}?decision=${promotion.decisionId}`
    let targetAssetId = ''
    let targetRevision = 0
    let targetVersionId: string | undefined
    let externalError: unknown
    try {
      // 写外部资产前重新核对：Promotion 准备与写入之间，Work 可能终态、项目被解绑或 Artifact 被改。
      if (!await this.ports.projectRegistered(request.projectId)) throw new Error('Promotion Project access was revoked before the write')
      const currentWork = await this.ports.getWork(request.workId)
      const currentArtifact = await this.ports.getArtifact(request.workId, request.artifactId)
      if (!currentWork || ['completed', 'canceled'].includes(currentWork.status)) throw new Error('Work became terminal before Project Asset promotion')
      if (!currentWork.projectLinks.some(link => link.projectId === request.projectId)) throw new Error('Promotion Project was unlinked from the Work before the write')
      if (!currentArtifact || currentArtifact.status !== 'accepted' || currentArtifact.revision !== promotion.artifactRevision || currentArtifact.latestVersion !== request.artifactVersion) {
        throw new Error('Accepted Artifact version changed before Project Asset promotion')
      }
      const payload = request.payload as Record<string, unknown>
      if (request.targetType === 'requirement') {
        const changes = payload.changes as Record<string, unknown> | undefined
        const result = await this.ports.createRequirementDraft({
          projectId: request.projectId, ...payload,
          ...(changes ? { changes: { ...changes, source: sourceRef } } : {}),
          source: sourceRef, idempotencyKey: request.idempotencyKey,
        })
        targetAssetId = result.requirementId ?? result.entityId ?? ''
        targetRevision = result.revision ?? 0
        targetVersionId = result.requirementVersionId ?? result.versionId
      } else if (request.targetType === 'proposal') {
        const result = await this.ports.writeLedger('create-proposal', request.projectId, {
          ...payload, source: sourceRef, idempotencyKey: request.idempotencyKey,
        })
        if (!result.ok) throw new Error(result.errorMessage ?? 'Proposal promotion failed: ' + result.errorCode)
        const row = JSON.parse(result.rowJson ?? '{}') as Record<string, unknown>
        targetAssetId = String(row.proposal_id ?? row.id ?? '')
        targetRevision = Number(row.revision ?? 1)
      } else if (request.targetType === 'defect') {
        const evidence = Array.isArray(payload.evidence) ? payload.evidence : []
        const result = await this.ports.writeLedger('create-defect', request.projectId, {
          ...payload, evidence: [...evidence, sourceRef], idempotencyKey: request.idempotencyKey,
        })
        if (!result.ok) throw new Error(result.errorMessage ?? 'Defect promotion failed: ' + result.errorCode)
        const row = JSON.parse(result.rowJson ?? '{}') as Record<string, unknown>
        targetAssetId = String(row.defect_id ?? row.id ?? '')
        targetRevision = Number(row.revision ?? 1)
      } else {
        const result = await this.ports.indexUiBaseline(request.projectId, {
          ...payload,
          workId: request.workId,
          artifactId: request.artifactId,
          artifactVersion: request.artifactVersion,
          artifactRevision: request.expectedArtifactRevision,
          decisionId: promotion.decisionId,
          sourceRef,
        })
        if (!result.ok) throw new Error(result.error?.message ?? 'UI baseline index promotion failed')
        if (!result.indexPath || !result.revision) throw new Error('UI baseline index promotion returned an incomplete result')
        targetAssetId = 'ui-design:' + result.indexPath
        targetRevision = result.revision
      }
      if (!targetAssetId || !Number.isFinite(targetRevision) || targetRevision <= 0) {
        throw new Error('Project asset service returned an incomplete target identity')
      }
    } catch (error) {
      externalError = error
    }
    const latest = await this.ports.getWork(request.workId)
    if (!latest) throw new Error('Work disappeared while recording Artifact promotion')
    return this.ports.completePromotion({
      workId: request.workId, promotionId: promotion.promotionId,
      expectedWorkRevision: latest.revision, expectedPromotionRevision: promotion.revision,
      status: externalError ? 'failed' : 'succeeded',
      ...(externalError ? {
        errorCode: 'PROJECT_ASSET_PROMOTION_FAILED',
        errorMessage: (externalError instanceof Error ? externalError.message : String(externalError)).slice(0, 2000),
      } : {
        targetAssetId, targetRevision, ...(targetVersionId ? { targetVersionId } : {}),
      }),
    })
  }
}
