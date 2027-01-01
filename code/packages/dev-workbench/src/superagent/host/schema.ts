import { assignmentRequirementScopeSchema, requirementVersionBindingSchema } from '../../shared/requirement-binding.ts'
import { sourceRevisionSchema } from '../../shared/source-revision.ts'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

export const ticketStatusSchema = z.enum([
  'CREATED', 'PLANNING', 'READY', 'ASSIGNED', 'IN_PROGRESS',
  'BLOCKED', 'PAUSED', 'REVIEW', 'COMPLETED', 'FAILED', 'CANCELLED',
])
export const stageNameSchema = z.enum(['analysis', 'requirements', 'design', 'development', 'testing', 'delivery'])
export const stageStatusSchema = z.enum(['PENDING', 'READY', 'RUNNING', 'REVIEW', 'PASSED', 'FAILED', 'SKIPPED', 'CANCELLED'])
export const assignmentStatusSchema = z.enum(['PENDING', 'DISPATCHING', 'RUNNING', 'ENDED'])
export const assignmentEndSchema = z.enum(['COMPLETED', 'FAILED', 'INTERRUPTED', 'CANCELLED', 'TIMEOUT'])
export const sessionStatusSchema = z.enum(['STARTING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'INTERRUPTED', 'CANCELLED', 'TIMED_OUT'])
export const reportStateSchema = z.enum(['progress', 'ready', 'blocked', 'failed', 'dropped'])
export const evalGateSchema = z.enum(['PASS', 'FAIL', 'INCOMPLETE'])
export const decisionSchema = z.enum(['PASS', 'FAIL', 'NEEDS_REVIEW', 'INCOMPLETE'])
export const approvalStatusSchema = z.enum(['pending', 'approved', 'rejected', 'expired'])

/** 执行控制面：停止观察与停止状态都是可选字段，旧记录与旧代码可忽略。 */
export const stopObservationStateSchema = z.enum(['running', 'stopping', 'stopped', 'absent', 'unknown'])
export const stopObservationSchema = z.object({
  state: stopObservationStateSchema,
  source: z.enum(['session-controller', 'agents', 'cancel-ack']),
  status: z.string().optional(),
  epoch: z.string(),
  at: z.string(),
})
export const stopStateSchema = z.enum(['stop-pending', 'stop-confirmed', 'quarantined'])
export const stopRecordSchema = z.object({
  state: stopStateSchema,
  requestedAt: z.string(),
  confirmedAt: z.string().optional(),
  reason: z.string(),
  requestedBy: z.enum(['cancel', 'pause', 'timeout', 'dispatch-failure', 'report', 'retry', 'recovery', 'manual']),
  observation: stopObservationSchema.optional(),
})
export const quarantineSummarySchema = z.object({
  state: z.enum(['stop-pending', 'quarantined']),
  assignmentId: z.string(),
  sessionId: z.string(),
  isolationId: z.string().optional(),
  reason: z.string(),
  since: z.string(),
  lastObservation: stopObservationSchema.optional(),
})

const acceptanceSchema = z.object({ acId: z.string(), text: z.string(), status: z.enum(['pending', 'met', 'unmet']) })
export const planRoleSchema = z.enum(['execute', 'review', 'test', 'deliver'])
export const planStatusSchema = z.enum(['PENDING', 'RUNNING', 'PASSED', 'FAILED', 'SKIPPED', 'CANCELLED'])
const planStepSchema = z.object({
  id: z.string(),
  title: z.string(),
  stage: stageNameSchema,
  agentId: z.string(),
  instruction: z.string(),
  role: planRoleSchema.optional(),
  engineeringMode: z.enum(['standard', 'deep']).optional(),
  /** 审核步骤的审核对象；缺省按阶段推导，旧计划没有该字段时行为不变。 */
  reviewTarget: z.enum(['requirement', 'code', 'integration']).optional(),
  status: planStatusSchema.optional(),
  dependsOn: z.array(z.string()).optional(),
})
const stageStateSchema = z.object({
  name: stageNameSchema,
  status: stageStatusSchema,
  assignmentId: z.string().optional(),
  enteredAt: z.string().optional(),
  acceptedAt: z.string().optional(),
})
const linkSchema = z.object({ kind: z.enum(['requirement', 'proposal', 'run', 'document', 'feedback', 'defect', 'ticket', 'work']), id: z.string(), title: z.string() })
const originSchema = z.object({
  kind: z.enum(['requirement', 'proposal', 'feedback', 'defect', 'document', 'ticket', 'text']),
  id: z.string(),
  title: z.string(),
  moduleId: z.string().optional(),
  revision: z.string().optional(),
  updatedAt: z.string().optional(),
  summary: z.string().optional(),
})
const importedStageSchema = z.object({
  stage: stageNameSchema,
  source: originSchema,
  artifactIds: z.array(z.string()),
  snapshotAt: z.string(),
  snapshotHash: z.string().optional(),
  summary: z.string(),
})
const sessionMetricsSchema = z.object({
  messages: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  lastActivityAt: z.string().optional(),
})
const evidenceSchema = z.object({ acId: z.string(), kind: z.string(), locator: z.string(), note: z.string() })
const evalCheckSchema = z.object({ name: z.string(), ok: z.boolean(), detail: z.string() })

/** GitHub PR 引用：只在 GitHub 远端创建，随 Ticket 持久化以便重试与审计。 */
const pullRequestSchema = z.object({
  number: z.number().int().positive(),
  url: z.string(),
  base: z.string(),
  branch: z.string(),
  state: z.string().optional(),
  createdAt: z.string(),
  mergedAt: z.string().optional(),
  mergeCommit: z.string().optional(),
  createdSourceCommit: z.string().optional(),
  createdBaseCommit: z.string().optional(),
  createdReviewId: z.string().optional(),
  createdReviewAssignmentId: z.string().optional(),
  mergedSourceCommit: z.string().optional(),
  mergedBaseCommit: z.string().optional(),
  mergedReviewId: z.string().optional(),
  mergedReviewAssignmentId: z.string().optional(),
  mergedBy: z.string().optional(),
  createdRequirementVersions:z.array(requirementVersionBindingSchema).optional(),
  mergedRequirementVersions:z.array(requirementVersionBindingSchema).optional(),
})

export const residualRiskSeveritySchema = z.enum(['low', 'medium', 'high'])
export const residualRiskItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  statement: z.string().trim().min(1).max(500),
  impact: z.string().trim().min(1).max(500),
  mitigation: z.string().trim().min(1).max(500).optional(),
  severity: residualRiskSeveritySchema.optional(),
}).strict()

export const riskDecisionActionSchema = z.enum(['accept', 'reject', 'escalate-unresolved'])
export const riskDecisionRecordSchema = z.object({
  riskKey: z.string().min(1),
  action: riskDecisionActionSchema,
  note: z.string().max(500).optional(),
  riskId: z.string().min(1),
  reportId: z.string().min(1),
  stage: stageNameSchema,
  statement: z.string().min(1),
})

const humanDecisionReceiptSchema = z.object({
  decidedBy: z.literal('owner').optional(),
  requestId: z.string().min(1).max(128),
  ticketId: z.string().min(1),
  projectId: z.string().min(1),
  projectRoot: z.string().min(1),
  contextHash: z.string().regex(/^[a-f0-9]{64}$/),
  decision: decisionSchema,
  stageBefore: stageNameSchema,
  revisionBefore: z.number().int().nonnegative(),
  resultStage: stageNameSchema,
  resultRevision: z.number().int().nonnegative(),
  resultStatus: ticketStatusSchema,
  decidedAt: z.string().min(1),
  intentHash: z.string().regex(/^[a-f0-9]{64}$/),
  eventMessage: z.string().min(1),
  riskDecisions: z.array(riskDecisionRecordSchema).optional(),
})

export const ticketSchema = z.object({
  ticketId: z.string(),
  projectId: z.string(),
  projectRoot: z.string(),
  versionTarget: z.object({
    releaseId: z.string(), ledgerRevision: z.number().int().nonnegative(), repository: z.string(),
    integrationBranch: z.string(), finalTarget: z.string(), owner: z.string(),
    requirementIds: z.array(z.string()).min(1), initialBaseCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  }).optional(),
  versionHandoff: z.object({
    state: z.enum(['pending','confirmed']), repository: z.string(), branch: z.string(),
    checkpoint: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    initialBaseCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
    previousWriter: z.string(), receivingHost: z.string(), hostEpoch: z.string(), previousWriterStoppedByHuman: z.literal(true),
    requestedAt: z.string(), confirmedAt: z.string().optional(),
  }).optional(),
  title: z.string(),
  goal: z.string(),
  kind: z.string(),
  workflowRisk: z.enum(['low', 'medium', 'high']).optional(),
  scenarioComposition: z.object({
    entry: z.string(),
    planFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    workId: z.string().optional(),
    sourceFingerprint: z.string().optional(),
    resolverVersion: z.number().int().positive(),
    workspaceIdentity: z.string(),
    workspaceRevision: z.number().int().nonnegative(),
    projectRevision: z.number().int().nonnegative(),
    scenarioVersions: z.array(z.object({ id: z.string(), version: z.number().int().positive() })),
    primaryScenarioIds: z.array(z.string()),
    requiredScenarioIds: z.array(z.string()),
    steps: z.array(z.object({ stepId: z.string(), scenarioIds: z.array(z.string()), agentId: z.string(), preset: z.string() })),
    source: z.object({ projectId: z.string(), assetType: z.string(), assetId: z.string(), revision: z.string().optional() }).optional(),
  }).optional(),
  technicalAudit: z.object({
    paths: z.array(z.string()),
    dimensions: z.array(z.string()),
    timeboxMinutes: z.number().int().min(1).max(120),
  }).optional(),
  sourceKind: z.string(),
  status: ticketStatusSchema,
  // Internal write-ahead receipt; legacy tickets without it remain readable.
  creationReceipt: z.object({
    key: z.string().optional(),
    intentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    intendedStatus: z.enum(['CREATED', 'READY', 'BLOCKED']),
    blockedReason: z.string().optional(),
    events: z.array(z.object({ type: z.string(), message: z.string() })),
    complete: z.boolean(),
  }).optional(),
  stage: stageNameSchema,
  stages: z.array(stageStateSchema),
  acceptance: z.array(acceptanceSchema),
  plan: z.array(planStepSchema),
  autonomy: z.enum(['manual', 'confirm', 'auto']),
  priority: z.enum(['P0', 'P1', 'P2']),
  mode: z.literal('async'),
  attempt: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  parentTicketId: z.string().optional(),
  dependsOn: z.array(z.string()),
  activeAssignmentId: z.string().optional(),
  activeStepId: z.string().optional(),
  /** Present while a start/retry waits for a worker slot; the scheduler drains it in order. */
  queuedAt: z.string().optional(),
  /** Queued retries must resume the original Assignment, not fall through to a fresh dispatch. */
  queuedRetry: z.object({ assignmentId: z.string(), mode: z.enum(['new-session', 'resume']) }).optional(),
  /** Set only when the user explicitly requests a manual independent review. */
  reviewDispatchRequestedAt: z.string().optional(),
  directoryCodeReview: z.object({
    stepId: z.string(), producerAssignmentId: z.string(), revision: z.string().regex(/^[a-f0-9]{64}$/),
    files: z.array(z.string()).min(1).max(256),
  }).optional(),
  latestEvalId: z.string().optional(),
  latestDecision: decisionSchema.optional(),
  revision: z.number().int().nonnegative(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().optional(),
  blockedReason: z.string().optional(),
  links: z.array(linkSchema),
  origin: originSchema.optional(),
  importedStages: z.array(importedStageSchema).optional(),
  contextStatus: z.enum(['complete', 'missing', 'stale']).optional(),
  contextMissing: z.array(z.string()).optional(),
  /** 最近一次 GitHub PR；缺失表示还没走 PR 环节。 */
  pullRequest: pullRequestSchema.optional(),
  /** 停止未确认时面向 Run Center 的汇总；Ticket 主状态仍按原语义写入。 */
  quarantine: quarantineSummarySchema.optional(),
  /** Persisted human decision receipts; legacy tickets without it remain readable. */
  humanDecisionReceipts: z.array(humanDecisionReceiptSchema).optional(),
})

export type PullRequestRecord = z.infer<typeof pullRequestSchema>
export type HumanDecisionReceiptRecord = z.infer<typeof humanDecisionReceiptSchema>

const scenarioExecutionSchema = z.object({
  planFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  stepId: z.string(),
  scenarioIds: z.array(z.string()),
  agentId: z.string(),
  preset: z.string(),
})

export const assignmentSchema = z.object({
  requirementScope:assignmentRequirementScopeSchema.optional(),
  scenarioExecution: scenarioExecutionSchema.optional(),
  assignmentId: z.string(),
  ticketId: z.string(),
  agentId: z.string(),
  stage: stageNameSchema,
  instruction: z.string(),
  expectedOutput: z.string(),
  status: assignmentStatusSchema,
  stepId: z.string().optional(),
  role: planRoleSchema.optional(),
  sessionIds: z.array(z.string()),
  currentSessionId: z.string().optional(),
  attempt: z.number().int().positive(),
  createdAt: z.string(),
  startedAt: z.string().optional(),
  deadlineAt: z.string().optional(),
  dispatchTimings: z.array(z.object({
    queuedAt: z.string().optional(),
    preparedAt: z.string(),
    confirmedAt: z.string(),
  })).optional(),
  endedAt: z.string().optional(),
  endReason: assignmentEndSchema.optional(),
  isolationId: z.string().optional(),
  /** 逻辑终态之后仍需保留槽位与隔离，直到停止确认。 */
  stop: stopRecordSchema.optional(),
})

/** Prompt 审计元数据：只记录 ID、版本与哈希，不记录完整正文。 */
export const promptTraceSchema = z.object({
  pack: z.string(),
  packVersion: z.number().int().positive(),
  pluginVersion: z.string(),
  composedHash: z.string(),
  teamRules: z.object({ revision: z.number().int().nonnegative(), hash: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
  fragments: z.array(z.object({
    id: z.string(),
    version: z.number().int().positive(),
    hash: z.string(),
  })),
})

export const sessionSchema = z.object({
  testAssetWrites: z.array(z.object({
    kind: z.enum(['script', 'data']),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  })).max(12).optional(),
  toolEvidence: z.array(z.object({
    callSeq: z.number().int().nonnegative(),
    resultSeq: z.number().int().nonnegative(),
    tool: z.string().max(96),
    outcome: z.enum(['returned', 'error']),
  })).max(24).optional(),
  // Relative file identities are private Host review inputs.
  testAssetReviewFiles: z.array(z.object({
    kind: z.enum(['script', 'data']),
    path: z.string(),
    revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    writeId: z.string().optional(),
  })).optional(),
  scenarioExecution: scenarioExecutionSchema.optional(),
  sessionId: z.string(),
  assignmentId: z.string(),
  ticketId: z.string(),
  agentId: z.string(),
  preset: z.string(),
  modelId: z.string().optional(),
  status: sessionStatusSchema,
  startedAt: z.string(),
  endedAt: z.string().optional(),
  error: z.string().optional(),
  metrics: sessionMetricsSchema.optional(),
  /** 本次会话实际使用的 Prompt Pack 与片段版本；完整正文仍在任务产物 prompt.md。 */
  integrationDirectory: sourceRevisionSchema.optional(),
  promptTrace: promptTraceSchema.optional(),
  auditReads: z.array(z.object({ path: z.string(), locator: z.string() })).optional(),
  /** 启动期工作区修复失败的一次性结论；一旦写入就不再每次启动重试。 */
  workspaceRepair: z.object({ at: z.string(), reason: z.string() }).optional(),
  isolationId: z.string().optional(),
  executionRoot: z.string().optional(),
  /** 派发时的宿主进程标识；用于判断 absent 是否属于当前 Host。 */
  hostEpoch: z.string().optional(),
  stop: stopRecordSchema.optional(),
})

export const isolationIntentSchema = z.enum(['read', 'write', 'test'])
export const isolationModeSchema = z.enum(['worktree', 'directory', 'shared-readonly'])
export const isolationStatusSchema = z.enum(['leased', 'released', 'failed'])

export const isolationSchema = z.object({
  isolationId: z.string(),
  ticketId: z.string(),
  assignmentId: z.string(),
  sessionId: z.string(),
  projectRoot: z.string(),
  repoRoot: z.string().optional(),
  executionRoot: z.string(),
  worktreePath: z.string().optional(),
  seedCommit: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/).optional(),
  gitRepository: z.string().optional(),
  gitScope: z.object({ repository: z.string(), branch: z.string() }).optional(),
  dataRoot: z.string(),
  reportRoot: z.string(),
  port: z.number().int().positive().optional(),
  env: z.record(z.string(), z.string()),
  intent: isolationIntentSchema,
  mode: isolationModeSchema,
  status: isolationStatusSchema,
  cleanup: z.enum(['on-complete', 'retain-on-failure']),
  integrationHold: z.object({ branch: z.string(), sourceCommit: z.string() }).optional(),
  createdAt: z.string(),
  releasedAt: z.string().optional(),
  releaseReason: z.string().optional(),
  retainedOutputs: z.object({
    retainedAt: z.string(), manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
    roots: z.array(z.object({ kind: z.enum(['data', 'report']), files: z.number().int().positive(), bytes: z.number().int().nonnegative() })).max(2),
  }).optional(),
  /** status 保持 leased/released/failed；停止是否可释放由 stop.state 决定。 */
  stop: stopRecordSchema.optional(),
})

const shortEngineeringText = z.string().trim().min(1).max(500)
const measurementRun = z.string().regex(/^run:[A-Za-z0-9._-]+$/)
export const deepEngineeringReportSchema = z.object({
  scope: shortEngineeringText,
  findings: z.array(shortEngineeringText).max(12),
  tradeoffs: shortEngineeringText,
  remainingRisks: shortEngineeringText,
  evidenceLocators: z.array(shortEngineeringText).min(1).max(16),
  performance: z.union([
    z.object({ status: z.literal('not-applicable'), reason: shortEngineeringText }).strict(),
    z.object({ status: z.literal('not-measured'), reason: shortEngineeringText }).strict(),
    z.object({
      status: z.literal('measured'), unit: shortEngineeringText, environment: shortEngineeringText,
      baseline: z.number().finite().nonnegative(), candidate: z.number().finite().nonnegative(),
      baselineRun: measurementRun, candidateRun: measurementRun,
    }).strict(),
  ]),
}).strict()

export const reportSchema = z.object({
  reportId: z.string(),
  ticketId: z.string(),
  assignmentId: z.string(),
  sessionId: z.string(),
  state: reportStateSchema,
  summary: z.string(),
  evidence: z.array(evidenceSchema),
  engineeringReport: deepEngineeringReportSchema.optional(),
  deliverables: z.array(z.string()),
  unresolved: z.array(z.string()),
  residualRisks: z.array(residualRiskItemSchema).max(24).optional(),
  residualRiskDeclared: z.boolean().optional(),
  humanAction: z.string().optional(),
  receipt: z.object({
    intentHash: z.string().regex(/^[a-f0-9]{64}$/),
    baseRevision: z.number().int().nonnegative(),
    artifacts: z.array(z.lazy(() => deliverableSchema)),
    artifactLinks: z.array(linkSchema),
    terminal: z.object({
      evalRecord: z.lazy(() => evalSchema),
      plan: z.array(planStepSchema),
      attributedTitles: z.array(z.string()),
      handoffCount: z.number().int().nonnegative().optional(),
    }).optional(),
    conflict: z.string().optional(),
    complete: z.boolean(),
  }).optional(),
  createdAt: z.string(),
})

const formalQualityStatusSchema = z.enum(['not-run', 'blocked', 'failed', 'missing', 'stale', 'passed'])
const formalQualitySchema = z.object({
  status: formalQualityStatusSchema,
  source: z.enum(['workbench-run', 'development-side', 'none']),
  sourceCommit: z.string().optional(),
  sourceRevision: sourceRevisionSchema.optional(),
  records: z.array(z.object({ locator: z.string(), status: formalQualityStatusSchema, acIds: z.array(z.string()).optional(), requirementVersions:z.array(requirementVersionBindingSchema).optional(), sourceAssignmentId:z.string().optional(), sourceEvalId:z.string().optional() })),
  versionEvidenceComplete:z.boolean().optional(),
})

export const evalSchema = z.object({
  requirementScope:assignmentRequirementScopeSchema.optional(),
  requirementScopeStatus:z.enum(['current','legacy-unbound','unverified','changed','unavailable']).optional(),
  evalId: z.string(),
  ticketId: z.string(),
  assignmentId: z.string(),
  gate: evalGateSchema,
  checks: z.array(evalCheckSchema),
  formalQuality: formalQualitySchema.optional(),
  summary: z.string(),
  stage: stageNameSchema.optional(),
  commit: z.string().optional(),
  reviewIds: z.array(z.string()).optional(),
  executorModelId: z.string().optional(),
  reviewerModelId: z.string().optional(),
  integrationDirectory: sourceRevisionSchema.optional(),
  verifiedRequirements: z.array(z.object({ requirementId: z.string().min(1), versionId: z.string().min(1).max(160) })).optional(),
  createdAt: z.string(),
})

export const reviewSeveritySchema = z.enum(['BLOCKER', 'CRITICAL', 'MAJOR', 'MINOR', 'INFO'])
export const reviewCategorySchema = z.enum([
  'FUNCTIONAL',
  'ARCHITECTURE',
  'QUALITY',
  'SECURITY',
  'TEST',
  'MAINTAINABILITY',
])
export const reviewResultSchema = z.enum(['PASS', 'NEEDS_FIX', 'BLOCKED'])
const reviewFindingSchema = z.object({
  id: z.string(),
  severity: reviewSeveritySchema,
  category: reviewCategorySchema,
  file: z.string().optional(),
  line: z.number().int().positive().optional(),
  problem: z.string(),
  impact: z.string().optional(),
  suggestion: z.string().optional(),
})

export const reviewCoverageSchema = z.object({
  acId: z.string(),
  status: z.enum(['covered', 'partial', 'uncovered']),
  note: z.string().optional(),
})

export const reviewSchema = z.object({
  reviewId: z.string(),
  ticketId: z.string(),
  assignmentId: z.string(),
  sessionId: z.string(),
  stage: stageNameSchema,
  reviewerAgentId: z.string(),
  modelId: z.string().optional(),
  targetKind: z.enum(['requirement', 'code', 'integration']),
  result: reviewResultSchema,
  summary: z.string(),
  findings: z.array(reviewFindingSchema),
  /** 汇总审核的 AC 覆盖矩阵；其余审核类型不带。 */
  coverage: z.array(reviewCoverageSchema).optional(),
  checks: z
    .object({
      requirement_match: z.enum(['PASS', 'FAIL', 'UNKNOWN']).optional(),
      architecture_match: z.enum(['PASS', 'FAIL', 'UNKNOWN']).optional(),
      security: z.enum(['PASS', 'FAIL', 'UNKNOWN']).optional(),
      test_quality: z.enum(['PASS', 'FAIL', 'UNKNOWN']).optional(),
    })
    .optional(),
  commit: z.string().optional(),
  base: z.string().optional(),
  artifactKind: z.string().optional(),
  artifactId: z.string().optional(),
  artifactRevision: z.string().optional(),
  round: z.number().int().positive(),
  createdAt: z.string(),
})

export const agentSchema = z.object({
  agentId: z.string(),
  name: z.string(),
  description: z.string(),
  domain: z.string(),
  tags: z.array(z.string()),
  preset: z.string(),
  assignable: z.boolean(),
  enabled: z.boolean(),
  runtimeStatus: z.enum(['unknown', 'available', 'busy']),
})

export const policySchema = z.object({
  policyId: z.string(),
  ticketId: z.string(),
  projectId: z.string(),
  permissionCeiling: z.enum(['read-only', 'workspace-write', 'danger-full-access']),
  allowedTools: z.array(z.string()),
  deniedTools: z.array(z.string()),
  allowedCommands: z.array(z.string()),
  deniedCommands: z.array(z.string()),
  writes: z.array(z.string()),
  network: z.boolean(),
  version: z.number().int().positive(),
  createdAt: z.string(),
})

export const mandateSchema = z.object({
  mandateId: z.string(),
  ticketId: z.string(),
  projectId: z.string(),
  /** 授权主体快照；旧记录缺省时按 legacy mandate 处理。 */
  agentId: z.string().optional(),
  assignmentId: z.string().optional(),
  sessionId: z.string().optional(),
  scope: z.enum(['once', 'session', 'ticket']),
  operation: z.string(),
  policyVersion: z.number().int().positive(),
  issuedAt: z.string(),
  /** 授权依据：审批单、人工直接授予，或策略规则；恢复执行前用它复核而不是假设仍然有效。 */
  basis: z.object({
    kind: z.enum(['approval', 'manual', 'policy']),
    reason: z.string().max(500).optional(),
    approvalId: z.string().optional(),
    at: z.string(),
  }).optional(),
  expiresAt: z.string().optional(),
  revokedAt: z.string().optional(),
})

export const approvalSchema = z.object({
  approvalId: z.string(),
  ticketId: z.string(),
  projectId: z.string().optional(),
  assignmentId: z.string().optional(),
  sessionId: z.string().optional(),
  agentId: z.string().optional(),
  resource: z.string().optional(),
  policyVersion: z.number().int().positive().optional(),
  tool: z.string(),
  operation: z.string(),
  reason: z.string(),
  status: approvalStatusSchema,
  scope: z.enum(['once', 'session', 'ticket']),
  createdAt: z.string(),
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  decisionRequestId: z.string().min(1).max(128).optional(),
  requestedScope: z.enum(['once', 'session', 'ticket']).optional(),
  decisionComplete: z.boolean().optional(),
})

export const deliverableSchema = z.object({
  deliverableId: z.string(),
  ticketId: z.string(),
  assignmentId: z.string(),
  name: z.string(),
  kind: z.string(),
  path: z.string().optional(),
  version: z.number().int().positive(),
  createdAt: z.string(),
  assetKind: z.enum(['requirement', 'proposal', 'run', 'document', 'feedback', 'defect', 'ticket']).optional(),
  assetId: z.string().optional(),
  assetModule: z.string().optional(),
  assetVersionId: z.string().max(160).optional(),
  assetTitle: z.string().optional(),
})

export const eventSchema = z.object({
  eventId: z.string(),
  ticketId: z.string(),
  at: z.string(),
  type: z.string(),
  message: z.string(),
})

export const effectSchema = z.object({
  effectId: z.string(),
  kind: z.string(),
  key: z.string(),
  payload: z.string(),
  status: z.enum(['pending', 'running', 'done', 'failed']),
  attempts: z.number().int().nonnegative(),
  dueAt: z.string(),
  lastError: z.string().optional(),
  /** 执行期间同 Key 又入队了新 payload：当前 handler 结束后必须再跑一轮。 */
  rerunRequested: z.boolean().optional(),
  /** 领取代次：每次领取写入新 token，执行结果只能提交给自己领取的那一代。 */
  claimToken: z.string().optional(),
  /** payload 版本：入队写入新 payload 就递增，领取时校验，避免旧快照覆盖新投递。 */
  payloadVersion: z.number().int().nonnegative().optional(),
  /** 执行租约；过期未续期说明上次执行已中断，可安全回收。 */
  leaseUntil: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const configSchema = z.object({ key: z.string(), value: z.string() })
export const sourceSchema = z.object({ sourceId: z.string(), ticketId: z.string(), kind: z.string(), createdAt: z.string() })
export const triggerSchema = z.object({ triggerId: z.string(), ticketId: z.string(), kind: z.string(), createdAt: z.string() })
export const threadSchema = z.object({ threadId: z.string(), projectId: z.string(), sessionId: z.string(), title: z.string(), createdAt: z.string() })
export const messageSchema = z.object({ messageId: z.string(), ticketId: z.string(), assignmentId: z.string().optional(), form: z.string(), summary: z.string(), createdAt: z.string() })
export const notificationSchema = z.object({ notificationId: z.string(), ticketId: z.string(), kind: z.string(), message: z.string(), createdAt: z.string(), deliveredAt: z.string().optional() })
export const idempotencySchema = z.object({ key: z.string(), value: z.string(), createdAt: z.string() })

export type TicketRecord = z.infer<typeof ticketSchema>
export type StopObservation = z.infer<typeof stopObservationSchema>
export type StopObservationState = z.infer<typeof stopObservationStateSchema>
export type StopRecord = z.infer<typeof stopRecordSchema>
export type StopState = z.infer<typeof stopStateSchema>
export type QuarantineSummary = z.infer<typeof quarantineSummarySchema>
export type IsolationRecord = z.infer<typeof isolationSchema>
export type AssignmentRecord = z.infer<typeof assignmentSchema>
export type SessionRecord = z.infer<typeof sessionSchema>
export type ReportRecord = z.infer<typeof reportSchema>
export type EvalRecord = z.infer<typeof evalSchema>
export type ReviewRecord = z.infer<typeof reviewSchema>
export type ReviewFinding = z.infer<typeof reviewFindingSchema>
export type ReviewResult = z.infer<typeof reviewResultSchema>
export type ReviewSeverity = z.infer<typeof reviewSeveritySchema>
export type ReviewCategory = z.infer<typeof reviewCategorySchema>
export type AgentRecord = z.infer<typeof agentSchema>
export type PolicyRecord = z.infer<typeof policySchema>
export type MandateRecord = z.infer<typeof mandateSchema>
export type ApprovalRecord = z.infer<typeof approvalSchema>
export type DeliverableRecord = z.infer<typeof deliverableSchema>
export type EventRecord = z.infer<typeof eventSchema>
export type SourceRecord = z.infer<typeof sourceSchema>
export type TriggerRecord = z.infer<typeof triggerSchema>
export type ThreadRecord = z.infer<typeof threadSchema>
export type EffectRecord = z.infer<typeof effectSchema>
export type MessageRecord = z.infer<typeof messageSchema>
export type NotificationRecord = z.infer<typeof notificationSchema>

export const superagentDomain = defineDomain({
  name: 'dev_workbench_superagent',
  version: 1,
  tables: {
    config: domainTable(configSchema),
    sources: domainTable(sourceSchema),
    triggers: domainTable(triggerSchema),
    threads: domainTable(threadSchema),
    tickets: domainTable(ticketSchema),
    assignments: domainTable(assignmentSchema),
    sessions: domainTable(sessionSchema),
    isolations: domainTable(isolationSchema),
    reports: domainTable(reportSchema),
    evals: domainTable(evalSchema),
    reviews: domainTable(reviewSchema),
    agents: domainTable(agentSchema),
    policies: domainTable(policySchema),
    mandates: domainTable(mandateSchema),
    approvals: domainTable(approvalSchema),
    deliverables: domainTable(deliverableSchema),
    messages: domainTable(messageSchema),
    effects: domainTable(effectSchema),
    events: domainTable(eventSchema),
    notifications: domainTable(notificationSchema),
    idempotency: domainTable(idempotencySchema),
  },
})
