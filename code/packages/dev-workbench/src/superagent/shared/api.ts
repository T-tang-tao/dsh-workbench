import type { SourceRevision } from '../../shared/source-revision.js'

export type TicketStatus =
  | 'CREATED' | 'PLANNING' | 'READY' | 'ASSIGNED' | 'IN_PROGRESS'
  | 'BLOCKED' | 'PAUSED' | 'REVIEW' | 'COMPLETED' | 'FAILED' | 'CANCELLED'

/** What a ticket is waiting on, derived from authoritative state (not stored twice). */
export type WaitingOn = 'start' | 'queue' | 'worker' | 'approval' | 'review' | 'human' | 'none'

export type StageName = 'analysis' | 'requirements' | 'design' | 'development' | 'testing' | 'delivery'
export type StageStatus = 'PENDING' | 'READY' | 'RUNNING' | 'REVIEW' | 'PASSED' | 'FAILED' | 'SKIPPED' | 'CANCELLED'
export type AssignmentStatus = 'PENDING' | 'DISPATCHING' | 'RUNNING' | 'ENDED'
export type AssignmentEnd = 'COMPLETED' | 'FAILED' | 'INTERRUPTED' | 'CANCELLED' | 'TIMEOUT'
export type SessionStatus = 'STARTING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'INTERRUPTED' | 'CANCELLED' | 'TIMED_OUT'
export type ReportState = 'progress' | 'ready' | 'blocked' | 'failed' | 'dropped'
export type EvalGate = 'PASS' | 'FAIL' | 'INCOMPLETE'
export type Decision = 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE'
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'
export type RetryMode = 'new-session' | 'reassign' | 'resume'
export type WorkflowRisk = 'low' | 'medium' | 'high'
export type Autonomy = 'manual' | 'confirm' | 'auto'
export type ContextStatus = 'complete' | 'missing' | 'stale'
export type OriginKind = 'requirement' | 'proposal' | 'feedback' | 'defect' | 'document' | 'ticket' | 'text'

export interface TaskOrigin {
  kind: OriginKind
  id: string
  title: string
  moduleId?: string
  revision?: string
  updatedAt?: string
  summary?: string
}

export interface ImportedStage {
  stage: StageName
  source: TaskOrigin
  artifactIds: string[]
  snapshotAt: string
  snapshotHash?: string
  summary: string
}

export interface ContextRequirement {
  stage: StageName
  label: string
  provided: boolean
  stale: boolean
  detail: string
}

export interface TaskContextView {
  status: ContextStatus
  origin?: TaskOrigin
  importedStages: ImportedStage[]
  requirements: ContextRequirement[]
  missing: string[]
  stale: string[]
  canContinue: boolean
}

export type NextActionKind = 'start' | 'start-review' | 'retry' | 'review' | 'approve' | 'provide-context' | 'continue' | 'resume' | 'wait' | 'none'

export interface NextAction {
  kind: NextActionKind
  label: string
  detail?: string
  targetKind?: ReviewTargetKind
}

export interface WorkflowMetrics {
  messages: number
  toolCalls: number
  durationMs: number
  lastActivityAt?: string
}

/**
 * 一个阶段里真实发生的一次执行 / 审核 / 返工。阶段节点只表达「推进到哪一阶段」，
 * 具体是谁做的、第几次、结论如何由 attempts 承载，避免把审核角色拼到阶段角色上。
 */
export interface WorkflowAttempt {
  assignmentId: string
  role?: PlanRole
  roleLabel: string
  agentId: string
  agentName?: string
  sessionId?: string
  status: string
  attempt: number
  startedAt?: string
  endedAt?: string
}

export interface WorkflowNode {
  nodeId: string
  kind: 'orchestrator' | 'stage' | 'session' | 'imported'
  role: string
  roleLabel: string
  stage?: StageName
  status: string
  title: string
  summary: string
  /** 主执行 Agent（阶段默认角色的最近一次 Assignment）；审核 / 返工不覆盖它。 */
  agentId?: string
  agentName?: string
  /** 当前活动会话（最近一次 Assignment 的会话），供「打开会话」使用。 */
  sessionId?: string
  /** 该阶段全部 Assignment，按时间正序；执行、审核、返工各自一行。 */
  attempts?: WorkflowAttempt[]
  /** 最近一次 Assignment 的角色，用于区分「开发阶段」与「当前正在审核」。 */
  activeRoleLabel?: string
  attempt?: number
  imported?: boolean
  metrics?: WorkflowMetrics
  artifacts: TicketLink[]
  canOpenSession: boolean
}

/**
 * 看板统计口径（与图形节点数无关）：
 * - 阶段进度按 Ticket 阶段计算；
 * - 参与 Agent 按实际跑过的 Assignment 去重，重试不派生额外节点与成员；
 * - 运行 Worker 只数正持有槽位的 Assignment，主控节点与阶段节点不重复计入。
 */
export interface WorkflowStats {
  stagesPassed: number
  stagesTotal: number
  participantAgents: number
  runningWorkers: number
}

export interface WorkflowEdge {
  from: string
  to: string
  kind: 'dispatch' | 'report' | 'retry' | 'import'
  label?: string
}

export interface TaskWorkflow {
  ticket: TicketView
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  currentStage: StageName
  currentStageLabel: string
  flowLabel: string
  nextAction: NextAction
  context: TaskContextView
  progress: { passed: number; total: number; percent: number }
  /** 与节点数解耦的统计口径，供摘要条直接展示。 */
  stats: WorkflowStats
  pendingApprovals: number
  /** 仅在 READY 且等待 Worker 槽时存在；队列位次由看板写入。 */
  queuePosition?: number
  lastEvent?: { at: string; type: string; message: string }
  updatedAt: string
}

export interface ProjectWorkflow {
  project: ProjectOption
  tasks: TaskWorkflow[]
  autonomy: Autonomy
  orchestratorSessionId: string
  revision: number
  updatedAt: string
}

export interface WorkbenchContextItem {
  kind: OriginKind
  id: string
  title: string
  moduleId?: string
  revision?: string
  updatedAt?: string
  summary: string
}

export interface AssetDetailView {
  kind: OriginKind
  id: string
  title: string
  moduleId?: string
  status?: string
  updatedAt?: string
  body: string
  fields: { label: string; value: string }[]
}

export interface AttachContextInput {
  ticketId: string
  source: TaskOrigin
  text?: string
  artifactIds?: string[]
  summary?: string
  /** 显式声明本次导入覆盖的阶段；开发交付说明用 development 解除该阶段恒缺。 */
  stage?: StageName
}

export interface AcceptanceItem { acId: string; text: string; status: 'pending' | 'met' | 'unmet' }
export type PlanRole = 'execute' | 'review' | 'test' | 'deliver'
export type PlanStatus = 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED' | 'SKIPPED' | 'CANCELLED'
export type DevelopmentReviewMode = 'standard' | 'deep'
export interface PlanStep {
  id: string
  title: string
  stage: StageName
  agentId: string
  instruction: string
  role?: PlanRole
  /** 仅开发执行步骤可选择；不授权审计、写入或降低验收门禁。 */
  engineeringMode?: DevelopmentReviewMode
  /** 审核步骤的审核对象；缺省按阶段推导（requirements→requirement，其余→code）。 */
  reviewTarget?: ReviewTargetKind
  status?: PlanStatus
  dependsOn?: string[]
}
export interface StageState { name: StageName; status: StageStatus; assignmentId?: string }
export interface TicketLink { kind: OriginKind | 'run' | 'work'; id: string; title: string }

/** Work-scoped main-control context; the Work stays the authority for these fields. */
export interface WorkKickoffInput {
  workId: string
  sessionId: string
  requestId: string
  status: 'unknown' | 'accepted' | 'refused'
}

export interface WorkKickoffReceipt extends WorkKickoffInput {
  send: boolean
}

export interface WorkControlView {
  sessionId: string
  workId: string
  title: string
  workspaceRoot: string
  projectIds: string[]
  missingProjectIds: string[]
  primaryProjectId?: string
}

export interface WorkControlBindResult {
  sessionId: string
  workspaceId: string
  title: string
}

export interface ScenarioTicketComposition {
  entry: string
  planFingerprint?: string
  workId?: string
  sourceFingerprint?: string
  resolverVersion: number
  workspaceIdentity: string
  workspaceRevision: number
  projectRevision: number
  scenarioVersions: { id: string; version: number }[]
  primaryScenarioIds: string[]
  requiredScenarioIds: string[]
  steps: { stepId: string; scenarioIds: string[]; agentId: string; preset: string }[]
  source?: { projectId: string; assetType: string; assetId: string; revision?: string }
}

export interface ScenarioExecutionRef {
  planFingerprint: string
  stepId: string
  scenarioIds: string[]
  agentId: string
  preset: string
}

export interface WorkScenarioDraft {
  draftId: string
  projectId: string
  title: string
  goal: string
  acceptance: string[]
  instructions: { stepId: string; text: string; dependsOn?: string[] }[]
  preview: ScenarioTicketPreview
}

export interface ScenarioTicketPreview {
  kind: string
  stages: StageName[]
  primaryScenarioIds: string[]
  requiredScenarioIds: string[]
  diagnostics: { code: string; severity: 'block' | 'confirm' | 'info'; message: string; stepId?: string }[]
  resolution: 'blocked' | 'needs-confirmation' | 'resolved'
  confirmation?: string
  config?: { workspaceRoot: string; projectId: string; workspaceRevision: number; projectRevision: number }
  expected?: string[]
  steps?: { stepId: string; title: string; stage: StageName; scenarioIds: string[]; agentId: string;
    preset?: string; reason?: 'primary' | 'shared' | 'conditional-ui' | 'mandatory-review'; dependsOn?: string[] }[]
}

export type ScenarioSourceKind = 'requirement' | 'proposal' | 'defect' | 'test_report'
export interface ScenarioSourceOption { assetId: string; title: string; revision?: string }

export interface ScenarioReplanInput {
  ticketId: string
  expectedRevision: number
  plan?: PlanStep[]
  acceptance?: { acId?: string; text: string }[]
  stepScenarioIds?: Record<string, string>
}

export interface ScenarioReplanPreview extends ScenarioTicketPreview {
  ticketId: string
  revision: number
  workspaceRevision: number
  projectRevision: number
  steps: { stepId: string; title: string; stage: StageName; agentId: string; scenarioIds: string[] }[]
  acceptance: { acId: string; text: string }[]
}

export interface TicketVersionTarget {
  releaseId: string
  ledgerRevision: number
  repository: string
  integrationBranch: string
  finalTarget: string
  owner: string
  requirementIds: string[]
  initialBaseCommit: string
}

export interface VersionHandoffInput {
  ticketId: string
  expectedRevision: number
  checkpoint: string
  previousWriter: string
  receivingHost: string
  previousWriterStopped: boolean
  replacePending?: boolean
}
export interface VersionHandoffReceipt {
  state: 'pending' | 'confirmed'
  repository: string
  branch: string
  checkpoint: string
  initialBaseCommit: string
  previousWriter: string
  receivingHost: string
  previousWriterStoppedByHuman: true
  hostEpoch: string
  requestedAt: string
  confirmedAt?: string
}

export interface TicketView {
  versionTarget?: TicketVersionTarget
  versionHandoff?: VersionHandoffReceipt
  scenarioComposition?: ScenarioTicketComposition
  ticketId: string
  projectId: string
  projectRoot: string
  title: string
  goal: string
  kind: string
  workflowRisk?: WorkflowRisk
  sourceKind: string
  status: TicketStatus
  stage: StageName
  stages: StageState[]
  acceptance: AcceptanceItem[]
  plan: PlanStep[]
  autonomy: Autonomy
  priority: 'P0' | 'P1' | 'P2'
  mode: 'async'
  attempt: number
  /** Current step budget consumption; attempt remains global dispatch history. */
  stepAttempt?: number
  maxAttempts: number
  parentTicketId?: string
  dependsOn: string[]
  activeAssignmentId?: string
  activeStepId?: string
  queuedAt?: string
  reviewDispatchRequestedAt?: string
  waitingOn?: WaitingOn
  latestEvalId?: string
  latestDecision?: Decision
  revision: number
  createdBy: string
  createdAt: string
  updatedAt: string
  completedAt?: string
  blockedReason?: string
  links: TicketLink[]
  origin?: TaskOrigin
  importedStages: ImportedStage[]
  contextStatus: ContextStatus
  contextMissing: string[]
  nextAction?: NextAction
  /** 最近一次 GitHub PR；没有 PR 环节时为 undefined。 */
  pullRequest?: PullRequestView
}

export interface PullRequestView {
  number: number
  url: string
  base: string
  branch: string
  state?: string
  createdAt: string
  mergedAt?: string
  mergeCommit?: string
  /** Immutable reviewed source/base facts; legacy PRs may omit them. */
  createdSourceCommit?: string
  createdBaseCommit?: string
  createdReviewId?: string
  createdReviewAssignmentId?: string
  mergedSourceCommit?: string
  mergedBaseCommit?: string
  mergedReviewId?: string
  mergedReviewAssignmentId?: string
  /** GitHub-confirmed actor; absent when post-merge verification was unavailable. */
  mergedBy?: string
  createdRequirementVersions?:RequirementVersionBinding[]
  mergedRequirementVersions?:RequirementVersionBinding[]
}

/** Host snapshot of the exact active requirement version and canonical AC IDs. */
export interface RequirementVersionBinding { requirementId:string; versionId:string; contentHash:string; acIds:string[] }
export interface AssignmentRequirementScope { bindings:RequirementVersionBinding[]; unboundRequirementIds:string[] }
/** Exact Host worker assignment, captured before a formal run and rechecked after execution. */
export interface FormalRunRequirementExecution { ticketId:string; assignmentId:string; scope:AssignmentRequirementScope; verified:boolean }

export interface AssignmentView {
  requirementScope?: AssignmentRequirementScope
  scenarioExecution?: ScenarioExecutionRef
  assignmentId: string
  ticketId: string
  agentId: string
  stage: StageName
  instruction: string
  expectedOutput: string
  status: AssignmentStatus
  stepId?: string
  role?: PlanRole
  sessionIds: string[]
  currentSessionId?: string
  attempt: number
  createdAt: string
  startedAt?: string
  /** 运行截止时间；只对本次 Assignment/Session 生效。 */
  deadlineAt?: string
  endedAt?: string
  endReason?: AssignmentEnd
  isolationId?: string
}

/** Recorded Host dispatch metadata; not the complete model context. */
export interface SessionPromptTraceView {
  pack: string
  packVersion: number
  pluginVersion: string
  composedHash: string
  teamRules?: { revision: number; hash: string }
  fragments: { id: string; version: number; hash: string }[]
}

export interface SessionToolEvidence {
  callSeq: number
  resultSeq: number
  tool: string
  outcome: 'returned' | 'error'
}

/** A bounded, read-only index of native tool event metadata; no raw arguments/results. */
export interface SessionToolAuditView {
  sessionId: string
  state: 'complete' | 'partial' | 'unavailable'
  metricsCalls: number | null
  observedCalls: number | null
  rows: { tool: string; callSeq: number; resultSeq?: number; outcome: 'returned' | 'error' | 'unknown' }[]
}

export interface SessionView {
  metrics?: { messages: number; toolCalls: number; lastActivityAt?: string }
  toolEvidence?: SessionToolEvidence[]
  testAssetWrites?: { kind: 'script' | 'data'; revision: string }[]
  scenarioExecution?: ScenarioExecutionRef
  sessionId: string
  assignmentId: string
  ticketId: string
  agentId: string
  preset: string
  modelId?: string
  promptTrace?: SessionPromptTraceView
  status: SessionStatus
  startedAt: string
  endedAt?: string
  error?: string
  /** 启动期工作区修复失败：界面标「工作区不可用」，不再每次启动重试。 */
  workspaceRepair?: { at: string; reason: string }
  isolationId?: string
  executionRoot?: string
}

export interface EvidenceView { acId: string; kind: string; locator: string; note: string }
export type ResidualRiskSeverity = 'low' | 'medium' | 'high'
export interface ResidualRiskItem {
  id: string
  statement: string
  impact: string
  mitigation?: string
  severity?: ResidualRiskSeverity
}
export type RiskDecisionAction = 'accept' | 'reject' | 'escalate-unresolved'
export interface RiskDecisionInput {
  riskKey: string
  action: RiskDecisionAction
  note?: string
}
export interface RiskDecisionRecord extends RiskDecisionInput {
  riskId: string
  reportId: string
  stage: StageName
  statement: string
}
export interface PendingResidualRiskView {
  riskKey: string
  reportId: string
  assignmentId: string
  stage: StageName
  stepId?: string
  id: string
  statement: string
  impact: string
  mitigation?: string
  severity?: ResidualRiskSeverity
  reportedAt: string
}
export interface DeepEngineeringReport {
  scope: string
  findings: string[]
  tradeoffs: string
  remainingRisks: string
  evidenceLocators: string[]
  performance:
    | { status: 'not-applicable' | 'not-measured'; reason: string }
    | { status: 'measured'; unit: string; environment: string; baseline: number; candidate: number; baselineRun: string; candidateRun: string }
}
export interface ReportView {
  reportId: string
  ticketId: string
  assignmentId: string
  sessionId: string
  state: ReportState
  summary: string
  engineeringReport?: DeepEngineeringReport
  evidence: EvidenceView[]
  deliverables: string[]
  unresolved: string[]
  residualRisks?: ResidualRiskItem[]
  residualRiskDeclared?: boolean
  humanAction?: string
  /** Host ledger transaction state. Legacy reports omit it. */
  receiptState?: 'pending' | 'applied' | 'conflict'
  receiptError?: string
  createdAt: string
}

export type FormalQualityStatus = 'not-run' | 'blocked' | 'failed' | 'missing' | 'stale' | 'passed'
export interface FormalQualityView {
  status: FormalQualityStatus
  source: 'workbench-run' | 'development-side' | 'none'
  sourceCommit?: string
  sourceRevision?: SourceRevision
  records: { locator: string; status: FormalQualityStatus; acIds?: string[]; requirementVersions?:RequirementVersionBinding[]; sourceAssignmentId?:string; sourceEvalId?:string }[]
  versionEvidenceComplete?:boolean
}
export interface EvalCheck { name: string; ok: boolean; detail: string }
export type RequirementScopeStatus = 'current' | 'legacy-unbound' | 'unverified' | 'changed' | 'unavailable'
export interface EvalView { requirementScope?: AssignmentRequirementScope; requirementScopeStatus?: RequirementScopeStatus; evalId: string; ticketId: string; assignmentId: string; gate: EvalGate; checks: EvalCheck[]; summary: string; commit?: string; reviewIds?: string[]; executorModelId?: string; reviewerModelId?: string; createdAt: string; formalQuality?: FormalQualityView }

export type ReviewTargetKind = 'requirement' | 'code' | 'integration'
export type ReviewResult = 'PASS' | 'NEEDS_FIX' | 'BLOCKED'
export type ReviewSeverity = 'BLOCKER' | 'CRITICAL' | 'MAJOR' | 'MINOR' | 'INFO'
export type ReviewCategory = 'FUNCTIONAL' | 'ARCHITECTURE' | 'QUALITY' | 'SECURITY' | 'TEST' | 'MAINTAINABILITY'
/** AC 覆盖矩阵的一格：本条 AC 在交付里是否被证据覆盖。 */
export type ReviewCoverageStatus = 'covered' | 'partial' | 'uncovered'

export interface ReviewCoverageItem {
  acId: string
  status: ReviewCoverageStatus
  note?: string
}

export interface ReviewFindingView {
  id: string
  severity: ReviewSeverity
  category: ReviewCategory
  file?: string
  line?: number
  problem: string
  impact?: string
  suggestion?: string
}

export interface ReviewView {
  reviewId: string
  ticketId: string
  assignmentId: string
  sessionId: string
  stage: StageName
  reviewerAgentId: string
  modelId?: string
  targetKind: ReviewTargetKind
  result: ReviewResult
  summary: string
  findings: ReviewFindingView[]
  /** 汇总审核（integration）才有的 AC 覆盖矩阵。 */
  coverage?: ReviewCoverageItem[]
  checks?: Partial<Record<'requirement_match' | 'architecture_match' | 'security' | 'test_quality', 'PASS' | 'FAIL' | 'UNKNOWN'>>
  commit?: string
  base?: string
  artifactKind?: string
  artifactId?: string
  artifactRevision?: string
  round: number
  createdAt: string
}

export interface ReviewInput {
  ticketId: string
  targetKind: ReviewTargetKind
  result: ReviewResult
  summary: string
  findings?: { id?: string; severity: ReviewSeverity; category: ReviewCategory; file?: string; line?: number; problem: string; impact?: string; suggestion?: string }[]
  checks?: { requirement_match?: 'PASS' | 'FAIL' | 'UNKNOWN'; architecture_match?: 'PASS' | 'FAIL' | 'UNKNOWN'; security?: 'PASS' | 'FAIL' | 'UNKNOWN'; test_quality?: 'PASS' | 'FAIL' | 'UNKNOWN' }
  /** 汇总审核必填：必须覆盖本 Ticket 全部 AC。 */
  coverage?: ReviewCoverageItem[]
  commit?: string
  base?: string
  artifactKind?: string
  artifactId?: string
  artifactRevision?: string
}

export type ReviewDispatchMode = 'automatic' | 'manual'

export interface ProjectPolicy {
  autonomy: Autonomy
  requirementReviewMode: ReviewDispatchMode
  codeReviewMode: ReviewDispatchMode
  autoTesting: boolean
  autoRetry: boolean
  autoCommit: boolean
  autoPush: boolean
  autoMerge: boolean
  requireRequirementConfirmation: boolean
  requireFinalAcceptance: boolean
  reviewerDistinctModel?: boolean
  maxAttempts: number
  maxReviewRetries: number
  maxTestRetries: number
  timeoutMinutes: number
  /** 项目策略乐观并发版本；旧配置按 0 读取。 */
  revision: number
}

export interface AgentView {
  agentId: string
  name: string
  description: string
  domain: string
  tags: string[]
  preset: string
  assignable: boolean
  enabled: boolean
  runtimeStatus: 'unknown' | 'available' | 'busy'
}

export type CapabilityType = 'agent' | 'tool' | 'test_engine' | 'git_executor' | 'command_executor' | 'human' | 'external_service'
export type CapabilityAvailability = 'available' | 'unavailable' | 'unknown'
export type CapabilityHealth = 'healthy' | 'degraded' | 'unhealthy' | 'unknown'

/** JSON Schema carried by the read-only capability catalog. */
export type CapabilitySchemaType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
export type CapabilitySchemaScalar = string | number | boolean | null
export interface CapabilitySchema {
  type?: CapabilitySchemaType
  oneOf?: CapabilitySchema[]
  properties?: Record<string, CapabilitySchema>
  required?: string[]
  additionalProperties?: boolean
  items?: CapabilitySchema
  enum?: CapabilitySchemaScalar[]
  const?: CapabilitySchemaScalar
  description?: string
  title?: string
}

/** Unified, read-only description of an executable or decision capability. */
export interface CapabilityView {
  capabilityId: string
  name: string
  type: CapabilityType
  description: string
  inputSchema: CapabilitySchema
  outputSchema: CapabilitySchema
  supportedTasks: string[]
  requiredPermissions: string[]
  supportedScopes: string[]
  concurrencyClass: string
  availability: CapabilityAvailability
  health: CapabilityHealth
  version: string
  owner: string
}

/** Existing Workbench tool metadata adapted into the Capability contract. */
export interface ToolCapabilityDescriptor {
  key: string
  name: string
  description: string
  inputSchema?: CapabilitySchema
  outputSchema?: CapabilitySchema
}

export interface PolicyView {
  policyId: string
  ticketId: string
  projectId: string
  permissionCeiling: 'read-only' | 'workspace-write' | 'danger-full-access'
  allowedTools: string[]
  deniedTools: string[]
  allowedCommands: string[]
  deniedCommands: string[]
  writes: string[]
  network: boolean
  version: number
  createdAt: string
}

export interface MandateView {
  mandateId: string
  ticketId: string
  projectId: string
  agentId?: string
  assignmentId?: string
  sessionId?: string
  scope: 'once' | 'session' | 'ticket'
  operation: string
  policyVersion: number
  issuedAt: string
  expiresAt?: string
  revokedAt?: string
}

export interface ApprovalView {
  approvalId: string
  ticketId: string
  projectId?: string
  assignmentId?: string
  sessionId?: string
  agentId?: string
  resource?: string
  policyVersion?: number
  tool: string
  operation: string
  reason: string
  status: ApprovalStatus
  scope: 'once' | 'session' | 'ticket'
  createdAt: string
  decidedAt?: string
  decidedBy?: string
  decisionRequestId?: string
  requestedScope?: 'once' | 'session' | 'ticket'
  decisionComplete?: boolean
}

export interface DeliverableView {
  /** Provenance from a verified applied report receipt, not inferred from shared Assignment. */
  sourceReportId?: string
  sourceSessionId?: string
  deliverableId: string
  ticketId: string
  assignmentId: string
  name: string
  kind: string
  path?: string
  version: number
  createdAt: string
  assetKind?: OriginKind | 'run'
  assetId?: string
  assetModule?: string
  assetTitle?: string
}
export interface EventView { eventId: string; ticketId: string; at: string; type: string; message: string }
export type RunDiagnosticSeverity = 'info' | 'warning' | 'error'
export interface RunDiagnosticView {
  code: string
  severity: RunDiagnosticSeverity
  message: string
}
export interface RunResourceView {
  isolationId: string
  intent: 'read' | 'write' | 'test'
  mode: 'worktree' | 'directory' | 'shared-readonly'
  status: 'leased' | 'released' | 'failed'
  executionRoot: string
  dataRoot: string
  reportRoot: string
  port?: number
  createdAt: string
  releasedAt?: string
  releaseReason?: string
  retainedOutputs?: { retainedAt: string; manifestSha256: string; roots: { kind: 'data' | 'report'; files: number; bytes: number }[] }
}
export interface RunCenterActions {
  canCancel: boolean
  canResume: boolean
  canRetry: boolean
}
export interface RunCenterRunView {
  /** False identifies a read-only historical Assignment; omitted by older Hosts. */
  current?: boolean
  runId: string
  ticketId: string
  projectId: string
  title: string
  stage: StageName
  ticketStatus: TicketStatus
  waitingOn?: WaitingOn
  assignmentId?: string
  assignmentStatus?: AssignmentStatus
  assignmentEndReason?: AssignmentEnd
  sessionId?: string
  sessionStatus?: SessionStatus
  isolationId?: string
  startedAt?: string
  endedAt?: string
  durationMs?: number
  latestReport?: { state: ReportState; summary: string; unresolved: string[]; createdAt: string }
  diagnostics: RunDiagnosticView[]
  events: EventView[]
  resource?: RunResourceView
  actions: RunCenterActions
}
export interface RunCenterSummary {
  total: number
  queued: number
  active: number
  attention: number
  terminal: number
  leasedResources: number
}
export type RunCenterWorkflowKind = 'quick-fix' | 'feature' | 'full-project' | 'specialized'
export interface WorkflowVerdictSample {
  observed: number
  passed: number
}
export interface WorkflowDurationSample {
  sampleCount: number
  medianMs?: number
}
export interface RunCenterAssessmentMetrics {
  openBlockedTickets: number
  firstExecutionEval: WorkflowVerdictSample
  firstReview: Record<ReviewTargetKind, WorkflowVerdictSample>
  reviewedTickets: number
  requestedReworkTickets: number
  cycleSampleCount: number
  medianCycleTimeMs?: number
  queueWait?: WorkflowDurationSample
  dispatchLatency?: WorkflowDurationSample
  stageDwell?: (WorkflowDurationSample & { stage: StageName })[]
}
export interface RunCenterWorkflowMetrics {
  kind: RunCenterWorkflowKind
  totalTickets: number
  terminalTickets: number
  completedTickets: number
  /** Completed tickets with valid created/completed timestamps. */
  elapsedSampleCount: number
  /** Omitted below the minimum sample size. */
  medianLeadTimeMs?: number
  assessments?: RunCenterAssessmentMetrics
}
export type WorkerSlotBlockingCode = 'ACTIVE' | 'STOP_PENDING' | 'RUNTIME_UNKNOWN' | 'CROSS_EPOCH_RUNTIME_UNKNOWN' | 'MISSING_SESSION'
export interface WorkerSlotBlocker {
  key: string
  projectId?: string
  ticketId?: string
  title?: string
  ticketStatus?: TicketStatus
  assignmentId?: string
  sessionId?: string
  blockingCode: WorkerSlotBlockingCode
  canRetryStop: boolean
}
export interface GlobalWorkerSlots {
  occupied: number
  active: number
  limit: number
  blockers: WorkerSlotBlocker[]
}
export interface RetryStopInput { projectId: string; ticketId: string; assignmentId: string; sessionId: string }
export interface RetryStopResult {
  state: 'confirmed' | 'quarantined'
  slotReleased: boolean
  cleanupPending?: boolean
  blockingCode?: WorkerSlotBlockingCode
}
export interface RunCenterView {
  globalSlots?: GlobalWorkerSlots
  project: ProjectOption
  runs: RunCenterRunView[]
  events: EventView[]
  summary: RunCenterSummary
  workflowMetrics?: RunCenterWorkflowMetrics[]
  revision: number
  updatedAt: string
}
export interface MigrationCheckView {
  migrationId: string
  sourceChecksum: string
  targetChecksum: string
  sourceSchemaVersion: number
  targetSchemaVersion: number
  capturedAt: string
  dryRun: true
  ready: boolean
  blockers: string[]
  counts: { missing: number; changed: number; extra: number; duplicates: number }
  shadow: { matched: number; changed: number; missing: number; extra: number; consistent: boolean; differences: { id: string; kind: 'missing' | 'changed' | 'extra' }[] }
}

export interface MessageView { messageId: string; ticketId: string; assignmentId?: string; form: string; summary: string; createdAt: string }
export interface NotificationView { notificationId: string; ticketId: string; kind: string; message: string; createdAt: string; deliveredAt?: string }

export type PromptSection = 'communication' | 'ticketScope' | 'delivery'
export type PromptSections = Record<PromptSection, string>
export interface PromptVersionView {
  revision: number
  sections: PromptSections
  createdAt: string
  source: 'default' | 'panel' | 'tool'
  baseRevision?: number
}
export interface PromptStateView {
  current: PromptVersionView
  history: PromptVersionView[]
  defaultChanged: { changed: boolean; previous?: PromptSections }
}
export interface SavePromptsInput {
  baseRevision?: number
  sections: PromptSections
  source?: 'panel' | 'tool'
}

export type VersionDelivery = { state: 'integrated' } | { state: 'pending' | 'final'; candidate: string }

export interface TicketDetailView {
  versionDelivery?: VersionDelivery
  ticket: TicketView
  assignments: AssignmentView[]
  sessions: SessionView[]
  reports: ReportView[]
  eval?: EvalView
  /** Settled historical evaluations; omitted by legacy hosts. Never replaces the current Eval. */
  evalHistory?: Pick<EvalView, 'evalId' | 'ticketId' | 'assignmentId' | 'gate' | 'checks' | 'summary' | 'createdAt'>[]
  qualityHistory?: { assignmentId: string; recordedAt: string; result: FormalQualityView }[]
  reviews: ReviewView[]
  policy?: PolicyView
  mandates: MandateView[]
  approvals: ApprovalView[]
  deliverables: DeliverableView[]
  events: EventView[]
  messages: MessageView[]
  notifications: NotificationView[]
  context?: TaskContextView
  decisionContext?: TicketDecisionContext
  passBlocker?: string
  pendingResidualRisks?: PendingResidualRiskView[]
}

export interface ProjectOption { id: string; name: string; projectRoot: string }
/** Host-reported abilities that the settings UI may safely present as available. */
export interface WorkspaceCapabilities {
  roleModelOverride: boolean
  orchestratorModelInheritance: boolean
  autoPush: boolean
  autoMerge: boolean
  projectWorkerLimit: boolean
}

export interface SuperagentWorkspaceView {
  workbenchAvailable: boolean
  /** 工作区根目录：客户端用它读取工作台记住的当前项目，面板不再单独维护一份项目记忆。 */
  workspaceRoot?: string
  projects: ProjectOption[]
  selectedProjectId?: string
  maxConcurrentWorkers: number
  activeTicketId?: string
  /** Actual runtime abilities; settings must not infer them from policy toggles. */
  capabilities: WorkspaceCapabilities
  /** Runtime team catalog, including each Agent's fixed Preset. */
  agents: AgentView[]
}

/** Agent 扩展的只读投影：工具、Skills、插件；不进入持久化 AgentRecord。 */
export type AgentExtensionKind = 'skill' | 'plugin' | 'tool'
export type AgentExtensionStatus = 'available' | 'unknown' | 'unavailable'

export interface AgentExtensionView {
  id: string
  kind: AgentExtensionKind
  name: string
  description?: string
  /** Runtime availability; a readable file or preset declaration is not runtime evidence. */
  status: AgentExtensionStatus
  /** 包声明来源：preset / skills / skills-ui / workbench / root。 */
  source: string
}

export interface AgentExtensionSet {
  agentId: string
  preset: string
  skills: AgentExtensionView[]
  plugins: AgentExtensionView[]
  tools: AgentExtensionView[]
  coverage: { skills: 'complete' | 'unknown'; plugins: 'complete' | 'unknown'; tools: 'complete' | 'unknown' }
  sourceRevision?: string
}

/** Agent 团队页的轻量快照：不读取工作台项目/资产，只回答「有哪些 Agent、能否派发」。 */
export interface SuperagentTeamView {
  agents: AgentView[]
  capabilities: WorkspaceCapabilities
  maxConcurrentWorkers: number
  /** 包声明 + skills 目录的只读投影；读取失败时整组未知，不伪造成员能力。 */
  extensions?: AgentExtensionSet[]
}

export interface TechnicalAuditScope {
  paths: string[]
  dimensions: string[]
  timeboxMinutes: number
}

export interface CreateTicketInput {
  /** Explicit professional entry for a direct human request. Work callers use the saved Work origin. */
  scenarioEntry?: string
  scenarioSource?: { assetType: ScenarioSourceKind; assetId: string; revision?: string }
  scenarioStepIds?: Record<string, string>
  /** Digest returned by the read-only preview and explicitly confirmed by the human caller. */
  scenarioConfirmation?: string
  projectId: string
  title: string
  goal: string
  kind?: string
  workflowRisk?: WorkflowRisk
  stages?: StageName[]
  priority?: 'P0' | 'P1' | 'P2'
  autonomy?: Autonomy
  acceptance?: { acId?: string; text: string }[]
  plan?: PlanStep[]
  agentId?: string
  /** Only accepted on explicitly human-created technical-audit tickets. */
  technicalAudit?: TechnicalAuditScope
  /** 已存在的同项目 Ticket；全部 COMPLETED 后才可派发。 */
  dependsOn?: string[]
  links?: TicketLink[]
  sourceKind?: string
  requestId?: string
  origin?: TaskOrigin
  importedStages?: ImportedStage[]
}

export interface SubmitTicketInput extends CreateTicketInput { requestId: string }

export interface TicketDecisionContext {
  ticketId: string
  projectId: string
  projectRoot: string
  stage: StageName
  status: TicketStatus
  revision: number
  policyRevision: number
  contextHash: string
}

export interface TicketDecisionInputV2 {
  ticketId: string
  requestId: string
  expectedRevision: number
  contextHash: string
  decision: Decision
  note?: string
  riskDecisions?: RiskDecisionInput[]
}

export interface TicketDecisionReceipt {
  decidedBy?: 'owner'
  requestId: string
  ticketId: string
  projectId: string
  projectRoot: string
  contextHash: string
  decision: Decision
  stageBefore: StageName
  revisionBefore: number
  resultStage: StageName
  resultRevision: number
  resultStatus: TicketStatus
  decidedAt: string
  riskDecisions?: RiskDecisionRecord[]
}

/** Public decision result: receipt is immutable for the requestId, ticket reflects latest state. */
export interface TicketDecisionResponse {
  receipt: TicketDecisionReceipt
  ticket: TicketView
}

export interface ReportEvidenceInput { acId: string; kind: string; locator: string; note?: string }
export interface ReportArtifactInput { kind: OriginKind; id: string; title: string; moduleId?: string; path?: string; requirementVersionId?: string }
export interface ReportInput {
  ticketId: string
  state: ReportState
  summary: string
  engineeringReport?: DeepEngineeringReport
  evidence?: ReportEvidenceInput[]
  deliverables?: string[]
  artifacts?: ReportArtifactInput[]
  unresolved?: string[]
  residualRisks?: ResidualRiskItem[]
  humanAction?: string
  requestId: string
}


export interface BoardTicketView {
  ticket: TicketView
  progress: { passed: number; total: number; percent: number }
  activeAgent?: { agentId: string; name: string; sessionId: string; startedAt: string }
  pendingApprovals: number
  /** 1-based position among READY tickets waiting for a worker slot. */
  queuePosition?: number
  lastEvent?: { at: string; type: string; message: string }
  nextAction?: NextAction
  context?: TaskContextView
}

export interface BoardStats {
  total: number
  running: number
  queued: number
  review: number
  blocked: number
  paused: number
  completed: number
  /** Tickets whose next step needs a person: review + blocked + paused. */
  attention: number
}

export interface BoardView {
  project: ProjectOption
  autonomy: Autonomy
  tickets: BoardTicketView[]
  stats: BoardStats
  /** 系统健康：只报需要人看的量，不把正常状态塞进面板。 */
  health?: { workers: number; occupiedWorkers?: number; maxWorkers: number; queue: number; effectsPending: number; effectsFailed: number }
  orchestratorSessionId: string
  revision: number
  updatedAt: string
  tasks?: TaskWorkflow[]
}

export interface SuperagentChange {
  projectId: string
  ticketId?: string
  kind: string
  at: string
}
