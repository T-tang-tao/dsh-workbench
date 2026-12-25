import type { FormalRunRequirementExecution } from '../superagent/shared/api.js'
import type { SourceRevision } from './source-revision.js'
import type { FormalPassedCase } from './ports.js'
export type * from './files.js'
export type * from './environments.js'
export type * from './runtime.js'
export type * from '../scenarios/composition.js'
export type * from '../superagent/shared/api.js'
export type * from '../superagent/shared/requirement-trace.js'
export type * from '../work/model.js'
export type * from '../work/legacy-plan-adapter.js'
import type { EnvironmentOverride } from './environments.js'

export interface RunRequest {
  projectId: string
  env: string
  suite: string
  level: string
  selection: 'all' | 'selected' | 'rerun-failed'
  caseIds: string[]
  nodeids: string[]
  keyword?: string
  report: 'json' | 'html' | 'allure'
  output?: string
  rerunFailed?: string
  /** 从版本测试计划发起时的来源计划 ID；写入运行归档并由计划视图回指。 */
  planId?: string
  /** 环境门禁阻断后的人工放行；只对本次执行有效。 */
  environmentOverride?: EnvironmentOverride
}
export interface CollectRequest { projectId: string; env: string; suite: string; level: string; keyword?: string; refresh?: boolean }
export interface ProjectRow { id: string; name: string; path: string; projectRoot: string }
export interface WorkspaceView { configured: boolean; workspaceRoot: string; pythonExecutable: string; runtimeRoot: string; projects: ProjectRow[]; message: string; revision?: string; deletedPath?: string; deleted?: boolean; projectsRoot?: string; defaultProjectId?: string
  /** 登记项无法读取时逐条披露：被跳过的项目不会出现在 projects 里，但异常原因必须可见。 */
  warnings?: string[]
}
/** Python 解释器探测：保存连接设置前先确认命令可执行，避免把不存在的解释器写进宿主配置。 */
export interface ExecutableProbe { command: string; ok: boolean; resolved: string; error: string }
export interface ProjectCreateRequest { workspaceRoot: string; expectedRevision: string; id: string; name: string; path?: string; projectsRoot?: string }
export interface ProjectPreviewRequest { workspaceRoot: string; path: string }
export interface ProjectPreview { project: ProjectRow; revision: string; source: SourceConfig; warnings: string[] }
export interface ProjectRegisterRequest { workspaceRoot: string; expectedRevision: string; path: string; projectRevision: string }
export interface ProjectRemoveRequest { workspaceRoot: string; expectedRevision: string; projectId: string; deleteFiles?: boolean }
export interface ProjectMigrateRequest { workspaceRoot: string; expectedRevision: string; projectsRoot: string; dryRun: boolean }
export interface WorkspaceConfigWrite { workspaceRoot: string; expectedRevision: string; projectsRoot?: string; defaultProjectId?: string }
export interface ProjectMigrateRow { projectId: string; from: string; to: string; status: 'move' | 'in-place' | 'conflict'; reason: string }
export interface ProjectMigrateResult { dryRun: boolean; projectsRoot: string; ok: boolean; plan: ProjectMigrateRow[]; moved: { projectId: string; from: string; to: string }[]; skipped: string[]; conflicts: { projectId: string; reason: string }[]; errors: string[]; revision?: string }
export interface EnvironmentRow { id: string; address: string; isDefault?: boolean; error?: string; revision?: string }
export interface DesignCase { caseId: string; title: string; module: string; suite: string; priority: string; automation: string; source: string; implemented: boolean }
export interface ProjectView {
  project: ProjectRow; environments: EnvironmentRow[]; cases: DesignCase[]; defaultEnv: string; defaultSuite: string; defaultLevel: string; defaultReport: string
  /** 从项目清单解析的源代码目录；非 Git 或不存在不视为可绑定的版本。 */
  sourceCheckoutPath?: string
  /** 项目清单 TEST_PROJECT.yaml 的 SHA256；项目上下文用它标识项目元数据版本。 */
  revision?: string
  /** 项目约定的三份文件检查结果；缺省表示后端还没投影该字段，页面不提示。 */
  conventions?: ProjectConventions
  /** 只读 Git 协作状态；旧后端或未配置 collaboration.mode=git 时缺省。 */
  collaboration?: CollaborationView
}
/** 只读 Git 协作状态：不 fetch、不切分支、不提交。 */
export type CollaborationRepoKind = 'assets' | 'code'
export interface CollaborationRepoView {
  repoRoot: string; kinds: CollaborationRepoKind[]; branch: string; baseline: string; head: string
  dirty: boolean; changedCount: number; changed: string[]
  ahead: number | null; behind: number | null; merged: boolean; remote: string; error: string
}
export interface CollaborationView {
  available: boolean; mode: 'git' | 'local'; baselineBranch?: string; integrationBranch?: string
  reason: string; repos: CollaborationRepoView[]; errors: string[]
}
/** 项目约定齐备性：三份文件分别是项目根 README.md、AGENTS.md 与资产侧产品文档模板。 */
export interface ProjectConventions { ok: boolean; present: string[]; missing: string[]; checked: string[] }
export interface CheckView { status: string; errors: string[]; warnings: string[]; notes: string[]; json: string }
export interface CollectedItem { nodeid: string; caseId: string; title: string; module: string; file: string; suite: string; priority: string; skipped: boolean; skipReason: string; digest: string }
export interface CollectionView { items: CollectedItem[]; errors: string[]; collectedAt?: string; cacheHit?: boolean }
export interface CommandView { executable: string; argv: string[]; cwd: string; display: string }
export interface TaskView {
  requirementExecution?: FormalRunRequirementExecution
  taskId: string; runId: string; projectId: string; env: string; suite: string
  status: string; createdAt: string; startedAt?: string; finishedAt: string; outputDir: string
  /** Work Run that owns this Task, when launched through the Work execution adapter. */
  workRunId?: string
  /** Host-enforced deadline outcome; remains durable through cleanup/recovery. */
  timedOut?: boolean
  timeoutMs?: number
  workspaceRoot: string; archiveComplete: boolean; effectivePass: boolean
  /** Formal run's clean local source checkout before and after execution; not a deployed endpoint attestation. */
  sourceRevision?: SourceRevision
  /** Runtime archive's environment manifest fingerprint (when available). */
  environmentRevision?: string
  message: string; exitCode: number | null; command: CommandView
  /** 发起该任务的 DSH 会话；页面手动发起的运行没有归属，缺省即无入口。 */
  sessionId?: string
  /** 本次运行的人工放行快照；缺省表示环境门禁正常通过或未走门禁。 */
  environmentOverride?: EnvironmentOverride
}
export interface RunView { runId: string; projectId: string; env: string; suite: string; outputDir: string; state: string; archiveComplete: boolean; effectivePass: boolean; errors: string[]; planId?: string; envRevision?: string; environmentOverride?: EnvironmentOverride; passedCases?: FormalPassedCase[] }
export interface LogView { text: string; nextCursor: number; done: boolean }
export interface ArtifactView { name: string; content: string; contentType: string; run?: RunView }

/** Read-only projections of external project assets; execution evidence stays separate. */
export interface AcceptanceCriterion { id: string; text: string; caseIds: string[]; functionalCaseIds?: string[] }
export interface RequirementRow {
  id: string; title: string; description: string; module: string; risk: string; status: string
  source: string; caseIds: string[]; acceptanceCriteria: AcceptanceCriterion[]
  /** 由 requirements.yaml 的 changes 按需求聚合出的最后变更日期；无记录时为空串。 */
  updatedAt?: string
  /** 台账行级乐观锁版本号（写工具的 expectedRevision 就用它）；老台账未回写时为 0。 */
  revision?: number
}
/** 需求变更流水的一条事实记录；评审结论仍以模块 README 的评审表为准。 */
export interface RequirementChange {
  date: string; requirementId: string; actor: string
  action: string; from: string; to: string; summary: string; source: string
}
export interface FunctionalCase {
  caseId: string; title: string; module: string; suite: string; priority: string
  preconditions: string; steps: string; expected: string; stage: string; status: string
  source: string; implemented: boolean; reviewed?: boolean; requirementIds?: string[]; acceptanceCriteriaIds?: string[]; requirementVersionId?: string; requirementContentHash?: string; automationCaseIds?: string[]
}
export interface DefectRow {
  id: string; title: string; module: string; severity: string; status: string; expected: string; actual: string
  caseIds: string[]; regressionCaseIds: string[]; evidence: string[]; source: string
  /** 台账行级乐观锁版本号，写工具用它做 expectedRevision。 */
  revision?: number
  /** 缺陷转需求后回填的需求 ID；未关联时为空数组。 */
  requirementIds?: string[]
  /** 缺陷登记时关联的运行编号；未关联时为空字符串。 */
  runId?: string
}
/** 新建缺陷：页面要求标题、严重程度、期望与实际；模块、证据与关联 ID 可选。 */
export interface DefectWrite {
  projectId: string; title: string; severity: string; expected: string; actual: string
  moduleId?: string; evidence?: string[]; caseIds?: string[]; requirementIds?: string[]; runId?: string
}
/** 缺陷状态只能沿 new→open→fixed→verified→closed 前进一步；关闭时可回填回归用例。 */
export interface DefectUpdate {
  projectId: string; defectId: string; status: string; regressionCaseIds?: string[]
  /** 台账行级乐观锁版本号；传了就必须等于当前 revision，否则 CONFLICT。不传会直接覆盖并返回告警。 */
  expectedRevision?: number
}
/** Issue：使用中遇到的问题与痛点，转成需求前不进入覆盖率分母。 */
export interface FeedbackRow {
  id: string; title: string; description: string; module: string; severity: string; status: string
  source: string; linkedRequirementId: string; created: string; externalKey?: string
  /** 台账行级乐观锁版本号，写工具用它做 expectedRevision。 */
  revision?: number
}
export interface FeedbackWrite {
  projectId: string; title: string; description: string; module?: string; severity?: string; source?: string
}
export interface FeedbackUpdate {
  projectId: string; feedbackId: string; status: string; linkedRequirementId?: string
  /** 台账行级乐观锁版本号；传了就必须等于当前 revision，否则 CONFLICT。不传会直接覆盖并返回告警。 */
  expectedRevision?: number
}
/** GitHub Issues 同步模式：off 关闭、manual 只由页面按钮触发、auto 由宿主按间隔拉取。 */
export type IssuesMode = 'off' | 'manual' | 'auto'
/** 项目级 Issues 设置；仓库为空时由项目 TEST_PROJECT.yaml 的 source.remote.url 推导。 */
export interface IssuesSettings {
  mode: IssuesMode; intervalMinutes: number; labels: string[]; repository: string
}
/** 仓库取值来源：configured 用户填写、derived 项目仓库推导、missing 推导不到需用户填写。 */
export type IssuesRepositorySource = 'configured' | 'derived' | 'missing'
/** 只改传入字段；未传字段保持原值。 */
export interface IssuesSettingsPatch {
  mode?: IssuesMode; intervalMinutes?: number; labels?: string[]; repository?: string
}
export interface IssuesSettingsWrite extends IssuesSettingsPatch { projectId: string }
/** 同步结果：lastError 原样回传页面；imported/skipped 只统计最近一次真实结果。 */
export interface IssuesSyncView {
  settings: IssuesSettings
  repositorySource: IssuesRepositorySource
  lastSyncAt?: string
  lastError?: string
  imported: number
  skipped: number
}
export type FeedbackWorkflowStage = 'requirement' | 'proposal' | 'development' | 'functionalCases' | 'verification'
export interface FeedbackWorkflowStageView { draft: string; draftRevision: number; approvedRevision: number | null; summary: string }
export interface FeedbackWorkflowBinding { workspaceRoot: string; projectId: string; feedbackId?: string; requirementId?: string; sessionId: string; workflowId?: string; expectedRevision?: number }
export interface FeedbackWorkflowLookup { workspaceRoot: string; sessionId?: string; projectId?: string; workflowId?: string; feedbackId?: string; requirementId?: string }
export interface FeedbackWorkflowUpdate { workspaceRoot: string; projectId: string; feedbackId?: string; workflowId?: string; expectedRevision: number; stage: FeedbackWorkflowStage; draft: string; summary: string }
export interface FeedbackWorkflowApproval extends FeedbackWorkflowBinding { expectedRevision: number; stage: 'requirement' | 'proposal'; draftRevision: number }
export interface FeedbackWorkflowOptions extends FeedbackWorkflowBinding { expectedRevision: number; functionalCases: boolean }
export interface FeedbackWorkflowView extends FeedbackWorkflowBinding {
  feedbackId: string; workflowId: string; sessionIds: string[]; requirementId: string
  revision: number; functionalCases: boolean
  stages: { requirement: FeedbackWorkflowStageView; proposal: FeedbackWorkflowStageView; development: FeedbackWorkflowStageView; functionalCases: FeedbackWorkflowStageView; verification: FeedbackWorkflowStageView }
  assets: { available: boolean; error: string; feedback: FeedbackRow | null; requirement: RequirementRow | null; proposals: ProposalRow[] }
}
/** 方案审阅：agent 针对需求或反馈给出的实施方案（新增模块 / 迭代），不进入覆盖率分母。 */
export interface ProposalRow {
  id: string; title: string; description: string; module: string; kind: string; status: string
  plan: string; impact: string; source: string; linkedRequirementIds: string[]; linkedFeedbackIds: string[]
  created: string; updatedAt: string
  /** 台账行级乐观锁版本号，写工具用它做 expectedRevision。 */
  revision?: number
  /** 旧台账没有修订记录：缺省按空数组读取。 */
  revisions?: ProposalRevision[]
}
export interface ProposalWrite {
  projectId: string; title: string; description: string; module?: string; kind?: string
  plan?: string; impact?: string; source?: string
  linkedRequirementIds?: string[]; linkedFeedbackIds?: string[]
}
export interface ProposalUpdate {
  projectId: string; proposalId: string; status: string; linkedRequirementIds?: string[]
  /** 台账行级乐观锁版本号；传了就必须等于当前 revision，否则 CONFLICT。不传会直接覆盖并返回告警。 */
  expectedRevision?: number
}
/** 方案正文修订：只在 draft/accepted 状态可用；module/kind/source 与机器字段不可改。 */
export interface ProposalRevision { at: string; fields: string[]; summary: string }
export interface ProposalReviseRequest {
  projectId: string; proposalId: string
  title?: string; description?: string; plan?: string; impact?: string; summary?: string
  /** 台账行级乐观锁版本号；传了就必须等于当前 revision，否则 CONFLICT。不传会直接覆盖并返回告警。 */
  expectedRevision?: number
}
export interface ModuleRow {
  id: string; name: string; /** 覆盖分母口径：active/纳入覆盖矩阵的需求数。 */ requirements: number
  /** 模块下全部需求（active + draft + 其它），用于模块矩阵与需求树对齐。 */
  requirementsTotal?: number
  /** 模块下未进入基线（非 active）的需求数；页面必须显式说明草稿不计入覆盖。 */
  draftRequirements?: number
  coveredRequirements: number
  functionalCases: number; automationCases: number; implementedCases: number
  /** 是否在 requirements.yaml 的 modules 里声明；只有声明的模块进模块树与模块筛选。 */
  declared: boolean
}
/** 产品文档机检状态：missing 待补；invalid 不合规；draft 草稿；stale 待同步；ok 机检通过。 */
export type ProductDocsState = 'missing' | 'invalid' | 'draft' | 'stale' | 'ok'
/** 单条机检问题：level=error 计入不合规（invalid），level=warning 计入待同步（stale）。 */
export interface ProductDocsIssue { level: 'error' | 'warning'; code: string; message: string }
/** 单模块产品文档投影：Python 侧按 PD1~PD10 判定，页面只展示，不复算规则。 */
export interface ProductDocsModule {
  moduleId: string; name: string; readmePath: string; docPath: string; exists: boolean
  state: ProductDocsState; status: string; docId: string; version: string; updated: string
  activeRequirements: number; coveredRequirements: number
  missingSections: string[]; uncoveredRequirements: string[]; unknownRequirements: string[]
  issues: ProductDocsIssue[]
}
/** 产品文档状态区数据；available=false 表示本次快照没能算出来，页面按「待确认」展示。 */
export interface ProductDocsView {
  available: boolean; errors: string[]; warnings: string[]
  modules: ProductDocsModule[]
  summary: { modules: number; ok: number; draft: number; stale: number; missing: number; invalid: number }
}
/** 基线分支上的产品文档状态：missing 表示基线没有该文档，unavailable 表示读取失败。 */
export type ProductDocsBaselineState = 'missing' | 'active' | 'draft' | 'reviewing' | 'deprecated' | 'invalid' | 'unavailable'
export interface ProductDocsBaselineModule {
  moduleId: string; name: string; docPath: string; exists: boolean
  state: ProductDocsBaselineState; status: string; version: string; updated: string
  requirements: string[]; error: string
}
/** 只读基线覆盖投影；不复制文档正文，也不写第二套台账。 */
export interface ProductDocsBaselineView {
  projectId: string; generatedAt: string; available: boolean
  baseline: string; baselineRef: string
  modules: ProductDocsBaselineModule[]; errors: string[]; warnings: string[]
}
export interface AssetSummary {
  requirements: number; coveredRequirements: number; acceptanceCriteria: number; coveredAcceptanceCriteria: number
  highRiskUncovered: number; functionalCases: number; automationCases: number; implementedCases: number; openDefects: number
  pendingReviews?: number; apiDefinitions?: number; apiCases?: number; businessScenarios?: number; testPlans?: number; defects?: number
  openFeedback?: number; openProposals?: number
}
/** 质量门禁结果：由 Python 侧 catalog.apply_gates 计算，页面只展示，不复算阈值。 */
export interface QualityGateView { failures: string[] }
export interface AssetView {
  projectId: string; generatedAt: string; requirements: RequirementRow[]; functionalCases: FunctionalCase[]
  defects: DefectRow[]; feedback: FeedbackRow[]; proposals: ProposalRow[]; modules: ModuleRow[]; summary: AssetSummary; errors: string[]; warnings: string[]
  changes?: RequirementChange[]
  qualityGates?: QualityGateView
  /** 旧快照没有该字段：页面按「产品文档状态待确认」处理，不得当成合规。 */
  productDocs?: ProductDocsView
  /** Host 输入指纹；同一 revision 表示资产投影未变，页面无需重渲染。 */
  revision?: string
}
export type ReleaseStatus = 'draft' | 'active' | 'released' | 'archived'
export type ReleaseMergeStatus = 'merged' | 'pushed' | 'branch_created' | 'not_started' | 'unknown'
export interface ReleaseBlocker { code: string; level: 'error' | 'warning' | 'info'; message: string }
export interface ReleaseRequirementView {
  requirementId: string; title: string; module: string; requirementStatus: string
  featureBranch: string; targetBranch: string; testAssetBranch: string
  mergeStatus: ReleaseMergeStatus; mergeCommit: string; inBaseline: boolean | null
  localRef: boolean; remoteRef: boolean; note: string; blockers: ReleaseBlocker[]
}
export interface ReleaseEvidenceInput {
  commit: string
  artifactRef: string
  artifactSha256: string
  verificationRef: string
}
export interface ReleaseEvidenceView extends ReleaseEvidenceInput {
  baselineBranch: string
  baselineCommit: string
  recordedAt: string
  repository?: string
}
export interface ReleasePlanView {
  releaseId: string; name: string; status: ReleaseStatus; targetBranch: string; baselineBranch: string
  owner: string; plannedAt: string; notes: string
  repository?: string; repositoryStatus?: "unregistered" | "unavailable" | "mismatch" | "confirmed"; repositoryObserved?: string
  evidence?: ReleaseEvidenceView
  requirements: ReleaseRequirementView[]; blockers: ReleaseBlocker[]
  mergedCount: number; inBaselineCount: number; unknownCount: number; checkedAt: string
}
export interface ReleasesGitView {
  available: boolean; reason: string; lastFetchedAt: string; refsFetched: boolean
  repos: { kind: string[]; root: string }[]; errors: string[]
}
export interface ReleasesSummary {
  releases: number; requirements: number; merged: number; inBaseline: number; unknown: number; blockers: number
}
/** 版本计划只读投影；Git 状态是派生值，不写回 releases.yaml。 */
export interface ReleasesView {
  projectId: string; generatedAt: string; revision: number; ledgerPath: string; ledgerFound: boolean
  git: ReleasesGitView; releases: ReleasePlanView[]; summary: ReleasesSummary; repositoryObserved?: string
  errors: string[]; warnings: string[]
}
export interface ReleaseRequirementWrite {
  requirementId: string
  featureBranch?: string
  targetBranch?: string
  testAssetBranch?: string
  note?: string
}
export interface ReleasePlanWrite {
  projectId: string
  expectedRevision: number
  idempotencyKey: string
  releaseId: string
  name: string
  repository?: string
  targetBranch?: string
  baselineBranch?: string
  testAssetBranch?: string
  owner?: string
  plannedAt?: string
  notes?: string
  requirements: ReleaseRequirementWrite[]
}
export interface ReleaseStatusWrite {
  projectId: string
  expectedRevision: number
  idempotencyKey: string
  releaseId: string
  status: ReleaseStatus
  confirmed?: boolean
  reason?: string
  evidence?: ReleaseEvidenceInput
}
export interface HistoryRequest { projectId: string; offset: number; limit: number }
export interface HistoryPage { items: RunView[]; offset: number; limit: number; total: number }
export interface RefreshView { invalidated: boolean }

export interface ApiDefinition {
  id: string; name: string; module: string; method: string; path: string
  requestSchemaJson: string; responseSchemaJson: string; source: string; deprecated: boolean
}
export interface ApiCase {
  caseId: string; title: string; module: string; apiId: string; priority: string
  requirementIds: string[]; functionalCaseIds: string[]; inputJson: string; assertionsJson: string
  reviewed: boolean; enabled: boolean
}
export interface ScenarioStep { id: string; apiId: string; inputJson: string; extractsJson: string; assertionsJson: string }
export interface BusinessScenario {
  caseId: string; title: string; module: string; priority: string
  requirementIds: string[]; functionalCaseIds: string[]; steps: ScenarioStep[]; cleanupSteps: ScenarioStep[]
  variablesJson: string; reviewed: boolean; enabled: boolean
}
export interface AutomationView {
  projectId: string; apis: ApiDefinition[]; apiCases: ApiCase[]; scenarios: BusinessScenario[]
  revision: string; errors: string[]; warnings: string[]
}
export interface AutomationWrite { projectId: string; kind: 'api' | 'api-case' | 'scenario'; json: string; expectedRevision?: string }
export interface OpenApiRequest { projectId: string; content: string; confirm: boolean; expectedRevision?: string }
export interface OpenApiPreview {
  projectId: string; apis: ApiDefinition[]; added: string[]; changed: string[]; removed: string[]
  conflicts: string[]; revision: string; applied: boolean; errors: string[]
}
export interface SourceConfig { url: string; branch: string; credentialId: string; scheduleEnabled: boolean; scheduleTime: string }
export interface ImpactMapping { pattern: string; moduleIds: string[]; requirementIds: string[]; caseIds: string[]; apiIds: string[] }
export interface ImpactMatch {
  path: string; moduleIds: string[]; requirementIds: string[]; caseIds: string[]; apiIds: string[]
  source: 'mapping' | 'agent'; rationale: string
}
export interface ImpactAnalysis {
  id: string; base: string; head: string; branch: string; createdAt: string; delayed: boolean
  commits: { sha: string; subject: string }[]; files: { path: string; status: string }[]
  matches: ImpactMatch[]; suggestions: ImpactMatch[]; unmapped: string[]; summary: string
  diffPreview?: string; diffTruncated?: boolean
  status: 'complete' | 'pending-agent' | 'failed'
}
/** 计划最近一次运行的归档投影：state 是 manifest 生命周期状态，结论由页面按 archiveComplete/effectivePass 派生。 */
export interface PlanRun { runId: string; state: string; archiveComplete: boolean; effectivePass: boolean }
export interface VersionTestPlan {
  id: string; name: string; analysisId: string; version: string; status: 'draft' | 'reviewed' | 'archived'
  caseIds: string[]; manualCaseIds: string[]; apiIds: string[]; moduleIds: string[]; requirementIds: string[]
  notes: string; createdAt: string; reviewedAt: string; runIds: string[]
  /** 从运行归档即时投影，不是 impact.json 台账字段；无运行时为 null。 */
  latestRun?: PlanRun | null
}
export interface ImpactView {
  projectId: string; source: SourceConfig; mappings: ImpactMapping[]; analyses: ImpactAnalysis[]; plans: VersionTestPlan[]
  cursor: string; lastAttemptAt: string; lastSuccessAt: string; lastError: string
  revision: string; errors: string[]; warnings: string[]
}
export interface ProjectWrite { projectId: string; json: string; expectedRevision?: string }
export interface AnalysisRequest { projectId: string; base?: string; branch?: string; delayed?: boolean }
export interface SuggestionWrite { projectId: string; analysisId: string; json: string }
export interface CredentialWrite { projectId: string; remoteUrl: string; username: string; token: string }
export interface CredentialView { configured: boolean; credentialId: string; message: string }
export interface ReviewFingerprints { requirement: string; productDocument: string }
export interface ReviewRequest { projectId: string; requirementId: string }
export interface ReviewSnapshot { requirementJson: string; readmePath: string; readme: string; productDocumentPath: string; productDocument: string; fingerprints: ReviewFingerprints }
export interface ReviewConfirmation { id: string; requirementId: string; requirementFingerprint: string; productDocumentFingerprint: string; productDocumentPath: string; confirmedAt: string; confirmedBy: string }
export interface ReviewStatus { confirmed: boolean; history: ReviewConfirmation[] }
export interface ConfirmProductDocumentRequest extends ReviewRequest { confirmedBy: string; productDocumentPath: string; fingerprints: ReviewFingerprints }
export type ProductDocReviewConclusion = 'pass' | 'conditional' | 'return'
export interface ProductDocReviewRequest {
  projectId: string; moduleId: string; docPath: string; reviewer: string
  conclusion: ProductDocReviewConclusion; note?: string
  expectedBytes?: number; expectedMtime?: number
}
export interface ProductDocReviewResult {
  ok: boolean; errorCode?: string; errorMessage?: string
  docPath?: string; status?: string; reviewedBy?: string; reviewedAt?: string; reviewConclusion?: string
}
export interface ProductDocCommitRequest { projectId: string; moduleId: string; docPath: string; message: string }
export interface ProductDocCommitResult {
  ok: boolean; errorCode?: string; errorMessage?: string
  commit?: string; short?: string; branch?: string; files?: string[]; message?: string
}
export interface PushBranchRequest { projectId: string }
export interface PushBranchResult { ok: boolean; errorCode?: string; errorMessage?: string; branch?: string; remote?: string; output?: string }
export interface CreatePrRequest { projectId: string; title: string; body: string }
export interface CreatePrResult { ok: boolean; errorCode?: string; errorMessage?: string; branch?: string; base?: string; url?: string; number?: number | null }
export interface PrCheckView { name: string; state: 'pass' | 'fail' | 'pending' }
export interface PrStatusRequest { projectId: string }
export interface PrStatusResult {
  ok: boolean; errorCode?: string; errorMessage?: string; branch?: string; number?: number; url?: string
  state?: 'OPEN' | 'CLOSED' | 'MERGED'; mergeable?: string; reviewDecision?: string
  checks?: PrCheckView[]; blockers?: string[]
}
export interface PrMergeRequest { projectId: string }
export interface PrMergeResult { ok: boolean; errorCode?: string; errorMessage?: string; number?: number; url?: string; output?: string; blockers?: string[] }
export interface SyncBaselineRequest { projectId: string }
export interface SyncBaselineResult { ok: boolean; errorCode?: string; errorMessage?: string; baseline?: string; branch?: string; head?: string; already?: boolean }

export interface FunctionalReviewRequest { projectId: string; caseIds: string[]; reviewed: boolean }
export interface OverviewProject { project: ProjectRow; summary: AssetSummary; errors: string[]; warnings: string[] }
export interface OverviewView { projectIds: string[]; ignoredProjectIds: string[]; projects: OverviewProject[]; summary: AssetSummary; generatedAt: string; errors: string[] }
export interface EngineCapability { id: string; name: string; available: boolean; suites: string[] }
export interface DocumentEntry { path: string; title: string; module: string; bytes: number; mtime: number }
export interface DocumentList {
  projectId: string; roots: string[]; documents: DocumentEntry[]; errors: string[]; warnings: string[]
}
export interface DocumentContent {
  path: string; title: string; content: string; truncated: boolean; bytes: number; mtime: number
}
export interface DocumentRequest { projectId: string; path: string }
export interface DocumentHistoryRequest { projectId: string; path: string; limit?: number }
export interface DocumentHistoryCommit { hash: string; short: string; author: string; date: string; subject: string }
export interface DocumentHistoryResult { available: boolean; path: string; commits: DocumentHistoryCommit[]; errors: string[] }
export interface DocumentBaselineRequest { projectId: string; path: string }
export interface DocumentBaselineResult {
  available: boolean; path: string; baseline: string; exists: boolean; version: string; status: string
  changed: boolean; patch: string; truncated?: boolean; errors: string[]
}
export interface DocumentVersionRequest { projectId: string; path: string; commit: string }
export interface DocumentVersionResult { available: boolean; path: string; commit: string; content: string; truncated: boolean; errors: string[] }

/** Read-only project context request. Document bodies are returned only for explicitly selected catalog paths. */
export interface ProjectContextRequest {
  projectId: string
  includeProject?: boolean
  includeAssets?: boolean
  documentPaths?: string[]
}
/** Access is scoped to the project registration in the currently configured workspace; this is not a multi-tenant ACL. */
export interface ProjectContextProject {
  project: ProjectRow
  cases: DesignCase[]
  revision?: string
  conventions?: ProjectConventions
}
export interface ProjectContextView {
  projectId: string
  access: { decision: 'allowed'; scope: 'workspace_registered_project' }
  assembledAt: string
  /** Safe project projection; environment endpoints and execution defaults are intentionally omitted. */
  project?: ProjectContextProject
  assets?: AssetView
  documentIndex: DocumentList
  documents: DocumentContent[]
}

/** 驾驶舱项目行：summary 为 null 表示该项目资产读取失败，指标未知而非零。 */
export interface CockpitProjectRow {
  id: string; name: string; path: string; summary: AssetSummary | null; pending: number | null
  risks: string[]; errors: string[]; warnings: string[]
}
/** 驾驶舱待办来源模块；与 runtime/dev_workbench/cockpit.py 的 SOURCE_LABELS 对齐。 */
export type CockpitTodoSource = 'feedback' | 'defect' | 'proposal' | 'cases'
export interface CockpitTodo {
  id: string; title: string; source: CockpitTodoSource; sourceLabel: string
  projectId: string; projectName: string; module: string; status: string; priority: string
  at: string; atLabel: string; section: string; counter?: number
}
/** 跨项目合计：null 表示存在未知口径（项目读取失败或字段缺失），不等于 0。 */
export interface CockpitSummary {
  projects: number; activeProjects: number | null; pending: number | null
  requirements: number | null; coveredRequirements: number | null; acceptanceCriteria: number | null
  coveredAcceptanceCriteria: number | null; highRiskUncovered: number | null; functionalCases: number | null
  automationCases: number | null; implementedCases: number | null; pendingReviews: number | null
  apiDefinitions: number | null; apiCases: number | null; businessScenarios: number | null
  testPlans: number | null; defects: number | null; openDefects: number | null
  openFeedback: number | null; openProposals: number | null
}
export interface CockpitView {
  generatedAt: string; projectIds: string[]; ignoredProjectIds: string[]
  projects: CockpitProjectRow[]; todos: CockpitTodo[]; summary: CockpitSummary
  errors: string[]; warnings: string[]
}


/* ---------- Agent 引导式建项与接入（2026-10-30） ---------- */

/** 建项模式：统一仓库、接入已有、远端代码 + 独立文档。 */
export type ProjectInitMode = 'unified' | 'existing' | 'remote-code-separate-docs'
/** 代码获取方式：空目录、克隆远端、引用本地已有代码、只登记远端 URL。 */
export type CodeAcquisition = 'empty' | 'clone' | 'local-existing' | 'remote-only'
/** 远端布局：远端根就是项目根（可已含 code/ 与 workspace/），还是纯代码仓库。 */
export type ProjectInitRemoteLayout = 'project-root' | 'code-only'
/** 文档来源：新建/补齐骨架、复用本地已有、克隆独立文档仓库、已有清单只读登记。 */
export type ProjectInitDocsSource = 'create' | 'local-existing' | 'clone' | 'preserve'
/** Git 策略：初始化仓库、跳过、保持现状。 */
export type ProjectInitGitPolicy = 'init' | 'skip' | 'preserve'

/** 页面上的来源选项；unsure 交由 Agent 判断。 */
export type ProjectInitSource = 'unified' | 'existing' | 'repository' | 'remote-code-separate-docs' | 'unsure'

export interface ProjectInitGitState {
  isRepository: boolean
  dirty: boolean | null
  branch: string
  /** 目录绝对路径；旧数据缺省。 */
  path?: string
  /** origin 地址；旧数据缺省。 */
  remote?: string
}

/** GitHub 仓库列表行；只来自本机 gh CLI。 */
export interface GithubRepository {
  nameWithOwner: string
  description: string
  isPrivate: boolean
  updatedAt: string
  url?: string
  defaultBranch?: string
}

export interface GithubRepositoryList {
  repositories: GithubRepository[]
  /** 空串表示成功；否则是可读原因（未安装/未登录/超时/解析失败）。 */
  error: string
}

/** 本机 Git / GitHub CLI 的环境快照；单项失败只写该字段的 error，不影响其它项。 */
export interface GitEnvToolInfo {
  installed: boolean
  version: string
  path: string
  error: string
}

export interface GitEnvSystemProxy {
  supported: boolean
  enabled: boolean
  server: string
  bypass: string
  /** 非 Windows 或注册表读取失败时的可读原因；空串表示读取成功。 */
  error: string
}

/** git 代理来源：配置项或环境变量；`selected` 表示按 git 优先级实际生效的那一条。 */
export interface GitEnvProxySource {
  key: string
  value: string
  origin: string
  selected: boolean
}

export interface GitEnvProxy {
  /** git 实际生效的代理；空串表示无任何代理来源。 */
  effective: string
  source: string
  sources: GitEnvProxySource[]
  noProxy: string
  error: string
}

export interface GitEnvAccount {
  host: string
  account: string
  protocol: string
  scopes: string[]
  /** 只保留掩码，完整 token 不进入页面、日志与操作记录。 */
  tokenMasked: string
  active: boolean
}

export interface GitEnvLogin {
  installed: boolean
  loggedIn: boolean
  accounts: GitEnvAccount[]
  error: string
}

export interface GitEnvSnapshot {
  checkedAt: string
  durationMs: number
  platform: string
  git: GitEnvToolInfo
  gh: GitEnvToolInfo
  systemProxy: GitEnvSystemProxy
  gitProxy: GitEnvProxy
  login: GitEnvLogin
  /** 系统代理开启且 git 无任何代理来源。 */
  mismatch: boolean
  /** 可直接复制的 github.com 作用域代理命令；无可写值时为空串。 */
  proxyCommand: string
}

export interface GitEnvLoginState {
  status: 'idle' | 'waiting' | 'logged-in' | 'failed'
  message: string
  startedAt: string
}

export interface GitEnvRepository {
  nameWithOwner: string
  owner: string
  isPrivate: boolean
  defaultBranch: string
  updatedAt: string
}

export interface GitEnvRepositoryList {
  loggedIn: boolean
  repositories: GitEnvRepository[]
  error: string
}

export interface GitEnvProxyRequest {
  action: 'set' | 'clear'
  key: string
  scope: 'global' | 'system'
  value: string
}

export interface GitEnvProxyResult {
  ok: boolean
  key: string
  scope: string
  before: string
  after: string
  verified: boolean
  errorCode: string
  message: string
  /** 命令输出摘要，已脱敏并限长。 */
  output: string
}

/** C 端选中仓库后写入草稿的规范化来源。 */
export interface ProjectInitRepository {
  provider: 'github'
  nameWithOwner: string
  url: string
  defaultBranch: string
  isPrivate: boolean
}

export type ProjectGitTopology = 'single' | 'dual' | 'preserve' | 'skip'

/** 初始化后项目配置页只读的 Git 拓扑。 */
export interface ProjectGitTopologyView {
  topology: ProjectGitTopology
  root: ProjectInitGitState
  code: ProjectInitGitState
  workspace: ProjectInitGitState
}

/** 克隆后只读分析；布局决定 execute 时内容落到哪里。 */
export interface ProjectInitAnalysis {
  layout: 'project-root' | 'code-only' | 'workspace-only' | 'pure-code' | 'initialized'
  entries: string[]
  fileCount: number
  totalBytes: number
  hasCode: boolean
  hasWorkspace: boolean
  hasManifest: boolean
  hasGit: boolean
  hasSubmodules: boolean
  hasLfs: boolean
  empty: boolean
}

/** 重做前的只读对账投影。 */
export interface ProjectInitRecovery {
  initId: string
  attempt: number
  terminalState: string
  leftovers: string[]
  recommended: 'adopt' | 'cleanup' | 'preserve' | 'none'
  reason: string
}

/** 初始化任务账一行；每个 attempt 一条。 */
export interface ProjectInitRecord {
  recordId: string
  initId: string
  attempt: number
  projectId: string
  projectName: string
  projectRoot: string
  workspaceRoot: string
  state: 'starting' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  stage: string
  startedAt: string
  finishedAt: string
  error: string
  sessionId: string
}

export interface ProjectInitDetection {
  sourcePath: string
  sourceExists: boolean
  sourceIsDirectory: boolean
  manifestPath: string
  existingProjectId: string
  existingProjectRoot: string
  existingAssetsDir: string
  hasCode: boolean
  hasWorkspace: boolean
  projectGit: ProjectInitGitState
  assetsGit: ProjectInitGitState
  workspaceGit: ProjectInitGitState
  localCodeGit?: ProjectInitGitState
}

export interface ProjectInitActions {
  create: string[]
  clone: string
  /** 独立文档仓库的克隆地址；没有文档克隆时为空。 */
  docsClone?: string
  preserve: string[]
  never: string[]
}

/** Agent 与用户共同确认的初始化草稿；所有路径都限制在配置的工作空间内。 */
export interface ProjectInitDraft {
  mode: ProjectInitMode
  projectId: string
  name: string
  projectRoot: string
  assetsDir: string
  projectRootRelative: string
  assetsDirRelative: string
  acquisition: CodeAcquisition
  /** 从 GitHub 选中的仓库；粘贴地址或其它 Git 源时缺省。 */
  repository?: ProjectInitRepository
  /** 卡片选择的 Git 拓扑；旧计划缺省时按项目根是否已有 .git 推导。 */
  gitTopology?: ProjectGitTopology
  /** prepare 克隆到的临时目录；execute 用它移动而不是再次联网。 */
  acquiredPath?: string
  /** 克隆后分析的布局结论。 */
  acquiredLayout?: ProjectInitAnalysis['layout']
  /** 仅 clone 使用；旧计划缺省时页面按 code-only 处理。 */
  remoteLayout?: ProjectInitRemoteLayout
  /** 文档来源；旧计划缺省时由已有清单/目录推断。 */
  docsSource?: ProjectInitDocsSource
  docsRemoteUrl?: string
  docsBranch?: string
  workspaceGit: ProjectInitGitPolicy
  projectGit: ProjectInitGitPolicy
  remoteUrl: string
  branch: string
  localCodePath: string
  sourceRepo: string
  requirementDraft: ProjectInitRequirementDraft
  verification: string[]
  existingManifest: boolean
  manifestPath: string
  sourcePath: string
  publishStrategy: ProjectInitPublishStrategy
  expectedRevision: string
}

/** 兼容旧计划的字段；初始化不询问、不生成首条业务需求，可为空。 */
export interface ProjectInitRequirementDraft {
  title: string
  description: string
  moduleId: string
  acceptance: string
}

/** 初始化草稿的局部更新；需求草稿仅作旧计划兼容，页面不再编辑。 */
export type ProjectInitDraftPatch = Omit<Partial<ProjectInitDraft>, 'requirementDraft'> & {
  requirementDraft?: Partial<ProjectInitRequirementDraft>
}

/** 发布策略：只读登记、只补缺失文件、整目录原子发布。 */
export type ProjectInitPublishStrategy = 'register-only' | 'merge' | 'publish'

/** 冻结后的初始化计划；planDigest 覆盖除时间戳外的全部内容。 */
export interface ProjectInitPlan {
  schemaVersion: number
  initId: string
  expectedRevision: string
  planDigest: string
  createdAt: string
  draft: ProjectInitDraft
  detected: ProjectInitDetection
  actions: ProjectInitActions
  warnings: string[]
  blockingIssues: string[]
  /** 未获得答案、由默认值补齐的项目决定。 */
  pendingDecisions?: { field: string; label: string; value: string }[]
  /** 克隆后分析结果；非克隆计划为 null。 */
  analysis?: ProjectInitAnalysis | null
}

/** 只读扫描结果：已有项目目录的清单、代码目录、文档目录与 Git 状态。 */
export interface ProjectInitSourceScan {
  path: string
  exists: boolean
  isDirectory: boolean
  manifestPath: string
  projectId: string
  projectRoot: string
  /** 清单所在目录（资产目录）；未命中清单时为空串。 */
  projectDir?: string
  assetsDir: string
  /** 清单 assets 里第一个存在的资产路径（文件或目录），用于「有项目文档目录」判定。 */
  docsPath?: string
  codeDir: string
  workspaceDir: string
  hasCode: boolean
  hasWorkspace: boolean
  git: ProjectInitGitState
  /** 只读预检发现但不足以拦截接入的问题（项目根无法解析、项目根不在工作区内等）。 */
  warnings?: string[]
}

export interface ProjectInitInspection {
  configured: boolean
  workspaceRoot: string
  expectedRevision: string
  projects: { id: string; path: string; exists: boolean }[]
  warnings: string[]
  source?: ProjectInitSourceScan
}

export interface ProjectInitPrepareResult {
  initId: string
  planDigest: string
  expectedRevision: string
  /** 当前 attempt 序号；execute 时递增。 */
  attempt?: number
  plan: ProjectInitPlan
  draft: ProjectInitDraft
  detected: ProjectInitDetection
  warnings: string[]
  blockingIssues: string[]
  mode: ProjectInitMode
  projectId: string
  state: string
}

export interface ProjectInitProgress {
  initId: string
  state: ProjectInitState
  stage: string
  stages: string[]
  /** 状态读取时按心跳推断出的实际状态；旧 Host 缺省。 */
  inferredState?: string
  /** 当前 attempt 序号；0 表示尚未执行。 */
  attempt?: number
  heartbeatAt?: string
  /** 冻结后的计划；准备完成后随状态一起返回，供右栏实时显示已确认信息。 */
  plan?: ProjectInitPlan
  planDigest: string
  expectedRevision: string
  updatedAt: string
  error: string
  cancelRequested: boolean
  recovery?: ProjectInitRecovery
  result?: ProjectInitResult
}

export type ProjectInitState = 'prepared' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface ProjectInitResult {
  initId: string
  state: 'completed' | 'failed' | 'cancelled'
  attempt?: number
  published?: boolean
  projectId: string
  projectName: string
  projectRoot: string
  assetsDir: string
  createdFiles: string[]
  sourceStatus: string
  /** 文档来源结果；旧结果没有该字段时页面按空串处理。 */
  docsStatus?: string
  gitStatus: { project: ProjectInitGitState; assets: ProjectInitGitState }
  requirementId: string
  requirementPath: string
  validations: { name: string; ok: boolean; detail: string }[]
  notExecuted: string[]
  warnings: string[]
  errors: string[]
  revision?: string
  idempotencyKey?: string
  registered: boolean
}

/**
 * 台账自由字段：写工具的 changes、row 与 detail 形状随实体而定，无法用可渲染成 JSON Schema 的
 * 静态类型表达（Remote 边界不接受递归 JSON 值），因此与 ProjectWrite.json 一样以 JSON 文本透传，
 * 由 Host 解析后交给 Python 写协议；写协议只收对象，Host 会拒绝数组与标量。
 */
export type JsonPayload = string
/** 需求版本是完整、不可变的业务内容快照；revision 只用于需求级并发控制。 */
export type RequirementVersionStatus = 'draft' | 'review' | 'active' | 'superseded'
export interface RequirementVersionCriterion {
  acId: string
  text: string
}
export interface RequirementVersionContent {
  title: string
  moduleId: string
  priority: string
  risk: string
  source: string
  description: string
  acceptanceCriteria: RequirementVersionCriterion[]
}
export interface RequirementVersionApproval {
  approvalId: string
  decision: 'approved'
  requirementId: string
  requirementVersionId: string
  contentHash: string
  requirementRevision: number
  reviewer: string
  reason: string
  approvedAt: string
}
export interface RequirementVersionActivationEvidence {
  complete: boolean
  checkedAt: string
  validUntil: string
  requirementRevision: number
  contentHash: string
  productAssetRevision: string
  testCaseRevision: string
}
export interface RequirementVersionActivation {
  activatedAt: string
  activatedBy: string
  approvalId: string | null
  evidence: RequirementVersionActivationEvidence | null
  deliveryPending?: boolean
  deliveryEventId?: string
  deliveryEventHash?: string
  receiptId?: string | null
}
export interface RequirementVersion {
  requirementVersionId: string
  requirementId: string
  content: RequirementVersionContent
  contentHash: string
  contentHashFormat: 'requirement-content-v1'
  status: RequirementVersionStatus
  createdAt: string
  createdBy: string
  sourceVersionId: string | null
  baseVersionId?: string | null
  legacyMigrationConfirmed: boolean
  approvals: RequirementVersionApproval[]
  activation: RequirementVersionActivation | null
  supersededByVersionId?: string | null
  supersededAt?: string | null
}
export interface RequirementVersionLedgerRow {
  requirement_id: string
  title: string
  module_id: string
  priority: string
  risk: string
  source: string
  description: string
  acceptance_criteria: { ac_id: string; text: string }[]
  status: 'draft'
  revision: number
  /** Canonical runtime ledger timestamp; updated_at remains the external compatibility alias. */
  updated?: string
  updated_at: string
  updated_by: string
}
export interface RequirementDraftChanges {
  title?: string
  moduleId?: string
  priority?: string
  risk?: string
  source?: string
  description?: string
  acceptanceCriteria?: { acId: string; text?: string }[]
  addAcceptanceCriteria?: string[]
  removeAcceptanceCriteria?: string[]
}
export interface RequirementVersionGetRequest {
  projectId: string
  requirementId: string
  requirementVersionId: string
}
export interface RequirementVersionListRequest {
  projectId: string
  requirementId: string
  limit?: number
  cursor?: string
}
export interface RequirementVersionCompareRequest {
  projectId: string
  fromVersionId: string
  toVersionId: string
}
/** 一次成功业务保存只生成一个完整 Draft；新建与更新都必须带 expectedRevision 和 idempotencyKey。 */
export interface RequirementVersionCreateDraftRequest {
  projectId: string
  requirementId?: string
  baseVersionId?: string
  expectedRevision: number
  idempotencyKey: string
  moduleId?: string
  title?: string
  priority?: string
  risk?: string
  source?: string
  description?: string
  acceptanceCriteria?: string[]
  changes?: RequirementDraftChanges
  /** 可选：保存 Draft 后自动加入该版本计划；仅 draft/active 可写。 */
  releaseId?: string
}
export interface RequirementVersionRestoreAsDraftRequest {
  projectId: string
  requirementVersionId: string
  expectedRevision: number
  idempotencyKey: string
  reason?: string
}
export interface RequirementVersionApproveRequest {
  projectId: string
  requirementVersionId: string
  request: {
    decision: 'approved'
    reviewer: string
    reason: string
    expectedRevision: number
    idempotencyKey: string
    contentHash?: string
  }
}
export interface RequirementVersionActivationPreflightRequest {
  projectId: string
  requirementVersionId: string
}
export interface RequirementVersionActivateRequest {
  projectId: string
  requirementVersionId: string
  request: {
    expectedRevision: number
    idempotencyKey: string
    evidence: RequirementVersionActivationEvidence
  }
}
export type RequirementVersionAction = 'get' | 'list' | 'create-draft' | 'compare' | 'restore-as-draft' | 'approve' | 'activation-preflight' | 'activate'
/** 版本写失败统一展开为稳定错误信封；成功结果保留后端完整对象与 null 值。 */
export interface RequirementVersionResultBase {
  ok: boolean
  action: RequirementVersionAction
  errorCode?: string
  errorMessage?: string
  errorDetailJson?: string
}
export interface RequirementVersionGetResult extends RequirementVersionResultBase {
  requirementId?: string
  requirementVersionId?: string
  version?: RequirementVersion
  warnings?: string[]
}
export interface RequirementVersionListResult extends RequirementVersionResultBase {
  requirementId?: string
  revision?: number
  activeVersionId?: string | null
  latestVersionId?: string | null
  legacyUnversioned?: boolean
  versionUnconfirmed?: boolean
  versions?: RequirementVersion[]
  nextCursor?: string | null
}
export interface RequirementVersionCompareResult extends RequirementVersionResultBase {
  requirementId?: string
  fromVersionId?: string
  toVersionId?: string
  changedFields?: string[]
  before?: RequirementVersionContent
  after?: RequirementVersionContent
  sameContent?: boolean
}
export interface RequirementVersionCreateDraftResult extends RequirementVersionResultBase {
  entity?: string
  entityId?: string
  requirementId?: string
  requirementVersionId?: string
  /** 与 requirementVersionId 同值的稳定别名；Agent 工具契约直接暴露 versionId。 */
  versionId?: string
  revision?: number
  replayed?: boolean
  version?: RequirementVersion
  row?: RequirementVersionLedgerRow
  warnings?: string[]
  releaseId?: string
  releaseJoined?: boolean
  releaseRevision?: number
  /** 版本存在但未加入时的原因；Typert 不支持字典字段，detail 只保留在 CLI 输出里。 */
  releaseError?: { code: string; message: string }
}
export interface RequirementVersionRestoreAsDraftResult extends RequirementVersionCreateDraftResult {}
export interface RequirementVersionApproveResult extends RequirementVersionCreateDraftResult {
  approval?: RequirementVersionApproval
}
export interface RequirementVersionActivationPreflightResult extends RequirementVersionResultBase {
  requirementId?: string
  requirementVersionId?: string
  revision?: number
  contentHash?: string
  approvalId?: string | null
  missingFields?: string[]
}
export interface RequirementVersionActivateResult extends RequirementVersionCreateDraftResult {
  previousVersionId?: string | null
  eventDeliveryPending?: boolean
  deliveryEventId?: string
  deliveryEventHash?: string
  deliveryReceiptId?: string | null
}

/** 台账写工具：新建需求。台账写入唯一入口是 Python runtime 的写协议，Host 只转发不直接写文件。 */
export interface RequirementCreate {
  projectId: string; moduleId: string; title: string; priority: string; risk: string
  description: string; acceptanceCriteria: string[]
  /** 显式指定需求 ID（导入与回归用）；省略时由系统按「项目前缀-模块-序号」生成。重复 ID 返回 VALIDATION/duplicate。 */
  requirementId?: string
}
/** 台账写工具：声明功能模块。新建项目的第一条需求必须先声明模块，否则需求只能挂到未声明的模块上。 */
export interface ModuleCreate {
  projectId: string
  /** 模块 ID；中文业务名与 `父模块/子模块` 形式都合法（与台账既有模块一致）。 */
  moduleId: string
  /** 人读名称；省略时等于 moduleId。 */
  name?: string
  /** 模块文档目录；省略时为 `docs/功能模块/<moduleId>`。 */
  docs?: string
  /** 模块状态：draft/active/deferred；省略时 draft。 */
  status?: string
  idempotencyKey?: string
}
/** 台账写工具：改需求。expectedRevision 用于行级 CAS；active 需求的正文与 AC 正文冻结，只允许改 status。验收标准三入口：acceptanceCriteria 只更新（每项必须带 acId）、addAcceptanceCriteria 只追加、removeAcceptanceCriteria 按 acId 删除且不许删空。 */
export interface RequirementUpdate {
  projectId: string; requirementId: string
  /** 行级 CAS。省略时由业务层返回 REVISION_REQUIRED（改 status 必须带），而不是让 Schema 直接拒绝。 */
  baseVersionId?: string
  expectedRevision?: number
  title?: string; status?: string; priority?: string; risk?: string; description?: string
  /** 只更新已有条目：每项必须带 acId，缺了返回 VALIDATION（不会静默追加）。 */
  acceptanceCriteria?: { acId: string; text?: string; status?: string }[]
  /** 唯一的新增 AC 通道：不带 acId 时自动生成。 */
  addAcceptanceCriteria?: string[]
  /** 按 acId 删除 AC；有一个 ID 查不到就整笔拒绝，删到空也拒绝。 */
  removeAcceptanceCriteria?: string[]
  idempotencyKey?: string
}
/** 台账写工具：按实体改任意字段；changes 是 JSON 对象文本（如 `{"title":"新标题"}`），字段集随实体而定，由 Python 侧校验。 */
export interface EntityPatch {
  projectId: string; entity: string; entityId: string
  /** 行级 CAS。省略时由业务层返回 REVISION_REQUIRED；force=true 走人工修复通道。 */
  expectedRevision?: number
  changes: JsonPayload; idempotencyKey?: string; force?: boolean
}
/** 台账写工具：只读预演，用来在 CONFLICT 后拿最新内容与差异；不落盘。 */
export interface WritePreviewRequest {
  projectId: string; entity: string; entityId: string; changes: JsonPayload; expectedRevision?: number
}
/** 台账写工具：只校验不落盘。 */
export interface EntityValidationRequest {
  projectId: string; entity: string; entityId?: string; changes?: JsonPayload
}
/**
 * 写工具的统一返回：CLI 以 exit 0 返回 `ok:false`，所以失败不是异常而是这个结构。
 * errorCode/errorMessage/errorDetailJson 原样带出 CLI 的 error.code/message/detail。
 * rowJson 与 errorsJson 是 CLI 的 row / errors（validate-entity）序列化后的 JSON 文本。
 */
export interface EntityWriteResult {
  ok: boolean
  entity?: string
  entityId?: string
  revision?: number
  replayed?: boolean
  /** 写入后的实体行（JSON 对象文本），字段随实体而定。 */
  rowJson?: string
  /** validate-entity 的校验错误列表（JSON 数组文本）。 */
  errorsJson?: string
  /** 写入告警（JSON 数组文本），例如首次写入会归一化整份台账；非空时必须在工具文本里透出。 */
  warningsJson?: string
  errorCode?: string
  errorMessage?: string
  errorDetailJson?: string
}
/**
 * 旧台账写操作（反馈 / 缺陷 / 方案）的返回：Python 侧统一信封由 Host 映射成扁平结果。
 * 成功带 rowJson（行 JSON 文本），失败带 errorCode/errorMessage/errorDetailJson；
 * 两个分支都满足本契约。错误信封若被当作行返回，过不了 Remote 输出校验（findings F22）。
 */
export interface LedgerWriteResult {
  ok: boolean
  rowJson?: string
  warningsJson?: string
  errorCode?: string
  errorMessage?: string
  errorDetailJson?: string
}
/** write-preview 的返回：wouldConflict 为真时先看 currentRevision 与 diff（JSON 文本），再决定是否重试。 */
export interface WritePreviewResult {
  ok: boolean
  entity?: string
  entityId?: string
  wouldConflict?: boolean
  currentRevision?: number
  beforeJson?: string
  afterJson?: string
  diffJson?: string
  /** 预览告警（JSON 数组文本）。 */
  warningsJson?: string
  errorCode?: string
  errorMessage?: string
  errorDetailJson?: string
}

export interface ProjectInitInspectRequest { workspaceRoot: string; sourcePath?: string; initId?: string }
export interface ProjectInitPrepareRequest { workspaceRoot: string; initId?: string; expectedRevision?: string; draft: ProjectInitDraftPatch & { mode: ProjectInitMode } }
export interface ProjectInitExecuteRequest { workspaceRoot: string; initId: string; planDigest: string; expectedRevision: string; idempotencyKey: string }
export interface ProjectInitStatusRequest { workspaceRoot: string; initId: string }
export interface ProjectInitCancelRequest { workspaceRoot: string; initId: string }

/** UI 设计工作台 Remote 边界：类型定义在 shared/ui-design.ts，经 API 子路径公开。 */
export type {
  GenerateUiHandoffRequest,
  ListUiDesignDraftsRequest,
  ReadUiDesignFileRequest,
  ReadUiDesignFileResult,
  RecordUiImpactRequest,
  RegisterUiDesignVersionRequest,
  UiDesignCapabilities,
  UiDesignDraft,
  UiDesignManifestView,
  UiDesignVersionSummary,
  UiDesignVersionView,
  UiHandoffResult,
  UiImpactArtifactView,
  UiImpactLevel,
  UiRegisterResult,
  UiScreenSummary,
  UiSourceRef,
} from './ui-design.js'

export type { UiDesignAssetSummary, UiDesignAssetSource } from './ui-design.js'

export type { RecordUiQaRequest, UiQaBrowserState, UiQaClassification, UiQaEvidence, UiQaFinding, UiQaReportView } from './ui-design.js'

export type { CreateUiVisualEditRequest, UiVisualEditScope, UiVisualEditTarget, UiVisualEditView } from './ui-design.js'
