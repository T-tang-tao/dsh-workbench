export type * from './files.js'
export type * from './environments.js'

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
}
export interface CollectRequest { projectId: string; env: string; suite: string; level: string; keyword?: string; refresh?: boolean }
export interface ProjectRow { id: string; name: string; path: string; projectRoot: string }
export interface WorkspaceView { configured: boolean; workspaceRoot: string; pythonExecutable: string; runtimeRoot: string; projects: ProjectRow[]; message: string; revision?: string; deletedPath?: string; deleted?: boolean; projectsRoot?: string; defaultProjectId?: string }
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
export interface ProjectView { project: ProjectRow; environments: EnvironmentRow[]; cases: DesignCase[]; defaultEnv: string; defaultSuite: string; defaultLevel: string; defaultReport: string }
export interface CheckView { status: string; errors: string[]; warnings: string[]; notes: string[]; json: string }
export interface CollectedItem { nodeid: string; caseId: string; title: string; module: string; file: string; suite: string; priority: string; skipped: boolean; skipReason: string; digest: string }
export interface CollectionView { items: CollectedItem[]; errors: string[]; collectedAt?: string; cacheHit?: boolean }
export interface CommandView { executable: string; argv: string[]; cwd: string; display: string }
export interface TaskView {
  taskId: string; runId: string; projectId: string; env: string; suite: string
  status: string; createdAt: string; finishedAt: string; outputDir: string
  workspaceRoot: string; archiveComplete: boolean; effectivePass: boolean
  message: string; exitCode: number | null; command: CommandView
}
export interface RunView { runId: string; projectId: string; env: string; suite: string; outputDir: string; state: string; archiveComplete: boolean; effectivePass: boolean; errors: string[] }
export interface LogView { text: string; nextCursor: number; done: boolean }
export interface ArtifactView { name: string; content: string; contentType: string; run?: RunView }

/** Read-only projections of external project assets; execution evidence stays separate. */
export interface AcceptanceCriterion { id: string; text: string; caseIds: string[] }
export interface RequirementRow {
  id: string; title: string; description: string; module: string; risk: string; status: string
  source: string; caseIds: string[]; acceptanceCriteria: AcceptanceCriterion[]
  /** 由 requirements.yaml 的 changes 按需求聚合出的最后变更日期；无记录时为空串。 */
  updatedAt?: string
}
/** 需求变更流水的一条事实记录；评审结论仍以模块 README 的评审表为准。 */
export interface RequirementChange {
  date: string; requirementId: string; actor: string
  action: string; from: string; to: string; summary: string; source: string
}
export interface FunctionalCase {
  caseId: string; title: string; module: string; suite: string; priority: string
  preconditions: string; steps: string; expected: string; stage: string; status: string
  source: string; implemented: boolean; reviewed?: boolean; requirementIds?: string[]; automationCaseIds?: string[]
}
export interface DefectRow {
  id: string; title: string; module: string; severity: string; status: string; expected: string; actual: string
  caseIds: string[]; regressionCaseIds: string[]; evidence: string[]; source: string
}
/** 使用反馈：使用中遇到的问题与痛点，转成需求前不进入覆盖率分母。 */
export interface FeedbackRow {
  id: string; title: string; description: string; module: string; severity: string; status: string
  source: string; linkedRequirementId: string; created: string
}
export interface FeedbackWrite {
  projectId: string; title: string; description: string; module?: string; severity?: string; source?: string
}
export interface FeedbackUpdate {
  projectId: string; feedbackId: string; status: string; linkedRequirementId?: string
}
/** 方案审阅：agent 针对需求或反馈给出的实施方案（新增模块 / 迭代），不进入覆盖率分母。 */
export interface ProposalRow {
  id: string; title: string; description: string; module: string; kind: string; status: string
  plan: string; impact: string; source: string; linkedRequirementIds: string[]; linkedFeedbackIds: string[]
  created: string; updatedAt: string
}
export interface ProposalWrite {
  projectId: string; title: string; description: string; module?: string; kind?: string
  plan?: string; impact?: string; source?: string
  linkedRequirementIds?: string[]; linkedFeedbackIds?: string[]
}
export interface ProposalUpdate {
  projectId: string; proposalId: string; status: string; linkedRequirementIds?: string[]
}
export interface ModuleRow {
  id: string; name: string; requirements: number; coveredRequirements: number
  functionalCases: number; automationCases: number; implementedCases: number
}
export interface AssetSummary {
  requirements: number; coveredRequirements: number; acceptanceCriteria: number; coveredAcceptanceCriteria: number
  highRiskUncovered: number; functionalCases: number; automationCases: number; implementedCases: number; openDefects: number
  pendingReviews?: number; apiDefinitions?: number; apiCases?: number; businessScenarios?: number; testPlans?: number; defects?: number
  openFeedback?: number; openProposals?: number
}
export interface AssetView {
  projectId: string; generatedAt: string; requirements: RequirementRow[]; functionalCases: FunctionalCase[]
  defects: DefectRow[]; feedback: FeedbackRow[]; proposals: ProposalRow[]; modules: ModuleRow[]; summary: AssetSummary; errors: string[]; warnings: string[]
  changes?: RequirementChange[]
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
export interface VersionTestPlan {
  id: string; name: string; analysisId: string; version: string; status: 'draft' | 'reviewed' | 'archived'
  caseIds: string[]; manualCaseIds: string[]; apiIds: string[]; moduleIds: string[]; requirementIds: string[]
  notes: string; createdAt: string; reviewedAt: string; runIds: string[]
}
export interface ImpactView {
  projectId: string; source: SourceConfig; mappings: ImpactMapping[]; analyses: ImpactAnalysis[]; plans: VersionTestPlan[]
  cursor: string; lastAttemptAt: string; lastSuccessAt: string; lastError: string
  revision: string; errors: string[]; warnings: string[]
}
export interface ProjectWrite { projectId: string; json: string; expectedRevision?: string }
export interface AnalysisRequest { projectId: string; base?: string; delayed?: boolean }
export interface SuggestionWrite { projectId: string; analysisId: string; json: string }
export interface CredentialWrite { projectId: string; remoteUrl: string; username: string; token: string }
export interface CredentialView { configured: boolean; credentialId: string; message: string }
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

