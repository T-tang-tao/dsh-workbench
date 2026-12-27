import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkRecord } from '../../src/work/model.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import { UiDesignService } from '../../src/ui-design/service.ts'
import { PrototypeStore, UiDesignError } from '../../src/ui-design/store.ts'
import { sourceRefsToWorkRefs, impactFromMetadata, impactToMetadata, uiDesignManifestSchema, uiSafeRelativePathSchema } from '../../src/ui-design/model.ts'
import { artifactPromotionRequestSchema } from '../../src/work/model.ts'

const projectId = 'project-alpha'
const designId = 'UI-TEST001'
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

function workService(verifyUiBaseline?: (work: import('../../src/work/model.js').Work) => Promise<boolean>): WorkService {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => { records.delete(id) },
  }
  return new WorkService(repository, () => '2026-11-23T00:00:00.000Z', async () => true, async () => [], async () => true, verifyUiBaseline)
}

function manifest(workId: string): string {
  return `schemaVersion: 1
designId: ${designId}
workId: ${workId}
projectId: ${projectId}
version: 1
entryRoute: /settings
toolchain: react-18
screens:
  - screenId: SCR-SETTINGS
    name: 设置页
    route: /settings
    purpose: 修改工作区偏好
    reachableStates: [normal, empty, error]
    mockScenarioRefs: [normal, empty]
    viewports: [desktop]
    stableNodeIds: [screen.settings.form]
mockScenarios:
  - scenarioId: normal
    category: normal
    dataSource: schema-derived
    fixtureRefs: [mocks/scenarios/normal.json]
  - scenarioId: empty
    category: empty
    dataSource: synthetic
viewports: [desktop]
evidence:
  - screenId: SCR-SETTINGS
    viewport: desktop
    scenario: normal
    path: evidence/settings-normal.png
sourceRefs:
  - sourceType: requirement
    sourceId: DEV_WORKBENCH-REQ-020
    sourceRevision: '1'
`
}

describe('UI design schemas', () => {
  it('rejects unsafe relative paths', () => {
    expect(uiSafeRelativePathSchema.safeParse('../secret').success).toBe(false)
    expect(uiSafeRelativePathSchema.safeParse('C:/secret').success).toBe(false)
    expect(uiSafeRelativePathSchema.safeParse('/etc/passwd').success).toBe(false)
    expect(uiSafeRelativePathSchema.safeParse('evidence/shot.png').success).toBe(true)
  })

  it('rejects duplicate screen IDs and node IDs', () => {
    const base = {
      schemaVersion: 1, designId, workId: '00000000-0000-4000-8000-000000000001', projectId, version: 1,
      screens: [
        { screenId: 'SCR-A', name: 'A', route: '/a', purpose: 'A', stableNodeIds: ['n1'] },
        { screenId: 'SCR-A', name: 'B', route: '/b', purpose: 'B', stableNodeIds: ['n2'] },
      ],
    }
    expect(uiDesignManifestSchema.safeParse(base).success).toBe(false)
    const nodes = {
      ...base,
      screens: [
        { screenId: 'SCR-A', name: 'A', route: '/a', purpose: 'A', stableNodeIds: ['n1'] },
        { screenId: 'SCR-B', name: 'B', route: '/b', purpose: 'B', stableNodeIds: ['n1'] },
      ],
    }
    expect(uiDesignManifestSchema.safeParse(nodes).success).toBe(false)
  })

  it('scopes requirement references to the current project without inferring an unbound impact project', () => {
    const ref = { sourceType: 'requirement' as const, sourceId: 'REQ-1', sourceRevision: '7' }
    for (const project of ['alpha', 'beta']) {
      expect(sourceRefsToWorkRefs(project, [ref])).toEqual([{ ...ref, sourceType: 'project_asset', projectId: project }])
    }
    expect(sourceRefsToWorkRefs('', [ref])).toEqual([{ ...ref, sourceType: 'external' }])
  })

  it('round-trips impact metadata without losing arrays', () => {
    const record = {
      level: 'major' as const, reason: 'New settings page', screenIds: ['SCR-A'],
      missingContext: ['Q-01'], sourceRefs: [], recordedAt: '2026-11-23T00:00:00.000Z', recordedBy: 'agent:uiux',
    }
    const parsed = impactFromMetadata(impactToMetadata(record))
    expect(parsed?.level).toBe('major')
    expect(parsed?.screenIds).toEqual(['SCR-A'])
    expect(parsed?.missingContext).toEqual(['Q-01'])
  })

  it('accepts a ui_baseline promotion request with manifest checksum', () => {
    const parsed = artifactPromotionRequestSchema.safeParse({
      workId: '00000000-0000-4000-8000-000000000001',
      artifactId: '00000000-0000-4000-8000-000000000002',
      expectedWorkRevision: 3,
      expectedArtifactRevision: 2,
      artifactVersion: 1,
      projectId: projectId,
      targetType: 'ui_baseline',
      idempotencyKey: 'ui-baseline-promotion-01',
      rationale: 'Approved baseline',
      payload: { designId, designVersion: 1, manifestChecksum: 'f'.repeat(64) },
    })
    expect(parsed.success).toBe(true)
  })
})

describe('PrototypeStore', () => {
  it('forks an edited page into a new draft, preserving its confirmed baseline and other files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ui-draft-'))
    tempDirs.push(root)
    const workId = '00000000-0000-4000-8000-000000000001'
    const versionRoot = join(root, '.dsh-workbench', 'ui-prototypes', designId, 'v1')
    await mkdir(join(versionRoot, 'assets'), { recursive: true })
    await writeFile(join(versionRoot, 'manifest.yaml'), manifest(workId), 'utf8')
    await writeFile(join(versionRoot, 'index.html'), '<h1>Confirmed</h1>', 'utf8')
    await writeFile(join(versionRoot, 'assets', 'theme.css'), 'body{color:navy}', 'utf8')
    const store = new PrototypeStore(async () => root)
    const checksum = await store.checksumVersion(projectId, designId, 1)
    const input = { projectId, designId, workId, fromVersion: 1, version: 2, expectedAcceptedChecksum: checksum,
      path: 'index.html', html: '<h1>Draft</h1>', actor: 'tester', now: '2026-12-10T10:00:00Z' }
    await expect(store.forkStudioDraft({ ...input, expectedAcceptedChecksum: '0'.repeat(64) }))
      .rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await store.forkStudioDraft(input)
    await expect(store.forkStudioDraft({ ...input, html: '<h1>Other edit</h1>' }))
      .rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    expect(await store.checksumVersion(projectId, designId, 1)).toBe(checksum)
    const draft = await store.readManifest(projectId, designId, 2)
    expect(draft.manifest).toMatchObject({ previousVersion: 1, version: 2, evidence: [] })
    expect((await store.readVersionFile({ ...input, path: 'index.html', encoding: 'utf8' })).content).toBe('<h1>Draft</h1>')
    expect((await store.readVersionFile({ ...input, path: 'assets/theme.css', encoding: 'utf8' })).content).toBe('body{color:navy}')
  })

  it('reads a manifest, computes a stable checksum and rejects traversal', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'dsh-ui-store-'))
    tempDirs.push(projectRoot)
    const versionDir = join(projectRoot, '.dsh-workbench', 'ui-prototypes', designId, 'v1')
    await mkdir(join(versionDir, 'evidence'), { recursive: true })
    await writeFile(join(versionDir, 'manifest.yaml'), manifest('00000000-0000-4000-8000-000000000001'), 'utf8')
    await writeFile(join(versionDir, 'evidence', 'settings-normal.png'), 'png-bytes', 'utf8')
    const store = new PrototypeStore(async () => projectRoot)
    const loaded = await store.readManifest(projectId, designId, 1)
    expect(loaded.manifest.designId).toBe(designId)
    expect(loaded.manifest.screens[0]?.screenId).toBe('SCR-SETTINGS')
    const checksum = await store.checksumVersion(projectId, designId, 1)
    expect(checksum).toMatch(/^[a-f0-9]{64}$/)
    expect(await store.checksumVersion(projectId, designId, 1)).toBe(checksum)
    await expect(store.resolveInside(versionDir, '../outside.txt')).rejects.toBeInstanceOf(UiDesignError)
    await expect(store.resolveInside(versionDir, '/absolute.txt')).rejects.toBeInstanceOf(UiDesignError)
  })
})

describe('UiDesignService', () => {
  it('keeps prior registered drafts readable when a newer revision is appended', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'dsh-ui-registered-history-'))
    tempDirs.push(projectRoot)
    const work = workService()
    const service = new UiDesignService({ workService: work, projectRoot: async () => projectRoot })
    const created = await work.create({ idempotencyKey: 'ui-history-work-01', title: 'Draft history', goal: 'Keep each registered revision visible' })
    const workId = created.work.workId
    await work.linkProject({ workId, projectId, relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision })
    for (const version of [1, 2]) {
      const root = join(projectRoot, '.dsh-workbench', 'ui-prototypes', designId, 'v' + version)
      await mkdir(root, { recursive: true })
      await writeFile(join(root, 'manifest.yaml'), manifest(workId).replace('version: 1', 'version: ' + version), 'utf8')
      await writeFile(join(root, 'settings.html'), '<h1>Design revision ' + version + '</h1>', 'utf8')
    }
    const first = await service.registerVersion({ workId, projectId, designId, version: 1 })
    const next = await service.registerVersion({ workId, projectId, designId, version: 2 })
    expect(next.artifactId).toBe(first.artifactId)
    expect(await service.listVersions(workId)).toEqual([
      expect.objectContaining({ designVersion: 2, artifactVersion: 2, status: 'generated', title: 'UI 原型 ' + designId + ' v2' }),
      expect.objectContaining({ designVersion: 1, artifactVersion: 1, status: 'superseded', checksum: (await service.getVersion(workId, designId, 1)).summary.checksum }),
    ])
    expect((await service.getVersion(workId, designId, 1)).manifest?.version).toBe(1)
    expect((await service.readFile({ workId, projectId, designId, version: 1, path: 'settings.html', encoding: 'utf8' })).content).toContain('Design revision 1')
    expect(await service.listDrafts({ workId, projectId })).toEqual([])
  })


  it('records impact, registers a prototype, blocks completion without a baseline and generates a handoff after acceptance', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'dsh-ui-service-'))
    tempDirs.push(projectRoot)
    const work = workService(async candidate => service.verifyCompletionBaselines(candidate))
    const service: UiDesignService = new UiDesignService({ workService: work, projectRoot: async () => projectRoot })
    const created = await work.create({ idempotencyKey: 'ui-service-work-01', title: 'Settings design', goal: 'Design a settings page' })
    const workId = created.work.workId
    const linked = await work.linkProject({ workId, projectId, relationType: 'context', isPrimary: false, expectedWorkRevision: created.work.revision })

    const impact = await service.recordImpact({ workId, expectedWorkRevision: linked.revision, level: 'major', reason: 'New settings page' })
    expect(impact.impact.level).toBe('major')

    const versionDir = join(projectRoot, '.dsh-workbench', 'ui-prototypes', designId, 'v1')
    await mkdir(versionDir, { recursive: true })
    await writeFile(join(versionDir, 'manifest.yaml'), manifest(workId), 'utf8')
    await writeFile(join(versionDir, 'settings.html'), '<h1>Confirmed preferences</h1>', 'utf8')

    const drafts = await service.listDrafts({ workId, projectId })
    expect(drafts.map(item => `${item.designId}@${item.version}`)).toContain(`${designId}@1`)

    const current = await work.get(workId)
    const registered = await service.registerVersion({ workId, projectId, designId, version: 1, expectedWorkRevision: current!.revision })
    expect(registered.designId).toBe(designId)
    expect(registered.manifestChecksum).toMatch(/^[a-f0-9]{64}$/)
    const registeredChecksum = (await service.getVersion(workId, designId, 1)).summary.checksum!

    const studioDraft = { fromVersion: 1, expectedAcceptedChecksum: registeredChecksum, path: 'settings.html', html: '<h1>Revised preferences</h1>' }
    await expect(service.registerVersion({ workId, projectId, designId, version: 2, studioDraft }))
      .rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })

    const versions = await service.listVersions(workId)
    expect(versions.some(item => item.uiKind === 'prototype' && item.designVersion === 1)).toBe(true)

    const visual = await service.createVisualEdit({
      workId, projectId, designId, designVersion: 1,
      target: { nodeId: 'screen.settings.form' },
      instruction: '仅调整卡片高度，其他区域不改变',
      scope: {
        allowedNodeIds: ['screen.settings.form'], protectedNodeIds: ['screen.settings.save'],
        allowTokenChanges: false, allowSharedComponentChanges: false, allowRouteChanges: false, allowMockChanges: false,
      },
      expectedOutcome: ['卡片更紧凑'],
    })
    expect(visual.status).toBe('proposed')
    expect(visual.target.nodeId).toBe('screen.settings.form')

    const gate = await work.getCompletionGate(workId)
    expect(gate.blockers.some(item => item.code === 'ui-baseline-required')).toBe(true)

    const artifact = await work.getArtifact(workId, registered.artifactId)
    const afterArtifact = await work.get(workId)
    const submitted = await work.submitArtifact({
      workId, artifactId: artifact!.artifactId, expectedWorkRevision: afterArtifact!.revision,
      expectedArtifactRevision: artifact!.revision, artifactVersion: artifact!.latestVersion,
      idempotencyKey: 'ui-service-submit-01', rationale: 'Ready for review',
    })
    const afterSubmit = await work.get(workId)
    const reviewing = await work.getArtifact(workId, artifact!.artifactId)
    await work.startArtifactReview({
      workId, decisionId: submitted.decisionId, expectedWorkRevision: afterSubmit!.revision,
      expectedArtifactRevision: reviewing!.revision, idempotencyKey: 'ui-service-review-01',
    })
    const afterStart = await work.get(workId)
    const decidedArtifact = await work.getArtifact(workId, artifact!.artifactId)
    await work.decideArtifact({
      workId, decisionId: submitted.decisionId, expectedWorkRevision: afterStart!.revision,
      expectedArtifactRevision: decidedArtifact!.revision, decision: 'approved',
      reason: 'Approved baseline', idempotencyKey: 'ui-service-approve-01',
    })

    const acceptedGate = await work.getCompletionGate(workId)
    expect(acceptedGate.blockers.some(item => item.code === 'ui-baseline-required')).toBe(false)

    const beforeV2 = await work.get(workId)
    const registeredV2 = await service.registerVersion({ workId, projectId, designId, version: 2, expectedWorkRevision: beforeV2!.revision, studioDraft })
    expect((await service.readFile({ workId, projectId, designId, version: 2, path: 'settings.html', encoding: 'utf8' })).content).toContain('Revised preferences')
    expect((await service.readFile({ workId, projectId, designId, version: 1, path: 'settings.html', encoding: 'utf8', expectedAcceptedChecksum: registeredChecksum })).content).toContain('Confirmed preferences')
    expect(registeredV2.artifactId).not.toBe(registered.artifactId)
    expect(registeredV2.status).toBe('generated')
    expect((await service.listVersions(workId)).some(item => item.designVersion === 2)).toBe(true)
    const v2Detail = await service.getVersion(workId, designId, 2)
    expect(v2Detail.summary.designVersion).toBe(2)
    expect(v2Detail.manifest?.screens[0]?.screenId).toBe('SCR-SETTINGS')
    const v2Visual = await service.createVisualEdit({
      workId, projectId, designId, designVersion: 2,
      target: { nodeId: 'screen.settings.form' },
      instruction: 'v2 上仅调整表单间距',
      scope: {
        allowedNodeIds: ['screen.settings.form'], protectedNodeIds: [],
        allowTokenChanges: false, allowSharedComponentChanges: false, allowRouteChanges: false, allowMockChanges: false,
      },
      expectedOutcome: ['表单更紧凑'],
    })
    expect(v2Visual.designVersion).toBe(2)
    expect(v2Visual.artifactId).not.toBe(visual.artifactId)

    const projectAssets = await service.listProjectAssets(projectId)
    expect(await service.listProjectAssets(projectId, 'user', { sourceType: 'requirement', sourceId: 'DEV_WORKBENCH-REQ-020' })).toHaveLength(1)
    expect(await service.listProjectAssets(projectId, 'user', { sourceType: 'product_document', sourceId: 'DEV_WORKBENCH-REQ-020' })).toEqual([])
    expect(projectAssets.some(item => item.designId === designId && item.designVersion === 1 && item.workId === workId)).toBe(true)

    const blockedQa = await service.recordQa({
      workId, projectId, designId, summary: '浏览器不可用，未执行实测', browser: 'unavailable',
      findings: [], evidence: [],
    })
    expect(blockedQa.result).toBe('blocked')
    const failedQa = await service.recordQa({
      workId, projectId, designId, summary: '实测发现按钮高度与基线不一致', browser: 'used',
      findings: [{ classification: 'implementation-regression', severity: 'major', note: '按钮高度偏差 8px' }],
      evidence: [{ kind: 'note', note: '截图见 QA 记录' }],
    })
    expect(failedQa.result).toBe('fail')
    expect(failedQa.artifactVersion).toBe(2)
    const assetsAfterQa = await service.listProjectAssets(projectId)
    const acceptedAsset = assetsAfterQa.find(item => item.designId === designId)
    expect(acceptedAsset?.qaResult).toBe('fail')
    expect(acceptedAsset?.promoted).toBe(false)
    const baselineNote = {
      workId, projectId, designId, designVersion: 1,
      expectedManifestChecksum: registered.manifestChecksum,
      target: { nodeId: 'screen.settings.form' }, instruction: '确认版表单批注',
      scope: { allowedNodeIds: ['screen.settings.form'], protectedNodeIds: [],
        allowTokenChanges: false, allowSharedComponentChanges: false, allowRouteChanges: false, allowMockChanges: false },
      expectedOutcome: [],
    }
    expect((await service.createVisualEdit(baselineNote)).status).toBe('proposed')
    await expect(service.createVisualEdit({ ...baselineNote, expectedManifestChecksum: '0'.repeat(64) }))
      .rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await expect(service.createVisualEdit({ ...baselineNote, designVersion: 2, expectedManifestChecksum: registeredV2.manifestChecksum }))
      .rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    const baselineRead = { workId, projectId, designId, version: 1, path: 'manifest.yaml', encoding: 'utf8' as const, expectedAcceptedChecksum: registeredChecksum }
    expect((await service.readFile(baselineRead)).content).toContain(designId)
    await writeFile(join(versionDir, 'manifest.yaml'), manifest(workId) + '\n# changed', 'utf8')
    await expect(service.readFile(baselineRead)).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await writeFile(join(versionDir, 'manifest.yaml'), manifest(workId), 'utf8')

    // Linked projects are not interchangeable. A design is indexed only in its own project.
    const otherProject = 'project-beta'
    await work.linkProject({ workId, projectId: otherProject, relationType: 'context', isPrimary: false, expectedWorkRevision: (await work.get(workId))!.revision })
    expect(await service.listProjectAssets(otherProject)).toEqual([])
    await expect(service.generateHandoff({ workId, projectId: otherProject, designId })).rejects.toMatchObject({ code: 'UI_DESIGN_BASELINE_REQUIRED' })
    await expect(service.readFile({ workId, projectId: otherProject, designId, version: 1, path: 'manifest.yaml', encoding: 'utf8' })).rejects.toMatchObject({ code: 'UI_DESIGN_NOT_FOUND' })
    await expect(service.recordQa({ workId, projectId, designId, designVersion: 2, summary: '未批准版本', browser: 'used', findings: [], evidence: [] })).rejects.toMatchObject({ code: 'UI_DESIGN_BASELINE_REQUIRED' })
    const handoff = await service.generateHandoff({ workId, projectId, designId, designVersion: 1 })
    expect(handoff.stale).toBe('unverified')
    expect(handoff.path).toBe('handoff.md')
    expect((await service.readFile(baselineRead)).content).toContain(designId)
    await expect(service.readFile({ ...baselineRead, path: 'handoff.md' })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })

    expect((await service.getVersion(workId, designId, 1)).warnings).toEqual([])
    const beforeTamper = await work.get(workId)
    await writeFile(join(versionDir, 'settings.html'), '<h1>Tampered preferences</h1>', 'utf8')
    expect.soft((await service.getVersion(workId, designId, 1)).warnings).not.toEqual([])
    expect.soft((await service.listProjectAssets(projectId))[0]).toMatchObject({ integrity: 'stale', qaResult: 'unverified', status: 'accepted' })
    expect.soft(await service.listProjectAssets(projectId, 'user', { sourceType: 'requirement', sourceId: 'DEV_WORKBENCH-REQ-020' })).toEqual([])
    expect.soft((await work.getCompletionGate(workId)).blockers.map(item => item.code)).toContain('ui-baseline-integrity-required')
    await expect.soft(work.transition({ workId, expectedRevision: beforeTamper!.revision, to: 'completed', reason: 'fixture completion' })).rejects.toThrow('ui-baseline-integrity-required')
    await expect.soft(service.generateHandoff({ workId, projectId, designId, designVersion: 1 })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await expect.soft(service.recordQa({ workId, projectId, designId, designVersion: 1, summary: 'tampered', browser: 'used', findings: [], evidence: [] })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    const acceptedArtifact = (await work.getArtifact(workId, registered.artifactId))!
    const promotionInput = { designId, designVersion: 1, manifestChecksum: registered.manifestChecksum }
    await expect.soft(service.verifyPromotionBaseline(beforeTamper!, acceptedArtifact, projectId, promotionInput)).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    expect.soft(await work.get(workId)).toEqual(beforeTamper)
    await writeFile(join(versionDir, 'settings.html'), '<h1>Confirmed preferences</h1>', 'utf8')
    expect((await service.getVersion(workId, designId, 1)).warnings).toEqual([])

    expect((await work.getCompletionGate(workId)).blockers.map(item => item.code)).not.toContain('ui-baseline-integrity-required')
    expect((await service.listProjectAssets(projectId))[0]).toMatchObject({ integrity: 'verified' })
    expect(await service.verifyPromotionBaseline(beforeTamper!, acceptedArtifact, projectId, promotionInput)).toMatchObject({ screenIds: ['SCR-SETTINGS'], requirementRefs: ['DEV_WORKBENCH-REQ-020'] })
    await expect(service.verifyPromotionBaseline(beforeTamper!, acceptedArtifact, projectId, { ...promotionInput, designVersion: 2 })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })

    const detail = await service.getVersion(workId, designId, 1)
    expect(detail.manifest?.screens[0]?.screenId).toBe('SCR-SETTINGS')
    expect(detail.files).toContain('manifest.yaml')
    const file = await service.readFile({ workId, projectId, designId, version: 1, path: 'manifest.yaml', encoding: 'utf8' })
    expect(file.content).toContain(designId)
    const handoffArtifact = await work.getArtifact(workId, handoff.artifactId)
    expect(handoffArtifact!.versions.at(-1)?.sourceRefs).toContainEqual({ sourceType: 'artifact', sourceId: registered.artifactId, sourceRevision: String(registered.artifactVersion) })
    const requirement = { sourceType: 'project_asset', projectId, sourceId: 'DEV_WORKBENCH-REQ-020', sourceRevision: '1' }
    expect(artifact!.versions[0].sourceRefs).toContainEqual(requirement)
    expect(handoffArtifact!.versions[0].sourceRefs).toContainEqual(requirement)

    // Persist and retrace fixture metadata through the real Work service. This
    // never authorizes execution, formal test acceptance, or publication.
    const ids = [handoff.artifactId]
    for (const type of ['code_change', 'test_report', 'review', 'package'] as const) {
      const payload = JSON.stringify({ type, source: ids.at(-1) })
      const locator = 'fixture-' + type + '.json'
      await writeFile(join(projectRoot, locator), payload)
      const input = {
        workId, type, title: type, locator: 'project://' + locator, expectedWorkRevision: (await work.get(workId))!.revision,
        checksum: createHash('sha256').update(payload).digest('hex'), idempotencyKey: 'trace-fixture-' + type,
        sourceRefs: [{ sourceType: 'artifact' as const, sourceId: ids.at(-1)!, sourceRevision: '1' }],
      }
      const result = await work.createArtifact(input)
      expect((await work.createArtifact(input)).artifactId).toBe(result.artifactId)
      ids.push(result.artifactId)
    }
    for (let index = ids.length - 1; index > 0; index--) {
      const saved = await work.getArtifact(workId, ids[index])
      expect(saved!.versions[0].sourceRefs).toContainEqual({ sourceType: 'artifact', sourceId: ids[index - 1], sourceRevision: '1' })
    }
    // A changed manifest must not be used to manufacture a handoff for an accepted baseline.
    await writeFile(join(versionDir, 'manifest.yaml'), manifest(workId).replace('修改工作区偏好', '未经评审的新目标'), 'utf8')
    await expect(service.generateHandoff({ workId, projectId, designId, designVersion: 1 })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await expect(service.recordQa({ workId, projectId, designId, designVersion: 1, summary: '基线已经变更', browser: 'used', findings: [], evidence: [] })).rejects.toMatchObject({ code: 'UI_DESIGN_REVISION_CONFLICT' })
    await writeFile(join(versionDir, 'manifest.yaml'), manifest(workId), 'utf8')
    // Approve v2; v1's QA failure must not appear on v2, and old-version QA remains separately addressable.
    const v2Artifact = (await work.getArtifact(workId, registeredV2.artifactId))!
    const submittedV2 = await work.submitArtifact({
      workId, artifactId: v2Artifact.artifactId, expectedWorkRevision: (await work.get(workId))!.revision,
      expectedArtifactRevision: v2Artifact.revision, artifactVersion: v2Artifact.latestVersion,
      idempotencyKey: 'ui-service-submit-v2', rationale: 'Ready for review',
    })
    await work.startArtifactReview({
      workId, decisionId: submittedV2.decisionId, expectedWorkRevision: (await work.get(workId))!.revision,
      expectedArtifactRevision: (await work.getArtifact(workId, v2Artifact.artifactId))!.revision, idempotencyKey: 'ui-service-review-v2',
    })
    await work.decideArtifact({
      workId, decisionId: submittedV2.decisionId, expectedWorkRevision: (await work.get(workId))!.revision,
      expectedArtifactRevision: (await work.getArtifact(workId, v2Artifact.artifactId))!.revision,
      decision: 'approved', reason: 'Approved baseline v2', idempotencyKey: 'ui-service-approve-v2',
    })
    expect((await service.listProjectAssets(projectId))[0]).toMatchObject({ designVersion: 2 })
    expect((await service.listProjectAssets(projectId))[0].qaResult).toBeUndefined()
    const qaV2 = await service.recordQa({ workId, projectId, designId, designVersion: 2, summary: 'v2 real browser', browser: 'used', findings: [], evidence: [] })
    expect(qaV2.artifactId).not.toBe(failedQa.artifactId)
    expect((await service.listProjectAssets(projectId))[0]).toMatchObject({ designVersion: 2, qaResult: 'pass' })
    const oldQa = await service.recordQa({ workId, projectId, designId, designVersion: 1, summary: 'v1 browser unavailable', browser: 'unavailable', findings: [], evidence: [] })
    expect(oldQa.artifactId).toBe(failedQa.artifactId)
    expect((await service.listProjectAssets(projectId))[0]).toMatchObject({ designVersion: 2, qaResult: 'pass' })
  })
})
