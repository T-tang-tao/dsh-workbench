import { createHash } from 'node:crypto'
import type {
  Artifact,
  ArtifactVersion,
  Work,
} from '../work/model.js'
import type { WorkService } from '../work/service.js'
import type {
  GenerateUiHandoffRequest,
  ListUiDesignDraftsRequest,
  ReadUiDesignFileRequest,
  ReadUiDesignFileResult,
  RecordUiImpactRequest,
  RecordUiQaRequest,
  CreateUiVisualEditRequest,
  RegisterUiDesignVersionRequest,
  UiDesignCapabilities,
  UiDesignAssetSummary,
  UiDesignDraft,
  UiDesignManifestView,
  UiDesignVersionSummary,
  UiDesignVersionView,
  UiHandoffResult,
  UiImpactArtifactView,
  UiImpactRecord,
  UiQaReportView,
  UiRegisterResult,
  UiVisualEditView,
} from '../shared/ui-design.js'
import {
  impactFromMetadata,
  impactToMetadata,
  metadataScalarRecord,
  sourceRefsToWorkRefs,
  toManifestView,
  uiDesignManifestSchema,
  uiHandoffInputSchema,
  uiImpactInputSchema,
  uiListDraftsInputSchema,
  uiQaInputSchema,
  uiReadFileInputSchema,
  uiRegisterVersionInputSchema,
  uiVisualEditInputSchema,
} from './model.js'
import { PrototypeStore, UiDesignError } from './store.js'

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function idempotencyKey(prefix: string, payload: unknown): string {
  return `${prefix}-${sha256(JSON.stringify(payload)).slice(0, 48)}`
}

function latestVersion(artifact: Artifact): ArtifactVersion | undefined {
  return artifact.versions[artifact.versions.length - 1]
}

function uiKind(artifact: Artifact): string | undefined {
  const value = latestVersion(artifact)?.metadata.uiKind
  return typeof value === 'string' ? value : undefined
}

function uiDesignIdOf(artifact: Artifact): string | undefined {
  const value = latestVersion(artifact)?.metadata.designId
  return typeof value === 'string' ? value : undefined
}

function uiDesignVersionOf(artifact: Artifact): number | undefined {
  const value = latestVersion(artifact)?.metadata.designVersion
  return typeof value === 'number' ? value : undefined
}

/** Project membership of the Work alone is not evidence that an Artifact belongs to that project. */
function belongsToProject(artifact: Artifact, projectId: string): boolean {
  return latestVersion(artifact)?.metadata.projectId === projectId
}

function isQaForBaseline(artifact: Artifact, baseline: Artifact, projectId: string): boolean {
  const version = latestVersion(artifact)
  return uiKind(artifact) === 'qa_report' && belongsToProject(artifact, projectId)
    && uiDesignIdOf(artifact) === uiDesignIdOf(baseline)
    && uiDesignVersionOf(artifact) === uiDesignVersionOf(baseline)
    && version?.metadata.baselineArtifactId === baseline.artifactId
    && version.sourceRefs.some(ref => ref.sourceType === 'artifact' && ref.sourceId === baseline.artifactId && ref.sourceRevision === String(baseline.latestVersion))
}

function summaryOf(artifact: Artifact, version = latestVersion(artifact)): UiDesignVersionSummary | undefined {
  const designId = version?.metadata.designId
  const designVersion = version?.metadata.designVersion
  const kind = version?.metadata.uiKind
  if (!version || typeof designId !== 'string' || !designId || typeof designVersion !== 'number' || typeof kind !== 'string') return undefined
  const current = version.version === artifact.latestVersion
  return {
    designId,
    designVersion,
    artifactId: artifact.artifactId,
    artifactRevision: artifact.revision,
    artifactVersion: version.version,
    uiKind: kind,
    status: current ? artifact.status : 'superseded',
    title: kind === 'prototype' ? 'UI 原型 ' + designId + ' v' + designVersion : artifact.title,
    updatedAt: current ? artifact.updatedAt : version.createdAt,
    ...(version.checksum ? { checksum: version.checksum } : {}),
    ...(typeof version.metadata.manifestChecksum === 'string' ? { manifestChecksum: version.metadata.manifestChecksum } : {}),
  }
}

function impactOfArtifact(artifact: Artifact): UiImpactRecord | undefined {
  return impactFromMetadata(latestVersion(artifact)?.metadata)
}

function handoffMarkdown(input: {
  work: Work
  projectId: string
  designId: string
  version: number
  artifact: Artifact
  manifest: UiDesignManifestView
  stale: 'fresh' | 'stale' | 'unverified'
  staleReasons: string[]
}): string {
  const { work, projectId, designId, version, artifact, manifest, stale, staleReasons } = input
  const lines: string[] = [
    '# Developer Handoff',
    '',
    `- Work: ${work.workId} — ${work.title}`,
    `- Project: ${projectId}`,
    `- Design: ${designId} v${version}`,
    `- Artifact: ${artifact.artifactId} v${artifact.latestVersion} r${artifact.revision}`,
    `- Manifest checksum: ${manifest.manifestChecksum}`,
    `- Prototype commit: ${manifest.prototypeCommit || '未启用 Git 版本'}`,
    `- Handoff freshness: ${stale === 'fresh' ? 'fresh' : stale === 'stale' ? 'stale' : 'unverified（P1 未接入来源 revision 变更检测）'}`,
    ...(staleReasons.length ? ['', '## Stale reasons', ...staleReasons.map(reason => `- ${reason}`)] : []),
    '',
    '## Screens',
    '',
    '| Screen | Route | Purpose | States | Scenarios |',
    '|---|---|---|---|---|',
    ...manifest.screens.map(screen => `| ${screen.screenId} | ${screen.route} | ${screen.purpose.replaceAll('|', '\\|')} | ${screen.reachableStates.join(', ')} | ${screen.mockScenarioRefs.join(', ')} |`),
    '',
    '## Mock scenarios',
    '',
    '| Scenario | Category | Data source |',
    '|---|---|---|',
    ...manifest.mockScenarios.map(scenario => `| ${scenario.scenarioId} | ${scenario.category} | ${scenario.dataSource} |`),
    '',
    '## Viewports',
    '',
    manifest.viewports.length ? manifest.viewports.map(viewport => `- ${viewport}`).join('\n') : '- 未记录',
    '',
    '## Evidence',
    '',
    manifest.evidence.length
      ? manifest.evidence.map(evidence => `- ${evidence.path} (${evidence.screenId} / ${evidence.viewport} / ${evidence.scenario})`).join('\n')
      : '- 未提供截图证据；验收时必须标记 unverified',
    '',
    '## Source refs',
    '',
    manifest.sourceRefs.length
      ? manifest.sourceRefs.map(ref => `- ${ref.sourceType}: ${ref.sourceId}${ref.sourceRevision ? ' @ ' + ref.sourceRevision : ''}`).join('\n')
      : '- 未记录来源引用；禁止声称已满足来源需求',
    '',
    '## 禁止偏离项',
    '',
    '- 不得修改已批准基线的屏幕、组件契约、Mock 场景与 Token 语义而不记录设计变更。',
    '- 无法实现时提交设计变更请求，不静默偏离。',
    '- 本交接只描述设计输入；技术实现按项目工程规则决定。',
    '',
  ]
  return lines.join('\n')
}

export interface UiDesignServiceOptions {
  workService: WorkService
  projectRoot: (projectId: string) => Promise<string>
  now?: () => string
}

export class UiDesignService {
  private readonly store: PrototypeStore
  private readonly now: () => string

  constructor(private readonly options: UiDesignServiceOptions) {
    this.store = new PrototypeStore(options.projectRoot)
    this.now = options.now ?? (() => new Date().toISOString())
  }

  private async work(workId: string): Promise<Work> {
    const work = await this.options.workService.get(workId)
    if (!work) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Work not found: ' + workId)
    return work
  }

  private assertProject(work: Work, projectId: string): void {
    if (!work.projectLinks.some(link => link.projectId === projectId)) {
      throw new UiDesignError('UI_DESIGN_PERMISSION_DENIED', 'Project is not linked to this Work: ' + projectId)
    }
  }

  private async projectRoot(projectId: string): Promise<string> {
    try {
      return await this.options.projectRoot(projectId)
    } catch (error) {
      throw new UiDesignError('UI_DESIGN_PERMISSION_DENIED', 'Project is not registered or accessible: ' + projectId)
    }
  }

  async recordImpact(request: RecordUiImpactRequest, actor = 'user'): Promise<UiImpactArtifactView> {
    const input = uiImpactInputSchema.parse(request)
    const work = await this.work(input.workId)
    const existing = work.artifacts.find(artifact => uiKind(artifact) === 'impact')
    const nextVersion = existing ? existing.latestVersion + 1 : 1
    const record: UiImpactRecord = {
      level: input.level,
      reason: input.reason,
      screenIds: input.screenIds,
      missingContext: input.missingContext,
      sourceRefs: input.sourceRefs,
      recordedAt: this.now(),
      recordedBy: actor,
    }
    const metadata = impactToMetadata(record)
    const checksum = sha256(JSON.stringify(record))
    const sourceRefs = sourceRefsToWorkRefs('', input.sourceRefs)
    const expectedWorkRevision = input.expectedWorkRevision ?? work.revision
    if (existing) {
      const updated = await this.options.workService.appendArtifactVersion({
        workId: work.workId,
        artifactId: existing.artifactId,
        expectedWorkRevision,
        expectedArtifactRevision: existing.revision,
        idempotencyKey: idempotencyKey('ui-impact', { workId: work.workId, record }),
        locator: 'work://ui-impact/' + work.workId + '/' + nextVersion,
        checksum,
        sourceRefs,
        metadata,
      }, actor)
      return this.impactView(work.workId, updated)
    }
    const created = await this.options.workService.createArtifact({
      workId: work.workId,
      expectedWorkRevision,
      idempotencyKey: idempotencyKey('ui-impact', { workId: work.workId, record }),
      type: 'analysis',
      title: 'UI 影响判定',
      locator: 'work://ui-impact/' + work.workId + '/1',
      checksum,
      sourceRefs,
      metadata,
    }, actor)
    return this.impactView(work.workId, created)
  }

  private impactView(workId: string, artifact: Artifact): UiImpactArtifactView {
    const impact = impactOfArtifact(artifact)
    if (!impact) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Impact artifact has no impact metadata')
    return {
      workId,
      artifactId: artifact.artifactId,
      artifactVersion: artifact.latestVersion,
      artifactRevision: artifact.revision,
      status: artifact.status,
      impact,
    }
  }

  /** Read-only project projection of accepted Work design baselines; no copy of design bodies. */
  async listProjectAssets(projectId: string, actor = 'user', source?: import('../shared/ui-design.js').UiDesignAssetSource): Promise<UiDesignAssetSummary[]> {
    if (source && (!['requirement', 'product_document'].includes(source.sourceType) || typeof source.sourceId !== 'string' || !source.sourceId || source.sourceId.length > 1000)) {
      throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Invalid design source filter')
    }
    const works = await this.options.workService.listProjectWorks({ projectId, limit: 100 }, actor)
    const assets: UiDesignAssetSummary[] = []
    for (const work of works) {
      const accepted = (work.artifacts ?? [])
        .filter(artifact => artifact.status === 'accepted' && belongsToProject(artifact, projectId) && latestVersion(artifact)?.metadata.uiKind === 'prototype' && uiDesignIdOf(artifact) && uiDesignVersionOf(artifact) !== undefined)
        .sort((left, right) => (uiDesignVersionOf(right) ?? 0) - (uiDesignVersionOf(left) ?? 0))
      const seen = new Set<string>()
      for (const artifact of accepted) {
        const version = latestVersion(artifact)
        if (!version) continue
        const designId = uiDesignIdOf(artifact)
        const designVersion = uiDesignVersionOf(artifact)
        if (!designId || designVersion === undefined || seen.has(designId)) continue
        seen.add(designId)
        if (source?.sourceType === 'requirement' && !version.sourceRefs.some(ref => ref.sourceId === source.sourceId)) continue
        let integrity: 'verified' | 'stale' = 'verified'
        try {
          const { manifest } = await this.readAcceptedManifest(work, artifact, projectId, designId, designVersion)
          if (source && !manifest.sourceRefs.some(ref => ref.sourceType === source.sourceType &&
            (ref.sourceId === source.sourceId || source.sourceType === 'product_document' && ref.locator === source.sourceId))) continue
        } catch {
          // Historical approval is retained, but unverified bytes cannot establish a source association.
          if (source) continue
          integrity = 'stale'
        }
        const qa = work.artifacts
          .filter(item => isQaForBaseline(item, artifact, projectId))
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
        const qaResultValue = qa ? latestVersion(qa)?.metadata.result : undefined
        const qaResult = qaResultValue === 'pass' || qaResultValue === 'fail' || qaResultValue === 'blocked' || qaResultValue === 'unverified' ? qaResultValue : undefined
        const promotion = (work.artifactPromotions ?? []).find(item => item.artifactId === artifact.artifactId && item.artifactVersion === artifact.latestVersion && item.projectId === projectId && item.targetType === 'ui_baseline' && item.status === 'succeeded')
        assets.push({
          designId,
          designVersion,
          artifactId: artifact.artifactId,
          artifactVersion: artifact.latestVersion,
          artifactRevision: artifact.revision,
          workId: work.workId,
          workTitle: work.title,
          status: artifact.status,
          ...(version.checksum ? { checksum: version.checksum } : {}),
          ...(typeof version.metadata.manifestChecksum === 'string' ? { manifestChecksum: version.metadata.manifestChecksum } : {}),
          integrity,
          ...(integrity === 'stale' ? { qaResult: 'unverified' as const } : qaResult ? { qaResult } : {}),
          promoted: Boolean(promotion),
          ...(promotion ? { promotedRevision: promotion.targetRevision } : {}),
          updatedAt: artifact.updatedAt,
        })
      }
    }
    return assets.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.designVersion - left.designVersion)
  }

  async listVersions(workId: string): Promise<UiDesignVersionSummary[]> {
    const work = await this.work(workId)
    return work.artifacts
      .flatMap(artifact => uiKind(artifact) === 'prototype'
        ? artifact.versions.filter(version => version.metadata.uiKind === 'prototype'
          && version.metadata.designId === uiDesignIdOf(artifact)
          && version.metadata.projectId === latestVersion(artifact)?.metadata.projectId)
          .map(version => summaryOf(artifact, version))
        : [summaryOf(artifact)])
      .filter((item): item is UiDesignVersionSummary => Boolean(item))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.designVersion - left.designVersion)
  }

  async listDrafts(request: ListUiDesignDraftsRequest): Promise<UiDesignDraft[]> {
    const input = uiListDraftsInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    await this.projectRoot(input.projectId)
    const drafts = await this.store.listDrafts(input.projectId)
    const registered = new Set(
      work.artifacts
        .filter(artifact => uiKind(artifact) === 'prototype' && belongsToProject(artifact, input.projectId))
        .flatMap(artifact => artifact.versions.filter(version => version.metadata.uiKind === 'prototype'
          && version.metadata.projectId === input.projectId && version.metadata.designId === uiDesignIdOf(artifact))
          .map(version => `${version.metadata.designId}@${version.metadata.designVersion}`)),
    )
    return drafts.filter(draft => {
      const manifest = draft.manifest
      if (!manifest) return true
      if (manifest.workId !== work.workId || manifest.projectId !== input.projectId) {
        draft.warnings.push('Manifest workId/projectId does not match the current Work/project')
        return false
      }
      return !registered.has(`${draft.designId}@${draft.version}`)
    })
  }

  async registerVersion(request: RegisterUiDesignVersionRequest, actor = 'user'): Promise<UiRegisterResult> {
    const input = uiRegisterVersionInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    await this.projectRoot(input.projectId)
    if (input.studioDraft) {
      const draft = input.studioDraft
      const latest = work.artifacts.filter(artifact => uiKind(artifact) === 'prototype' && uiDesignIdOf(artifact) === input.designId)
        .sort((a, b) => (uiDesignVersionOf(b) ?? 0) - (uiDesignVersionOf(a) ?? 0))[0]
      if (input.expectedWorkRevision !== undefined && work.revision !== input.expectedWorkRevision ||
        !latest || !belongsToProject(latest, input.projectId) || latest.status !== 'accepted' ||
        uiDesignVersionOf(latest) !== draft.fromVersion || latestVersion(latest)?.checksum !== draft.expectedAcceptedChecksum) {
        throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Create a draft only from the latest confirmed prototype')
      }
      await this.store.forkStudioDraft({ ...draft, projectId: input.projectId, designId: input.designId, version: input.version,
        workId: work.workId, actor, now: this.now() })
    }
    const loaded = await this.store.readManifest(input.projectId, input.designId, input.version)
    const manifest = loaded.manifest
    if (manifest.workId !== work.workId) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Manifest workId does not match the registration Work')
    if (manifest.projectId !== input.projectId) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Manifest projectId does not match the registration project')
    const checksum = await this.store.checksumVersion(input.projectId, input.designId, input.version)
    // getVersion(workId, designId, version) is a legacy unscoped lookup. Do not allow an ambiguous ID within a Work.
    if (work.artifacts.some(artifact => uiKind(artifact) === 'prototype' && uiDesignIdOf(artifact) === input.designId && !belongsToProject(artifact, input.projectId))) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Design ID already belongs to another or unknown project in this Work')
    }
    const prototypes = work.artifacts
      .filter(artifact => uiKind(artifact) === 'prototype' && belongsToProject(artifact, input.projectId) && uiDesignIdOf(artifact) === input.designId)
      .sort((left, right) => (uiDesignVersionOf(right) ?? 0) - (uiDesignVersionOf(left) ?? 0))
    const existing = prototypes[0]
    const locked = existing ? ['submitted', 'under_review', 'archived', 'superseded'].includes(existing.status) : false
    if (locked) throw new UiDesignError('UI_DESIGN_VERSION_LOCKED', 'Current prototype Artifact is submitted, under review, archived or superseded; resolve it before creating another design version')
    const canAppend = existing?.status !== 'accepted'
    const expectedWorkRevision = input.expectedWorkRevision ?? work.revision
    if (existing) {
      const existingLatest = latestVersion(existing)
      const existingVersion = uiDesignVersionOf(existing)
      if (!existingLatest || existingVersion === undefined) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Existing prototype artifact has no design version metadata')
      if (existingVersion === input.version) {
        if (existingLatest.checksum === checksum) {
          return { artifactId: existing.artifactId, artifactVersion: existing.latestVersion, artifactRevision: existing.revision, designId: input.designId, designVersion: input.version, manifestChecksum: loaded.manifestChecksum, status: existing.status, warnings: [] }
        }
        throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Version ' + input.version + ' is already registered with a different checksum')
      }
    }
    const metadata = metadataScalarRecord({
      uiKind: 'prototype',
      designId: input.designId,
      designVersion: input.version,
      projectId: input.projectId,
      manifestChecksum: loaded.manifestChecksum,
      manifestPath: 'manifest.yaml',
      screenCount: manifest.screens.length,
      scenarioCount: manifest.mockScenarios.length,
      ...(manifest.prototypeCommit ? { prototypeCommit: manifest.prototypeCommit } : {}),
      ...(manifest.entryRoute ? { entryRoute: manifest.entryRoute } : {}),
      ...(typeof manifest.toolchain === 'string' ? { toolchain: manifest.toolchain } : {}),
    })
    const sourceRefs = sourceRefsToWorkRefs(input.projectId, manifest.sourceRefs)
    const key = input.idempotencyKey ?? idempotencyKey('ui-register', { workId: work.workId, designId: input.designId, version: input.version, checksum })
    if (existing && canAppend) {
      const latest = latestVersion(existing)
      const latestDesignVersion = uiDesignVersionOf(existing)
      if (!latest || latestDesignVersion === undefined) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Existing prototype artifact has no design version metadata')
      if (latestDesignVersion === input.version) {
        if (latest.checksum === checksum) {
          return { artifactId: existing.artifactId, artifactVersion: existing.latestVersion, artifactRevision: existing.revision, designId: input.designId, designVersion: input.version, manifestChecksum: loaded.manifestChecksum, status: existing.status, warnings: [] }
        }
        throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Version ' + input.version + ' is already registered with a different checksum')
      }
      if (input.version < latestDesignVersion) throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Design version ' + input.version + ' is older than the latest registered version')
      if (input.version > latestDesignVersion + 1) throw new UiDesignError('UI_DESIGN_VERSION_GAP', 'Design versions must be contiguous; expected ' + (latestDesignVersion + 1))
      const updated = await this.options.workService.appendArtifactVersion({
        workId: work.workId,
        artifactId: existing.artifactId,
        expectedWorkRevision,
        expectedArtifactRevision: existing.revision,
        idempotencyKey: key,
        locator: 'project://.dsh-workbench/ui-prototypes/' + input.designId + '/v' + input.version,
        checksum,
        sourceRefs,
        metadata,
      }, actor)
      return { artifactId: updated.artifactId, artifactVersion: updated.latestVersion, artifactRevision: updated.revision, designId: input.designId, designVersion: input.version, manifestChecksum: loaded.manifestChecksum, status: updated.status, warnings: [] }
    }
    if (existing) {
      const latestDesignVersion = uiDesignVersionOf(existing) ?? 0
      if (input.version < latestDesignVersion) throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Design version ' + input.version + ' is older than the latest registered version')
      if (input.version > latestDesignVersion + 1) throw new UiDesignError('UI_DESIGN_VERSION_GAP', 'Design versions must be contiguous; expected ' + (latestDesignVersion + 1))
    }
    const created = await this.options.workService.createArtifact({
      workId: work.workId,
      expectedWorkRevision,
      idempotencyKey: key,
      type: 'code_change',
      title: 'UI 原型 ' + input.designId + ' v' + input.version,
      locator: 'project://.dsh-workbench/ui-prototypes/' + input.designId + '/v' + input.version,
      checksum,
      sourceRefs,
      metadata,
    }, actor)
    return { artifactId: created.artifactId, artifactVersion: created.latestVersion, artifactRevision: created.revision, designId: input.designId, designVersion: input.version, manifestChecksum: loaded.manifestChecksum, status: created.status, warnings: [] }
  }

  async getVersion(workId: string, designId: string, version: number): Promise<UiDesignVersionView> {
    const work = await this.work(workId)
    const findVersion = (artifact: Artifact) => artifact.versions.find(item => item.metadata.uiKind === 'prototype'
      && item.metadata.designId === designId && item.metadata.designVersion === version
      && item.metadata.projectId === latestVersion(artifact)?.metadata.projectId)
    const artifact = work.artifacts.find(item => uiKind(item) === 'prototype' && uiDesignIdOf(item) === designId && findVersion(item))
    const registered = artifact && findVersion(artifact)
    if (!artifact || !registered) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Prototype artifact not found for ' + designId + ' v' + version)
    const summary = summaryOf(artifact, registered)
    if (!summary) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Prototype artifact has no design metadata')
    const projectId = String(registered.metadata.projectId ?? '')
    const warnings: string[] = []
    if (!projectId) {
      warnings.push('Prototype artifact has no project metadata; manifest cannot be read')
      return { summary, files: [], warnings }
    }
    try {
      this.assertProject(work, projectId)
      const loaded = await this.store.readManifest(projectId, designId, version)
      if (loaded.manifest.workId !== work.workId || loaded.manifest.projectId !== projectId) throw new UiDesignError('UI_DESIGN_MANIFEST_INVALID', 'Manifest Work/project mismatch')
      const manifest = toManifestView(loaded.manifest, loaded.manifestChecksum)
      if (registered.metadata.manifestChecksum && registered.metadata.manifestChecksum !== loaded.manifestChecksum) {
        warnings.push('Manifest checksum changed since registration')
      }
      try { await this.verifyRegisteredFiles(projectId, designId, version, registered.checksum, artifact.status === 'accepted' && registered.version === artifact.latestVersion) }
      catch (error) { warnings.push(error instanceof Error ? error.message : String(error)) }
      return { summary, manifest, files: await this.store.listVersionFiles(projectId, designId, version), warnings }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error))
      return { summary, files: [], warnings }
    }
  }

  async readFile(request: ReadUiDesignFileRequest): Promise<ReadUiDesignFileResult> {
    const input = uiReadFileInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    const artifact = work.artifacts.find(item => uiKind(item) === 'prototype' && belongsToProject(item, input.projectId) && uiDesignIdOf(item) === input.designId && item.versions.some(version => version.metadata.designVersion === input.version && version.metadata.projectId === input.projectId))
    if (!artifact) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Prototype artifact not found for ' + input.designId)
    const expected = input.expectedAcceptedChecksum
    if (expected && (artifact.status !== 'accepted' || uiDesignVersionOf(artifact) !== input.version || latestVersion(artifact)?.checksum !== expected)) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'This design is not the requested accepted baseline')
    }
    const verify = async () => {
      if (!expected) return
      const checksum = await this.store.checksumVersion(input.projectId, input.designId, input.version)
      if (checksum === expected) return
      // Handoff generation can add a single derivative after approval; it is never part of a confirmed read.
      if (input.path !== 'handoff.md' && await this.store.checksumVersion(input.projectId, input.designId, input.version, true) === expected) return
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Registered design files changed; review a new version before reading the baseline')
    }
    await verify()
    const file = await this.store.readVersionFile({
      projectId: input.projectId,
      designId: input.designId,
      version: input.version,
      path: input.path,
      encoding: input.encoding,
    })
    await verify()
    return { path: input.path, bytes: file.bytes, encoding: input.encoding, content: file.content, truncated: false }
  }

  private async verifyRegisteredFiles(projectId: string, designId: string, version: number, expected: string | undefined, allowHandoff: boolean): Promise<void> {
    if (expected && (await this.store.checksumVersion(projectId, designId, version) === expected ||
      allowHandoff && await this.store.checksumVersion(projectId, designId, version, true) === expected)) return
    throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Design files changed or cannot be verified; review a new design version')
  }

  /** Verify the latest accepted baseline for each project/design without mutating historical approval. */
  async verifyCompletionBaselines(work: Work): Promise<boolean> {
    const prototypes = work.artifacts.filter(artifact => artifact.status === 'accepted' && uiKind(artifact) === 'prototype')
      .sort((a, b) => (uiDesignVersionOf(b) ?? 0) - (uiDesignVersionOf(a) ?? 0))
    const seen = new Set<string>()
    for (const artifact of prototypes) {
      const projectId = latestVersion(artifact)?.metadata.projectId
      const designId = uiDesignIdOf(artifact)
      const version = uiDesignVersionOf(artifact)
      if (typeof projectId !== 'string' || !designId || version === undefined) return false
      const key = JSON.stringify([projectId, designId])
      if (seen.has(key)) continue
      seen.add(key)
      try { this.assertProject(work, projectId); await this.readAcceptedManifest(work, artifact, projectId, designId, version) }
      catch { return false }
    }
    return seen.size > 0
  }

  private async readAcceptedManifest(work: Work, artifact: Artifact, projectId: string, designId: string, version: number) {
    if (artifact.status !== 'accepted' || !belongsToProject(artifact, projectId) || uiDesignIdOf(artifact) !== designId || uiDesignVersionOf(artifact) !== version) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'This design is not the requested accepted baseline')
    }
    const loaded = await this.store.readManifest(projectId, designId, version)
    if (loaded.manifest.workId !== work.workId || loaded.manifest.projectId !== projectId || latestVersion(artifact)?.metadata.manifestChecksum !== loaded.manifestChecksum) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Registered design manifest changed; review a new design version before handoff or QA')
    }
    await this.verifyRegisteredFiles(projectId, designId, version, latestVersion(artifact)?.checksum, true)
    return loaded
  }

  /** Read the actual approved bytes before indexing a new project baseline. */
  async verifyPromotionBaseline(work: Work, artifact: Artifact, projectId: string, input: Record<string, unknown>) {
    this.assertProject(work, projectId)
    const designId = uiDesignIdOf(artifact)
    const version = uiDesignVersionOf(artifact)
    if (!designId || version === undefined || input.designId !== designId || input.designVersion !== version ||
      input.manifestChecksum !== latestVersion(artifact)?.metadata.manifestChecksum) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'Promotion does not refer to the registered approved baseline')
    }
    const { manifest } = await this.readAcceptedManifest(work, artifact, projectId, designId, version)
    return { screenIds: manifest.screens.map(screen => screen.screenId), requirementRefs: manifest.sourceRefs.map(ref => ref.sourceId) }
  }

  async generateHandoff(request: GenerateUiHandoffRequest, actor = 'user'): Promise<UiHandoffResult> {
    const input = uiHandoffInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    const accepted = work.artifacts
      .filter(item => uiKind(item) === 'prototype' && belongsToProject(item, input.projectId) && uiDesignIdOf(item) === input.designId && item.status === 'accepted' && (input.designVersion === undefined || uiDesignVersionOf(item) === input.designVersion))
      .sort((left, right) => (uiDesignVersionOf(right) ?? 0) - (uiDesignVersionOf(left) ?? 0))
    const artifact = accepted[0]
    if (!artifact) throw new UiDesignError('UI_DESIGN_BASELINE_REQUIRED', 'No accepted prototype artifact for ' + input.designId)
    const version = uiDesignVersionOf(artifact)
    if (version === undefined) throw new UiDesignError('UI_DESIGN_BASELINE_REQUIRED', 'Accepted prototype has no design version')
    const loaded = await this.readAcceptedManifest(work, artifact, input.projectId, input.designId, version)
    const manifest = toManifestView(loaded.manifest, loaded.manifestChecksum)
    const staleReasons = ['P1 未接入来源需求 revision 与设计系统 revision 的实时变更检测；交接新鲜度标记为 unverified']
    const markdown = handoffMarkdown({
      work, projectId: input.projectId, designId: input.designId, version, artifact, manifest,
      stale: 'unverified', staleReasons,
    })
    const written = await this.store.writeHandoff(input.projectId, input.designId, version, markdown)
    await this.readAcceptedManifest(work, artifact, input.projectId, input.designId, version)
    const existing = work.artifacts.find(item => uiKind(item) === 'handoff' && belongsToProject(item, input.projectId) && uiDesignIdOf(item) === input.designId && uiDesignVersionOf(item) === version)
    const expectedWorkRevision = input.expectedWorkRevision ?? work.revision
    const locator = 'project://.dsh-workbench/ui-prototypes/' + input.designId + '/v' + version + '/' + written.path + '#' + written.checksum.slice(0, 12)
    const metadata = metadataScalarRecord({
      uiKind: 'handoff',
      designId: input.designId,
      designVersion: version,
      projectId: input.projectId,
      baselineArtifactId: artifact.artifactId,
      baselineArtifactVersion: artifact.latestVersion,
      freshness: 'unverified',
    })
    const sourceRefs = [...sourceRefsToWorkRefs(input.projectId, manifest.sourceRefs), { sourceType: 'artifact' as const, sourceId: artifact.artifactId, sourceRevision: String(artifact.latestVersion) }]
    if (existing) {
      const updated = await this.options.workService.appendArtifactVersion({
        workId: work.workId,
        artifactId: existing.artifactId,
        expectedWorkRevision,
        expectedArtifactRevision: existing.revision,
        idempotencyKey: idempotencyKey('ui-handoff', { workId: work.workId, designId: input.designId, version, checksum: written.checksum }),
        locator,
        checksum: written.checksum,
        sourceRefs,
        metadata,
      }, actor)
      return { artifactId: updated.artifactId, artifactVersion: updated.latestVersion, artifactRevision: updated.revision, path: written.path, checksum: written.checksum, stale: 'unverified', staleReasons }
    }
    const created = await this.options.workService.createArtifact({
      workId: work.workId,
      expectedWorkRevision,
      idempotencyKey: idempotencyKey('ui-handoff', { workId: work.workId, designId: input.designId, version, checksum: written.checksum }),
      type: 'document',
      title: 'UI 开发交接 ' + input.designId + ' v' + version,
      locator,
      checksum: written.checksum,
      sourceRefs,
      metadata,
    }, actor)
    return { artifactId: created.artifactId, artifactVersion: created.latestVersion, artifactRevision: created.revision, path: written.path, checksum: written.checksum, stale: 'unverified', staleReasons }
  }

  async recordQa(request: RecordUiQaRequest, actor = 'user'): Promise<UiQaReportView> {
    const input = uiQaInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    await this.projectRoot(input.projectId)
    const baseline = work.artifacts
      .filter(artifact => uiKind(artifact) === 'prototype' && belongsToProject(artifact, input.projectId) && uiDesignIdOf(artifact) === input.designId && artifact.status === 'accepted' && (input.designVersion === undefined || uiDesignVersionOf(artifact) === input.designVersion))
      .sort((left, right) => (uiDesignVersionOf(right) ?? 0) - (uiDesignVersionOf(left) ?? 0))[0]
    if (!baseline) throw new UiDesignError('UI_DESIGN_BASELINE_REQUIRED', 'UI QA requires an accepted design baseline')
    const designVersion = uiDesignVersionOf(baseline)
    if (designVersion === undefined) throw new UiDesignError('UI_DESIGN_BASELINE_REQUIRED', 'Accepted design baseline has no version')
    await this.readAcceptedManifest(work, baseline, input.projectId, input.designId, designVersion)
    const result: UiQaReportView['result'] = input.browser !== 'used'
      ? 'blocked'
      : input.findings.some(finding => finding.severity === 'blocker' || finding.classification === 'implementation-regression' || finding.classification === 'design-baseline-change-required')
        ? 'fail'
        : input.findings.some(finding => finding.classification === 'environment-noise' || finding.classification === 'inconclusive')
          ? 'unverified'
          : 'pass'
    const record = {
      designId: input.designId,
      designVersion,
      result,
      browser: input.browser,
      summary: input.summary,
      findings: input.findings,
      evidence: input.evidence,
      recordedAt: this.now(),
      recordedBy: actor,
    }
    const boundRecord = { ...record, projectId: input.projectId, baselineArtifactId: baseline.artifactId, baselineArtifactVersion: baseline.latestVersion }
    const checksum = sha256(JSON.stringify(boundRecord))
    const metadata = metadataScalarRecord({
      uiKind: 'qa_report',
      designId: input.designId,
      designVersion,
      projectId: input.projectId,
      baselineArtifactId: baseline.artifactId,
      baselineArtifactVersion: baseline.latestVersion,
      result,
      browser: input.browser,
      summary: input.summary,
      findings: JSON.stringify(input.findings),
      evidence: JSON.stringify(input.evidence),
      recordedAt: record.recordedAt,
      recordedBy: record.recordedBy,
    })
    const sourceRefs = [{ sourceType: 'artifact' as const, sourceId: baseline.artifactId, sourceRevision: String(baseline.latestVersion) }]
    const existing = work.artifacts.find(artifact => isQaForBaseline(artifact, baseline, input.projectId))
    const expectedWorkRevision = work.revision
    const key = idempotencyKey('ui-qa', boundRecord)
    const locator = 'work://ui-qa/' + work.workId + '/' + input.designId + '/v' + designVersion + '/' + checksum.slice(0, 12)
    if (existing) {
      const updated = await this.options.workService.appendArtifactVersion({
        workId: work.workId,
        artifactId: existing.artifactId,
        expectedWorkRevision,
        expectedArtifactRevision: existing.revision,
        idempotencyKey: key,
        locator,
        checksum,
        sourceRefs,
        metadata,
      }, actor)
      return this.qaView(work.workId, updated, record)
    }
    const created = await this.options.workService.createArtifact({
      workId: work.workId,
      expectedWorkRevision,
      idempotencyKey: key,
      type: 'document',
      title: 'UI 验收 ' + input.designId + ' v' + designVersion,
      locator,
      checksum,
      sourceRefs,
      metadata,
    }, actor)
    return this.qaView(work.workId, created, record)
  }

  private qaView(workId: string, artifact: Artifact, record: Omit<UiQaReportView, 'artifactId' | 'artifactVersion' | 'artifactRevision' | 'workId'>): UiQaReportView {
    return {
      workId,
      artifactId: artifact.artifactId,
      artifactVersion: artifact.latestVersion,
      artifactRevision: artifact.revision,
      ...record,
    }
  }

  async createVisualEdit(request: CreateUiVisualEditRequest, actor = 'user'): Promise<UiVisualEditView> {
    const input = uiVisualEditInputSchema.parse(request)
    const work = await this.work(input.workId)
    this.assertProject(work, input.projectId)
    await this.projectRoot(input.projectId)
    const prototype = work.artifacts.find(artifact => uiKind(artifact) === 'prototype' && belongsToProject(artifact, input.projectId) && uiDesignIdOf(artifact) === input.designId && uiDesignVersionOf(artifact) === input.designVersion)
    if (!prototype) throw new UiDesignError('UI_DESIGN_NOT_FOUND', 'Registered prototype version not found for visual edit')
    const loaded = input.expectedManifestChecksum
      ? await this.readAcceptedManifest(work, prototype, input.projectId, input.designId, input.designVersion)
      : await this.store.readManifest(input.projectId, input.designId, input.designVersion)
    if (input.expectedManifestChecksum && (prototype.status !== 'accepted' || input.expectedManifestChecksum !== loaded.manifestChecksum)) {
      throw new UiDesignError('UI_DESIGN_REVISION_CONFLICT', 'The selected design baseline has changed')
    }
    const nodes = new Set(loaded.manifest.screens.flatMap(screen => screen.stableNodeIds))
    if (input.target.nodeId && !nodes.has(input.target.nodeId)) {
      throw new UiDesignError('UI_DESIGN_NODE_NOT_FOUND', 'Stable node ID is not in the registered manifest: ' + input.target.nodeId)
    }
    const allowed = input.scope.allowedNodeIds.length ? input.scope.allowedNodeIds : (input.target.nodeId ? [input.target.nodeId] : [])
    if (input.target.nodeId && input.scope.protectedNodeIds.includes(input.target.nodeId)) {
      throw new UiDesignError('UI_DESIGN_SCOPE_INVALID', 'Selected target is inside the protected scope')
    }
    if (input.target.nodeId && allowed.length && !allowed.includes(input.target.nodeId)) {
      throw new UiDesignError('UI_DESIGN_SCOPE_INVALID', 'Selected target is outside the allowed scope')
    }
    const scope = { ...input.scope, allowedNodeIds: allowed }
    const record = {
      designId: input.designId,
      designVersion: input.designVersion,
      target: input.target,
      instruction: input.instruction,
      scope,
      expectedOutcome: input.expectedOutcome,
      status: 'proposed',
      recordedAt: this.now(),
      recordedBy: actor,
    }
    const checksum = sha256(JSON.stringify(record))
    const metadata = metadataScalarRecord({
      uiKind: 'visual_edit',
      designId: input.designId,
      designVersion: input.designVersion,
      projectId: input.projectId,
      target: JSON.stringify(input.target),
      scope: JSON.stringify(scope),
      instruction: input.instruction,
      expectedOutcome: JSON.stringify(input.expectedOutcome),
      status: 'proposed',
      recordedAt: record.recordedAt,
      recordedBy: record.recordedBy,
    })
    const sourceRefs = [{ sourceType: 'artifact' as const, sourceId: prototype.artifactId, sourceRevision: String(prototype.latestVersion) }]
    const existing = work.artifacts.find(artifact => uiKind(artifact) === 'visual_edit' && belongsToProject(artifact, input.projectId) && uiDesignIdOf(artifact) === input.designId && uiDesignVersionOf(artifact) === input.designVersion)
    const expectedWorkRevision = work.revision
    const key = idempotencyKey('ui-visual-edit', record)
    const locator = 'work://ui-visual-edit/' + work.workId + '/' + input.designId + '/v' + input.designVersion + '/' + checksum.slice(0, 12)
    const updated = existing
      ? await this.options.workService.appendArtifactVersion({
          workId: work.workId, artifactId: existing.artifactId, expectedWorkRevision,
          expectedArtifactRevision: existing.revision, idempotencyKey: key,
          locator, checksum, sourceRefs, metadata,
        }, actor)
      : await this.options.workService.createArtifact({
          workId: work.workId, expectedWorkRevision, idempotencyKey: key, type: 'analysis',
          title: 'UI 视觉微调 ' + input.designId + ' v' + input.designVersion,
          locator, checksum, sourceRefs, metadata,
        }, actor)
    return {
      workId: work.workId,
      artifactId: updated.artifactId,
      artifactVersion: updated.latestVersion,
      artifactRevision: updated.revision,
      designId: input.designId,
      designVersion: input.designVersion,
      status: 'proposed',
      target: input.target,
      instruction: input.instruction,
      scope,
      expectedOutcome: input.expectedOutcome,
      recordedAt: record.recordedAt,
      recordedBy: actor,
    }
  }

  async capabilities(): Promise<UiDesignCapabilities> {
    return {
      store: 'available',
      preview: 'unavailable',
      browser: 'unknown',
      reason: 'P1 只交付静态截图与产物；实时预览需要 P0 安全能力探测通过后启用',
    }
  }
}
