/** UI 设计工作台的共享契约：只放纯类型，不引入 zod 或 Node 依赖，供 Host 与 Client 共用。 */

export type UiImpactLevel = 'none' | 'minor' | 'major' | 'new' | 'unknown'

export interface UiSourceRef {
  sourceType: 'requirement' | 'product_document' | 'design_system' | 'commit' | 'external'
  sourceId: string
  sourceRevision?: string
  locator?: string
  checksum?: string
}

export interface UiImpactRecord {
  level: UiImpactLevel
  reason: string
  screenIds: string[]
  missingContext: string[]
  sourceRefs: UiSourceRef[]
  recordedAt: string
  recordedBy: string
}

export interface UiImpactArtifactView {
  workId: string
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  status: string
  impact: UiImpactRecord
}

export interface UiScreenSummary {
  screenId: string
  name: string
  route: string
  purpose: string
  moduleId?: string
  reachableStates: string[]
  mockScenarioRefs: string[]
  viewports: string[]
  stableNodeCount: number
  stableNodeIds: string[]
}

export interface UiScenarioSummary {
  scenarioId: string
  category: string
  dataSource: string
  fixtureCount: number
}

export interface UiEvidenceSummary {
  screenId: string
  viewport: string
  scenario: string
  path: string
  mediaType: string
}

export interface UiDesignManifestView {
  schemaVersion: number
  designId: string
  workId: string
  projectId: string
  version: number
  previousVersion?: number
  prototypeCommit?: string
  manifestChecksum: string
  entryRoute?: string
  toolchain?: string
  screens: UiScreenSummary[]
  mockScenarios: UiScenarioSummary[]
  viewports: string[]
  evidence: UiEvidenceSummary[]
  sourceRefs: UiSourceRef[]
  createdAt?: string
  createdBy?: string
}

export interface UiDesignVersionSummary {
  designId: string
  designVersion: number
  artifactId: string
  artifactRevision: number
  artifactVersion: number
  uiKind: string
  status: string
  title: string
  updatedAt: string
  checksum?: string
  manifestChecksum?: string
}

export interface UiDesignVersionView {
  summary: UiDesignVersionSummary
  manifest?: UiDesignManifestView
  files: string[]
  warnings: string[]
}

export interface UiDesignDraft {
  designId: string
  version: number
  path: string
  manifest?: UiDesignManifestView
  warnings: string[]
}

export type UiCapabilityState = 'available' | 'unavailable' | 'blocked' | 'unknown'

export interface UiDesignCapabilities {
  store: UiCapabilityState
  preview: UiCapabilityState
  browser: UiCapabilityState
  reason: string
}

export interface RecordUiImpactRequest {
  workId: string
  expectedWorkRevision?: number
  level: UiImpactLevel
  reason: string
  screenIds?: string[]
  missingContext?: string[]
  sourceRefs?: UiSourceRef[]
}

export interface ListUiDesignDraftsRequest {
  workId: string
  projectId: string
}

export interface RegisterUiDesignVersionRequest {
  workId: string
  projectId: string
  designId: string
  version: number
  expectedWorkRevision?: number
  idempotencyKey?: string
  studioDraft?: { fromVersion: number; expectedAcceptedChecksum: string; path: string; html: string }
}

export interface UiRegisterResult {
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  designId: string
  designVersion: number
  manifestChecksum: string
  status: string
  warnings: string[]
}

export interface ReadUiDesignFileRequest {
  workId: string
  projectId: string
  designId: string
  version: number
  path: string
  encoding?: 'utf8' | 'base64'
  /** Authoritative checksum of an accepted artifact, when reading a confirmed baseline. */
  expectedAcceptedChecksum?: string
}

export interface ReadUiDesignFileResult {
  path: string
  bytes: number
  encoding: 'utf8' | 'base64'
  content: string
  truncated: boolean
}

export type UiDesignAssetSource = { sourceType: 'requirement' | 'product_document'; sourceId: string }

export interface UiDesignAssetSummary {
  designId: string
  designVersion: number
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  workId: string
  workTitle: string
  status: string
  checksum?: string
  manifestChecksum?: string
  integrity?: 'verified' | 'stale'
  qaResult?: 'pass' | 'fail' | 'blocked' | 'unverified'
  promoted: boolean
  promotedRevision?: number
  updatedAt: string
}

export type UiQaBrowserState = 'used' | 'unavailable' | 'unknown'

export type UiQaClassification = 'expected' | 'implementation-regression' | 'design-baseline-change-required' | 'environment-noise' | 'inconclusive'

export interface UiQaFinding {
  classification: UiQaClassification
  severity: 'blocker' | 'major' | 'minor' | 'info'
  screenId?: string
  note: string
}

export interface UiQaEvidence {
  kind: 'screenshot' | 'report' | 'note'
  path?: string
  note?: string
}

export interface RecordUiQaRequest {
  workId: string
  projectId: string
  designId: string
  /** If omitted, use the latest accepted baseline in the requested project. */
  designVersion?: number
  summary: string
  browser: UiQaBrowserState
  findings: UiQaFinding[]
  evidence: UiQaEvidence[]
}

export interface UiQaReportView {
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  workId: string
  designId: string
  designVersion: number
  result: 'pass' | 'fail' | 'blocked' | 'unverified'
  browser: UiQaBrowserState
  summary: string
  findings: UiQaFinding[]
  evidence: UiQaEvidence[]
  recordedAt: string
  recordedBy: string
}

export interface UiVisualEditTarget {
  nodeId?: string
  componentRef?: string
  region?: { x: number; y: number; width: number; height: number }
}

export interface UiVisualEditScope {
  allowedNodeIds: string[]
  protectedNodeIds: string[]
  allowTokenChanges: boolean
  allowSharedComponentChanges: boolean
  allowRouteChanges: boolean
  allowMockChanges: boolean
}

export interface CreateUiVisualEditRequest {
  workId: string
  projectId: string
  designId: string
  designVersion: number
  target: UiVisualEditTarget
  instruction: string
  scope: UiVisualEditScope
  expectedOutcome: string[]
  expectedManifestChecksum?: string
}

export interface UiVisualEditView {
  workId: string
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  designId: string
  designVersion: number
  status: string
  target: UiVisualEditTarget
  instruction: string
  scope: UiVisualEditScope
  expectedOutcome: string[]
  recordedAt: string
  recordedBy: string
}

export interface GenerateUiHandoffRequest {
  workId: string
  projectId: string
  designId: string
  /** If omitted, use the latest accepted baseline in the requested project. */
  designVersion?: number
  expectedWorkRevision?: number
}

export interface UiHandoffResult {
  artifactId: string
  artifactVersion: number
  artifactRevision: number
  path: string
  checksum: string
  stale: 'fresh' | 'stale' | 'unverified'
  staleReasons: string[]
}
