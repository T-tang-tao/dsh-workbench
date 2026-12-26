import { z } from 'zod'
import type {
  UiDesignManifestView,
  UiEvidenceSummary,
  UiImpactRecord,
  UiScreenSummary,
  UiScenarioSummary,
  UiSourceRef,
} from '../shared/ui-design.js'

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/i)
const designIdSchema = z.string().trim().regex(/^UI-[A-Za-z0-9][A-Za-z0-9-]{2,63}$/)
const versionSchema = z.number().int().positive().max(100000)
const scalar = z.union([z.string(), z.number(), z.boolean()])

/** 项目内相对路径：拒绝绝对路径、盘符、父目录与控制字符。 */
export const uiSafeRelativePathSchema = z.string().trim().min(1).max(1000).refine(path => {
  if (/[\u0000-\u001f]/.test(path)) return false
  if (path.startsWith('/') || path.startsWith('\\')) return false
  if (/^[a-z]:/i.test(path)) return false
  const normalized = path.replaceAll('\\', '/')
  return !normalized.split('/').includes('..')
}, 'UI design paths must be safe project-relative paths')

export const uiImpactLevelSchema = z.enum(['none', 'minor', 'major', 'new', 'unknown'])

export const uiSourceRefSchema = z.object({
  sourceType: z.enum(['requirement', 'product_document', 'design_system', 'commit', 'external']),
  sourceId: z.string().trim().min(1).max(512),
  sourceRevision: z.string().trim().max(512).optional(),
  locator: uiSafeRelativePathSchema.optional(),
  checksum: sha256Schema.optional(),
}).strict()

export const uiScreenManifestSchema = z.object({
  screenId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  name: z.string().trim().min(1).max(200),
  route: z.string().trim().min(1).max(500),
  purpose: z.string().trim().min(1).max(2000),
  moduleId: z.string().trim().max(200).optional(),
  reachableStates: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  primaryActions: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  mockScenarioRefs: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  viewports: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  sourceComponentRefs: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  stableNodeIds: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
  acceptanceRefs: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
}).passthrough()

export const uiScenarioManifestSchema = z.object({
  scenarioId: z.string().trim().min(1).max(80),
  category: z.enum([
    'normal', 'empty', 'loading', 'error', 'permission', 'single', 'long-content',
    'large-collection', 'offline', 'conflict', 'partial-data', 'custom',
  ]),
  dataSource: z.enum(['schema-derived', 'constraint-derived', 'synthetic', 'redacted', 'unknown']).default('unknown'),
  fixtureRefs: z.array(uiSafeRelativePathSchema).max(50).default([]),
  sourceSchemaRefs: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
  expectedUiStates: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
}).passthrough()

export const uiEvidenceManifestSchema = z.object({
  screenId: z.string().trim().min(1).max(200),
  viewport: z.string().trim().min(1).max(80),
  scenario: z.string().trim().min(1).max(80),
  path: uiSafeRelativePathSchema,
  mediaType: z.string().trim().min(1).max(100).default('image/png'),
}).strict()

export const uiDesignManifestSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.number().int().positive()]).default(1),
  designId: designIdSchema,
  workId: z.string().trim().min(1).max(256),
  projectId: z.string().trim().min(1).max(256),
  version: versionSchema,
  previousVersion: versionSchema.optional(),
  prototypePath: uiSafeRelativePathSchema.optional(),
  prototypeCommit: z.string().trim().min(1).max(128).optional(),
  manifestChecksum: sha256Schema.optional(),
  entryRoute: z.string().trim().min(1).max(500).optional(),
  toolchain: z.union([z.string().trim().max(200), z.record(z.string(), z.unknown())]).optional(),
  screens: z.array(uiScreenManifestSchema).min(1).max(200),
  mockScenarios: z.array(uiScenarioManifestSchema).max(100).default([]),
  viewports: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  evidence: z.array(uiEvidenceManifestSchema).max(500).default([]),
  sourceRefs: z.array(uiSourceRefSchema).max(100).default([]),
  createdAt: z.string().trim().max(64).optional(),
  createdBy: z.string().trim().max(256).optional(),
}).passthrough().superRefine((manifest, context) => {
  const screens = new Set<string>()
  for (const [index, screen] of manifest.screens.entries()) {
    if (screens.has(screen.screenId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['screens', index, 'screenId'], message: 'screenId must be unique inside one manifest' })
    }
    screens.add(screen.screenId)
  }
  const nodes = new Set<string>()
  for (const [screenIndex, screen] of manifest.screens.entries()) {
    for (const [nodeIndex, node] of screen.stableNodeIds.entries()) {
      if (nodes.has(node)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['screens', screenIndex, 'stableNodeIds', nodeIndex], message: 'stableNodeIds must be unique across the manifest' })
      }
      nodes.add(node)
    }
  }
  const scenarios = new Set<string>()
  for (const [index, scenario] of manifest.mockScenarios.entries()) {
    if (scenarios.has(scenario.scenarioId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['mockScenarios', index, 'scenarioId'], message: 'scenarioId must be unique inside one manifest' })
    }
    scenarios.add(scenario.scenarioId)
  }
})

export const uiImpactInputSchema = z.object({
  workId: z.string().uuid(),
  expectedWorkRevision: z.number().int().positive().optional(),
  level: uiImpactLevelSchema,
  reason: z.string().trim().min(1).max(4000),
  screenIds: z.array(z.string().trim().min(1).max(200)).max(100).default([]),
  missingContext: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  sourceRefs: z.array(uiSourceRefSchema).max(100).default([]),
}).strict()

export const uiRegisterVersionInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  designId: designIdSchema,
  version: versionSchema,
  expectedWorkRevision: z.number().int().positive().optional(),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  studioDraft: z.object({
    fromVersion: versionSchema,
    expectedAcceptedChecksum: sha256Schema,
    path: uiSafeRelativePathSchema.refine(value => /\.html?$/i.test(value)),
    html: z.string().min(1).max(2 * 1024 * 1024),
  }).strict().optional(),
}).strict()

export const uiListDraftsInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
}).strict()

export const uiReadFileInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  designId: designIdSchema,
  version: versionSchema,
  path: uiSafeRelativePathSchema,
  encoding: z.enum(['utf8', 'base64']).default('utf8'),
  expectedAcceptedChecksum: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict()

export const uiHandoffInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  designId: designIdSchema,
  designVersion: versionSchema.optional(),
  expectedWorkRevision: z.number().int().positive().optional(),
}).strict()

export const uiQaFindingSchema = z.object({
  classification: z.enum(['expected', 'implementation-regression', 'design-baseline-change-required', 'environment-noise', 'inconclusive']),
  severity: z.enum(['blocker', 'major', 'minor', 'info']),
  screenId: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().min(1).max(4000),
}).strict()

export const uiQaEvidenceSchema = z.object({
  kind: z.enum(['screenshot', 'report', 'note']),
  path: uiSafeRelativePathSchema.optional(),
  note: z.string().trim().max(2000).optional(),
}).strict()

export const uiQaInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  designId: designIdSchema,
  designVersion: versionSchema.optional(),
  summary: z.string().trim().min(1).max(4000),
  browser: z.enum(['used', 'unavailable', 'unknown']),
  findings: z.array(uiQaFindingSchema).max(200).default([]),
  evidence: z.array(uiQaEvidenceSchema).max(200).default([]),
}).strict()

export const uiVisualEditTargetSchema = z.object({
  nodeId: z.string().trim().min(1).max(200).optional(),
  componentRef: z.string().trim().min(1).max(500).optional(),
  region: z.object({
    x: z.number().min(0).max(100000),
    y: z.number().min(0).max(100000),
    width: z.number().positive().max(100000),
    height: z.number().positive().max(100000),
  }).strict().optional(),
}).strict().superRefine((target, context) => {
  if (!target.nodeId && !target.componentRef && !target.region) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['nodeId'], message: 'Visual edit requires a nodeId, componentRef or region target' })
  }
})

export const uiVisualEditScopeSchema = z.object({
  allowedNodeIds: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
  protectedNodeIds: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
  allowTokenChanges: z.boolean().default(false),
  allowSharedComponentChanges: z.boolean().default(false),
  allowRouteChanges: z.boolean().default(false),
  allowMockChanges: z.boolean().default(false),
}).strict()

export const uiVisualEditInputSchema = z.object({
  workId: z.string().uuid(),
  projectId: z.string().trim().min(1).max(256),
  designId: designIdSchema,
  designVersion: versionSchema,
  expectedManifestChecksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  target: uiVisualEditTargetSchema,
  instruction: z.string().trim().min(1).max(4000),
  scope: uiVisualEditScopeSchema,
  expectedOutcome: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
}).strict()

export function toScreenSummary(screen: z.infer<typeof uiScreenManifestSchema>): UiScreenSummary {
  return {
    screenId: screen.screenId,
    name: screen.name,
    route: screen.route,
    purpose: screen.purpose,
    ...(screen.moduleId ? { moduleId: screen.moduleId } : {}),
    reachableStates: screen.reachableStates,
    mockScenarioRefs: screen.mockScenarioRefs,
    viewports: screen.viewports,
    stableNodeCount: screen.stableNodeIds.length,
    stableNodeIds: screen.stableNodeIds,
  }
}

export function toScenarioSummary(scenario: z.infer<typeof uiScenarioManifestSchema>): UiScenarioSummary {
  return {
    scenarioId: scenario.scenarioId,
    category: scenario.category,
    dataSource: scenario.dataSource,
    fixtureCount: scenario.fixtureRefs.length,
  }
}

export function toEvidenceSummary(evidence: z.infer<typeof uiEvidenceManifestSchema>): UiEvidenceSummary {
  return { screenId: evidence.screenId, viewport: evidence.viewport, scenario: evidence.scenario, path: evidence.path, mediaType: evidence.mediaType }
}

export function toManifestView(
  manifest: z.infer<typeof uiDesignManifestSchema>,
  manifestChecksum: string,
): UiDesignManifestView {
  return {
    schemaVersion: manifest.schemaVersion,
    designId: manifest.designId,
    workId: manifest.workId,
    projectId: manifest.projectId,
    version: manifest.version,
    ...(manifest.previousVersion !== undefined ? { previousVersion: manifest.previousVersion } : {}),
    ...(manifest.prototypeCommit ? { prototypeCommit: manifest.prototypeCommit } : {}),
    manifestChecksum,
    ...(manifest.entryRoute ? { entryRoute: manifest.entryRoute } : {}),
    ...(typeof manifest.toolchain === 'string' ? { toolchain: manifest.toolchain } : {}),
    screens: manifest.screens.map(toScreenSummary),
    mockScenarios: manifest.mockScenarios.map(toScenarioSummary),
    viewports: manifest.viewports,
    evidence: manifest.evidence.map(toEvidenceSummary),
    sourceRefs: manifest.sourceRefs.map(item => ({ ...item })),
    ...(manifest.createdAt ? { createdAt: manifest.createdAt } : {}),
    ...(manifest.createdBy ? { createdBy: manifest.createdBy } : {}),
  }
}

export function impactToMetadata(impact: UiImpactRecord): Record<string, string | number | boolean> {
  return {
    uiKind: 'impact',
    level: impact.level,
    reason: impact.reason,
    screens: JSON.stringify(impact.screenIds),
    missingContext: JSON.stringify(impact.missingContext),
    recordedAt: impact.recordedAt,
    recordedBy: impact.recordedBy,
  }
}

export function impactFromMetadata(metadata: Record<string, string | number | boolean> | undefined): UiImpactRecord | undefined {
  if (!metadata || metadata.uiKind !== 'impact' || metadata.level === undefined) return undefined
  const level = uiImpactLevelSchema.safeParse(metadata.level)
  if (!level.success) return undefined
  const parseList = (value: unknown): string[] => {
    if (typeof value !== 'string' || !value) return []
    try {
      const parsed: unknown = JSON.parse(value)
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }
  return {
    level: level.data,
    reason: typeof metadata.reason === 'string' ? metadata.reason : '',
    screenIds: parseList(metadata.screens),
    missingContext: parseList(metadata.missingContext),
    sourceRefs: [],
    recordedAt: typeof metadata.recordedAt === 'string' ? metadata.recordedAt : '',
    recordedBy: typeof metadata.recordedBy === 'string' ? metadata.recordedBy : '',
  }
}

export function sourceRefsToWorkRefs(projectId: string, refs: UiSourceRef[]): Array<{
  sourceType: 'external' | 'project_asset'; sourceId: string; projectId?: string; sourceRevision?: string; locator?: string; checksum?: string
}> {
  return refs.map(ref => ({
    sourceType: ref.sourceType === 'requirement' && projectId ? 'project_asset' as const : 'external' as const,
    sourceId: ref.sourceId,
    ...(ref.sourceRevision ? { sourceRevision: ref.sourceRevision } : {}),
    ...(ref.locator ? { locator: ref.locator } : {}),
    ...(ref.checksum ? { checksum: ref.checksum } : {}),
    ...((ref.sourceType === 'requirement' || ref.sourceType === 'product_document' || ref.sourceType === 'design_system') && projectId ? { projectId } : {}),
  }))
}

export function metadataScalarRecord(values: Record<string, unknown>): Record<string, string | number | boolean> {
  const output: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(values)) {
    const parsed = scalar.safeParse(value)
    if (parsed.success) output[key] = parsed.data
  }
  return output
}
