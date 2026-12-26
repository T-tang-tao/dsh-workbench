import type { RequirementDeliveryTrace } from '../superagent/shared/requirement-trace.js'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { LegacyPlanProjection } from '../work/legacy-plan-adapter.js'
import type { Plan, PlanCreateRequest, PlanTransitionRequest, ProjectWorksListRequest, Run, RunPage, RunPageRequest, RunCreateRequest, RunCreateResult, RunEvidenceAppendRequest, RunContextConfirmRequest, RunUpdateRequest, AgentRunStartRequest, TestRunStartRequest, Step, StepAcceptRequest, StepCreateRequest, StepTransitionRequest, StepUpdateRequest, Artifact, ArtifactCreateRequest, ArtifactVersionAppendRequest, ArtifactDecision, ArtifactPromotion, ArtifactSubmitRequest, ArtifactDecisionStartReviewRequest, ArtifactDecisionResolveRequest, ArtifactPromotionRequest, Work, WorkArchiveRequest, WorkCompletionGate, WorkCreateRequest, WorkCreateResult, WorkDeleteRequest, WorkDeleteResult, WorkListRequest, WorkPage, WorkPageRequest, WorkProjectLinkCreateRequest, WorkProjectUnlinkRequest, WorkRestoreRequest, WorkTicketLink, WorkTransitionRequest, WorkUpdateRequest } from '../shared/api.js'
import type { FileView, FileUploadBeginRequest, FileUploadRequest, FileUploadChunkRequest, FileUploadSession, FileReadRequest, FileDeleteRequest, FileChunk, EnvironmentView, EnvironmentDocument, EnvironmentWrite, EnvironmentHealth } from '../shared/api.js'
import type { ProjectCreateRequest, ProjectPreviewRequest, ProjectPreview, ProjectRegisterRequest, ProjectRemoveRequest, ProjectMigrateRequest, ProjectMigrateResult, WorkspaceConfigWrite, ExecutableProbe, RuntimeStatus } from '../shared/api.js'
import type { ProjectInitInspectRequest, ProjectInitPrepareRequest, ProjectInitExecuteRequest, ProjectInitStatusRequest, ProjectInitCancelRequest, ProjectInitInspection, ProjectInitPrepareResult, ProjectInitProgress, ProjectInitResult, ProjectInitRecovery, ProjectInitRecord, ProjectGitTopologyView, GithubRepository, GithubRepositoryList, GitEnvLoginState, GitEnvProxyRequest, GitEnvProxyResult, GitEnvRepositoryList, GitEnvSnapshot } from '../shared/api.js'
import type { ReviewRequest, ReviewSnapshot, ReviewStatus, ConfirmProductDocumentRequest, ProductDocReviewRequest, ProductDocReviewResult, ProductDocCommitRequest, ProductDocCommitResult, PushBranchRequest, PushBranchResult, CreatePrRequest, CreatePrResult, PrStatusRequest, PrStatusResult, PrMergeRequest, PrMergeResult, SyncBaselineRequest, SyncBaselineResult } from '../shared/api.js'
import type { LedgerWriteResult, ProjectContextRequest, ProjectContextView } from '../shared/api.js'
import type { FeedbackWorkflowBinding, FeedbackWorkflowLookup, FeedbackWorkflowApproval, FeedbackWorkflowOptions, FeedbackWorkflowView, IssuesSettingsWrite, IssuesSyncView } from '../shared/api.js'
import type {} from '../shared/errors.js'
import type { DocumentList, DocumentContent, DocumentHistoryRequest, DocumentHistoryResult, DocumentBaselineRequest, DocumentBaselineResult, DocumentVersionRequest, DocumentVersionResult, ArtifactView, AssetView, AutomationView, AutomationWrite, CheckView, CollectionView, CollectRequest, CommandView, CredentialView, CredentialWrite, DefectRow, DefectUpdate, DefectWrite, FeedbackRow, FeedbackUpdate, FeedbackWrite, FunctionalReviewRequest, HistoryPage, HistoryRequest, ImpactView, LogView, OpenApiPreview, OpenApiRequest, OverviewView, ProjectView, ProjectWrite, RefreshView, RunRequest, RunView, TaskView, WorkspaceView, AnalysisRequest, SuggestionWrite, ProposalRow, ProposalWrite, ProposalUpdate, ProposalReviseRequest, CockpitView, ReleasesView, ReleasePlanWrite, ReleaseStatusWrite, ProductDocsBaselineView } from '../shared/api.js'
import type { RequirementVersionGetRequest, RequirementVersionGetResult, RequirementVersionListRequest, RequirementVersionListResult, RequirementVersionCreateDraftRequest, RequirementVersionCreateDraftResult, RequirementVersionCompareRequest, RequirementVersionCompareResult, RequirementVersionRestoreAsDraftRequest, RequirementVersionRestoreAsDraftResult, RequirementVersionApproveRequest, RequirementVersionApproveResult, RequirementVersionActivationPreflightRequest, RequirementVersionActivationPreflightResult, RequirementVersionActivateRequest, RequirementVersionActivateResult } from '../shared/api.js'
import type { GenerateUiHandoffRequest, ListUiDesignDraftsRequest, ReadUiDesignFileRequest, ReadUiDesignFileResult, RecordUiImpactRequest, RecordUiQaRequest, CreateUiVisualEditRequest, RegisterUiDesignVersionRequest, UiDesignAssetSummary, UiDesignAssetSource, UiDesignCapabilities, UiDesignDraft, UiDesignVersionSummary, UiDesignVersionView, UiHandoffResult, UiImpactArtifactView, UiQaReportView, UiRegisterResult, UiVisualEditView } from '../shared/api.js'

/** Structural face checked against the generated Remote namespace at the composition boundary. */
import type { ScenarioCompositionRequest, ScenarioCompositionWrite, ScenarioCompositionView } from '../scenarios/composition.js'

export interface WorkbenchRemote {
  getScenarioComposition?(request: ScenarioCompositionRequest): Promise<RemoteResult<ScenarioCompositionView>>
  saveScenarioComposition?(request: ScenarioCompositionWrite): Promise<RemoteResult<ScenarioCompositionView>>
  createWork(request: WorkCreateRequest): Promise<RemoteResult<WorkCreateResult>>
  getWork(workId: string): Promise<RemoteResult<Work | null>>
  listWorks(request: WorkListRequest): Promise<RemoteResult<Work[]>>
  listWorkPage(request: WorkPageRequest): Promise<RemoteResult<WorkPage>>
  updateWork(request: WorkUpdateRequest): Promise<RemoteResult<Work>>
  transitionWork(request: WorkTransitionRequest): Promise<RemoteResult<Work>>
  archiveWork(request: WorkArchiveRequest): Promise<RemoteResult<Work>>
  restoreWork(request: WorkRestoreRequest): Promise<RemoteResult<Work>>
  deleteWork(request: WorkDeleteRequest): Promise<RemoteResult<WorkDeleteResult>>
  linkWorkProject(request: WorkProjectLinkCreateRequest): Promise<RemoteResult<Work>>
  unlinkWorkProject(request: WorkProjectUnlinkRequest): Promise<RemoteResult<Work>>
  listProjectWorks(request: ProjectWorksListRequest): Promise<RemoteResult<Work[]>>
  listWorkTicketLinks(workId: string): Promise<RemoteResult<WorkTicketLink[]>>
  listWorkLegacyPlans(workId: string): Promise<RemoteResult<LegacyPlanProjection[]>>
  startWorkAgentRun(request: AgentRunStartRequest): Promise<RemoteResult<Run>>
  startWorkTestRun(request: TestRunStartRequest): Promise<RemoteResult<Run>>
  refreshWorkTestRun(workId: string, runId: string): Promise<RemoteResult<Run>>
  cancelWorkRun(workId: string, runId: string, reason?: string): Promise<RemoteResult<Run>>
  refreshWorkRun(workId: string, runId: string): Promise<RemoteResult<Run>>
  refreshWorkAgentRun(workId: string, runId: string): Promise<RemoteResult<Run>>
  listWorkArtifacts(workId: string, stepId?: string, runId?: string): Promise<RemoteResult<Artifact[]>>
  getWorkArtifact(workId: string, artifactId: string): Promise<RemoteResult<Artifact | null>>
  recordUiImpact(request: RecordUiImpactRequest): Promise<RemoteResult<UiImpactArtifactView>>
  listUiDesignVersions(workId: string): Promise<RemoteResult<UiDesignVersionSummary[]>>
  listUiDesignDrafts(request: ListUiDesignDraftsRequest): Promise<RemoteResult<UiDesignDraft[]>>
  registerUiDesignVersion(request: RegisterUiDesignVersionRequest): Promise<RemoteResult<UiRegisterResult>>
  getUiDesignVersion(workId: string, designId: string, version: number): Promise<RemoteResult<UiDesignVersionView>>
  readUiDesignFile(request: ReadUiDesignFileRequest): Promise<RemoteResult<ReadUiDesignFileResult>>
  generateUiHandoff(request: GenerateUiHandoffRequest): Promise<RemoteResult<UiHandoffResult>>
  getUiDesignCapabilities(): Promise<RemoteResult<UiDesignCapabilities>>
  listProjectUiDesignAssets(projectId: string, source?: UiDesignAssetSource): Promise<RemoteResult<UiDesignAssetSummary[]>>
  recordUiQa(request: RecordUiQaRequest): Promise<RemoteResult<UiQaReportView>>
  createUiVisualEdit(request: CreateUiVisualEditRequest): Promise<RemoteResult<UiVisualEditView>>
  createWorkArtifact(request: ArtifactCreateRequest): Promise<RemoteResult<Artifact>>
  appendWorkArtifactVersion(request: ArtifactVersionAppendRequest): Promise<RemoteResult<Artifact>>
  submitWorkArtifact(request: ArtifactSubmitRequest): Promise<RemoteResult<ArtifactDecision>>
  startWorkArtifactReview(request: ArtifactDecisionStartReviewRequest): Promise<RemoteResult<ArtifactDecision>>
  decideWorkArtifact(request: ArtifactDecisionResolveRequest): Promise<RemoteResult<ArtifactDecision>>
  promoteWorkArtifact(request: ArtifactPromotionRequest): Promise<RemoteResult<ArtifactPromotion>>
  listWorkRuns(workId: string, stepId?: string): Promise<RemoteResult<Run[]>>
  listWorkRunsPage(request: RunPageRequest): Promise<RemoteResult<RunPage>>
  getWorkRun(workId: string, runId: string): Promise<RemoteResult<Run | null>>
  createWorkRun(request: RunCreateRequest): Promise<RemoteResult<RunCreateResult>>
  updateWorkRun(request: RunUpdateRequest): Promise<RemoteResult<Run>>
  confirmWorkRunContext(request: RunContextConfirmRequest): Promise<RemoteResult<Run>>
  appendWorkRunEvidence(request: RunEvidenceAppendRequest): Promise<RemoteResult<Run>>
  listWorkPlans(workId: string): Promise<RemoteResult<Plan[]>>
  listWorkSteps(workId: string, planId: string): Promise<RemoteResult<Step[]>>
  createWorkPlan(request: PlanCreateRequest): Promise<RemoteResult<Work>>
  transitionWorkPlan(request: PlanTransitionRequest): Promise<RemoteResult<Work>>
  createWorkStep(request: StepCreateRequest): Promise<RemoteResult<Work>>
  updateWorkStep(request: StepUpdateRequest): Promise<RemoteResult<Work>>
  transitionWorkStep(request: StepTransitionRequest): Promise<RemoteResult<Work>>
  acceptWorkStep(request: StepAcceptRequest): Promise<RemoteResult<Work>>
  getWorkCompletionGate(workId: string): Promise<RemoteResult<WorkCompletionGate>>
  bindFeedbackWorkflow(request: FeedbackWorkflowBinding): Promise<RemoteResult<FeedbackWorkflowView>>
  getFeedbackWorkflow(request: FeedbackWorkflowLookup): Promise<RemoteResult<FeedbackWorkflowView | null>>
  approveFeedbackWorkflow(request: FeedbackWorkflowApproval): Promise<RemoteResult<FeedbackWorkflowView>>
  setFeedbackWorkflowOptions(request: FeedbackWorkflowOptions): Promise<RemoteResult<FeedbackWorkflowView>>
  files(projectId: string, workspaceRoot?: string): Promise<RemoteResult<FileView>>
  beginFileUpload(request: FileUploadBeginRequest): Promise<RemoteResult<FileUploadSession>>
  uploadFileChunk(request: FileUploadChunkRequest): Promise<RemoteResult<FileUploadSession>>
  finishFileUpload(request: FileUploadRequest): Promise<RemoteResult<FileView>>
  cancelFileUpload(request: FileUploadRequest): Promise<RemoteResult<FileView>>
  readFile(request: FileReadRequest): Promise<RemoteResult<FileChunk>>
  deleteFile(request: FileDeleteRequest): Promise<RemoteResult<FileView>>
  environments(projectId: string, workspaceRoot?: string): Promise<RemoteResult<EnvironmentView>>
  environmentDocument(projectId: string, id: string, workspaceRoot?: string): Promise<RemoteResult<EnvironmentDocument>>
  environmentOperation(request: EnvironmentWrite): Promise<RemoteResult<EnvironmentView>>
  environmentHealth(projectId: string, env: string, refresh: boolean): Promise<RemoteResult<EnvironmentHealth>>
  workspace(): Promise<RemoteResult<WorkspaceView>>
  initializeWorkspace(): Promise<RemoteResult<WorkspaceView>>
  runtimeStatus(): Promise<RemoteResult<RuntimeStatus>>
  retryRuntime(): Promise<RemoteResult<RuntimeStatus>>
  probeExecutable(command: string): Promise<RemoteResult<ExecutableProbe>>
  createProject(request: ProjectCreateRequest): Promise<RemoteResult<WorkspaceView>>
  previewProject(request: ProjectPreviewRequest): Promise<RemoteResult<ProjectPreview>>
  registerProject(request: ProjectRegisterRequest): Promise<RemoteResult<WorkspaceView>>
  removeProject(request: ProjectRemoveRequest): Promise<RemoteResult<WorkspaceView>>
  inspectProjectInit(request: ProjectInitInspectRequest): Promise<RemoteResult<ProjectInitInspection>>
  prepareProjectInit(request: ProjectInitPrepareRequest): Promise<RemoteResult<ProjectInitPrepareResult>>
  executeProjectInit(request: ProjectInitExecuteRequest): Promise<RemoteResult<ProjectInitResult>>
  getProjectInitStatus(request: ProjectInitStatusRequest): Promise<RemoteResult<ProjectInitProgress>>
  cancelProjectInit(request: ProjectInitCancelRequest): Promise<RemoteResult<ProjectInitProgress>>
  projectInitRecovery(request: ProjectInitStatusRequest): Promise<RemoteResult<ProjectInitRecovery>>
  resolveProjectInitRecovery(request: { workspaceRoot: string; initId: string; action: 'adopt' | 'cleanup' | 'preserve' }): Promise<RemoteResult<ProjectInitRecovery>>
  listGithubRepositories(request: { limit?: number }): Promise<RemoteResult<GithubRepositoryList>>
  inspectGithubRepository(request: { repository: string }): Promise<RemoteResult<GithubRepository>>
  projectGitStatus(projectId: string, signal?: AbortSignal): Promise<RemoteResult<ProjectGitTopologyView>>
  gitEnvCheck(refresh: boolean): Promise<RemoteResult<GitEnvSnapshot>>
  gitEnvLogin(action: 'start' | 'status' | 'cancel'): Promise<RemoteResult<GitEnvLoginState>>
  gitEnvRepositories(request: { limit?: number }): Promise<RemoteResult<GitEnvRepositoryList>>
  gitEnvProxy(request: GitEnvProxyRequest): Promise<RemoteResult<GitEnvProxyResult>>
  projectGitInit(request: { projectId: string; target: 'root' | 'code' | 'workspace' }): Promise<RemoteResult<ProjectGitTopologyView>>
  projectGitSetRemote(request: { projectId: string; target: 'root' | 'code' | 'workspace'; remoteUrl: string }): Promise<RemoteResult<ProjectGitTopologyView>>
  projectInitRecords(): Promise<RemoteResult<ProjectInitRecord[]>>
  migrateProjects(request: ProjectMigrateRequest): Promise<RemoteResult<ProjectMigrateResult>>
  updateWorkspaceConfig(request: WorkspaceConfigWrite): Promise<RemoteResult<WorkspaceView>>
  projectContext(request: ProjectContextRequest): Promise<RemoteResult<ProjectContextView>>
  project(projectId: string): Promise<RemoteResult<ProjectView>>
  assets(projectId: string): Promise<RemoteResult<AssetView>>
  releases(projectId: string): Promise<RemoteResult<ReleasesView>>
  saveReleasePlan(request: ReleasePlanWrite): Promise<RemoteResult<ReleasesView>>
  setReleaseStatus(request: ReleaseStatusWrite): Promise<RemoteResult<ReleasesView>>
  requirementVersionGet(request: RequirementVersionGetRequest): Promise<RemoteResult<RequirementVersionGetResult>>
  requirementVersionList(request: RequirementVersionListRequest): Promise<RemoteResult<RequirementVersionListResult>>
  requirementDeliveryTrace(projectId:string,requirementId:string,cursor?:string,limit?:number):Promise<RemoteResult<RequirementDeliveryTrace>>
  requirementVersionCreateDraft(request: RequirementVersionCreateDraftRequest): Promise<RemoteResult<RequirementVersionCreateDraftResult>>
  requirementVersionCompare(request: RequirementVersionCompareRequest): Promise<RemoteResult<RequirementVersionCompareResult>>
  requirementVersionRestoreAsDraft(request: RequirementVersionRestoreAsDraftRequest): Promise<RemoteResult<RequirementVersionRestoreAsDraftResult>>
  requirementVersionApprove(request: RequirementVersionApproveRequest): Promise<RemoteResult<RequirementVersionApproveResult>>
  requirementVersionActivationPreflight(request: RequirementVersionActivationPreflightRequest): Promise<RemoteResult<RequirementVersionActivationPreflightResult>>
  requirementVersionActivate(request: RequirementVersionActivateRequest): Promise<RemoteResult<RequirementVersionActivateResult>>
  overview(request: { projectIds: string[] }): Promise<RemoteResult<OverviewView>>
  cockpit(): Promise<RemoteResult<CockpitView>>
  automation(projectId: string): Promise<RemoteResult<AutomationView>>
  saveAutomation(request: AutomationWrite): Promise<RemoteResult<AutomationView>>
  importOpenApi(request: OpenApiRequest): Promise<RemoteResult<OpenApiPreview>>
  impact(projectId: string): Promise<RemoteResult<ImpactView>>
  configureSource(request: ProjectWrite): Promise<RemoteResult<ImpactView>>
  analyzeChanges(request: AnalysisRequest): Promise<RemoteResult<ImpactView>>
  saveImpactSuggestions(request: SuggestionWrite): Promise<RemoteResult<ImpactView>>
  saveVersionPlan(request: ProjectWrite): Promise<RemoteResult<ImpactView>>
  setRepositoryCredential(request: CredentialWrite): Promise<RemoteResult<CredentialView>>
  repositoryCredential(projectId: string): Promise<RemoteResult<CredentialView>>
  reviewSnapshot(request: ReviewRequest): Promise<RemoteResult<ReviewSnapshot>>
  reviewStatus(request: ReviewRequest): Promise<RemoteResult<ReviewStatus>>
  confirmProductDocument(request: ConfirmProductDocumentRequest): Promise<RemoteResult<ReviewStatus>>
  productDocReview(request: ProductDocReviewRequest): Promise<RemoteResult<ProductDocReviewResult>>
  productDocCommit(request: ProductDocCommitRequest): Promise<RemoteResult<ProductDocCommitResult>>
  pushBranch(request: PushBranchRequest): Promise<RemoteResult<PushBranchResult>>
  createPr(request: CreatePrRequest): Promise<RemoteResult<CreatePrResult>>
  prStatus(request: PrStatusRequest): Promise<RemoteResult<PrStatusResult>>
  prMerge(request: PrMergeRequest): Promise<RemoteResult<PrMergeResult>>
  syncBaseline(request: SyncBaselineRequest): Promise<RemoteResult<SyncBaselineResult>>
  reviewFunctionalCases(request: FunctionalReviewRequest): Promise<RemoteResult<AssetView>>
  listFeedback(projectId: string): Promise<RemoteResult<{feedback:FeedbackRow[]}>>
  createFeedback(request: FeedbackWrite): Promise<RemoteResult<LedgerWriteResult>>
  updateFeedback(request: FeedbackUpdate): Promise<RemoteResult<LedgerWriteResult>>
  issuesSettings(projectId: string): Promise<RemoteResult<IssuesSyncView>>
  setIssuesSettings(request: IssuesSettingsWrite): Promise<RemoteResult<IssuesSyncView>>
  syncIssues(projectId: string): Promise<RemoteResult<IssuesSyncView>>
  createDefect(request: DefectWrite): Promise<RemoteResult<LedgerWriteResult>>
  updateDefect(request: DefectUpdate): Promise<RemoteResult<LedgerWriteResult>>
  listProposals(projectId: string): Promise<RemoteResult<{proposals:ProposalRow[]}>>
  createProposal(request: ProposalWrite): Promise<RemoteResult<LedgerWriteResult>>
  updateProposal(request: ProposalUpdate): Promise<RemoteResult<LedgerWriteResult>>
  reviseProposal(request: ProposalReviseRequest): Promise<RemoteResult<LedgerWriteResult>>
  historyPage(request: HistoryRequest): Promise<RemoteResult<HistoryPage>>
  refresh(projectId: string): Promise<RemoteResult<RefreshView>>
  check(projectId: string, env: string, probe: boolean): Promise<RemoteResult<CheckView>>
  audit(projectId: string): Promise<RemoteResult<CheckView>>
  collect(request: CollectRequest): Promise<RemoteResult<CollectionView>>
  preview(request: RunRequest): Promise<RemoteResult<CommandView>>
  start(request: RunRequest): Promise<RemoteResult<TaskView>>
  stop(taskId: string): Promise<RemoteResult<TaskView>>
  history(projectId: string): Promise<RemoteResult<RunView[]>>
  task(taskId: string): Promise<RemoteResult<TaskView>>
  logs(taskId: string, cursor: number): Promise<RemoteResult<LogView>>
  artifact(projectId: string, runId: string, name: string): Promise<RemoteResult<ArtifactView>>
  productDocsBaseline(projectId: string): Promise<RemoteResult<ProductDocsBaselineView>>
  documents(projectId: string): Promise<RemoteResult<DocumentList>>
  document(projectId: string, path: string): Promise<RemoteResult<DocumentContent>>
  documentHistory(request: DocumentHistoryRequest): Promise<RemoteResult<DocumentHistoryResult>>
  documentBaseline(request: DocumentBaselineRequest): Promise<RemoteResult<DocumentBaselineResult>>
  documentVersion(request: DocumentVersionRequest): Promise<RemoteResult<DocumentVersionResult>>
  tasks(): Promise<RemoteResult<TaskView[]>>
}
// Typert Remote validates positional arity, so omitted optional filters must be passed explicitly.
export function listWorkArtifactRows(api: WorkbenchRemote, workId: string) {
  return api.listWorkArtifacts(workId, undefined, undefined)
}

export function listWorkRunRows(api: WorkbenchRemote, workId: string) {
  return api.listWorkRuns(workId, undefined)
}

export async function value<T>(request: Promise<RemoteResult<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}
/** 宿主/Runtime 抛出的内部错误里有一部分是英文原文（storage domain、git、quality gate 等），
 *  直接渲染会把内部实现细节暴露给用户。这里按已知模式改写成可读中文，原文留在控制台便于排查。 */
const errorPatterns: { pattern: RegExp; text: (match: RegExpMatchArray) => string }[] = [
  { pattern: /^(?:[\w$]+\.)?(?:api|service)\d*\.[\w$]+ is not a function$/, text: () => '当前服务未提供此功能。请刷新页面，若仍不可用，请核对客户端与宿主版本。' },
  { pattern: /domain '([^']+)' is already open/i, text: () => '工作台状态存储已被占用，部分写操作可能失败；刷新页面可恢复。' },
  { pattern: /Scenario composition revision conflict: workspace=\d+, project=\d+/i, text: () => '场景组合已在其他页面更新，本次保存未生效。请重新读取最新组合后重试。' },
  { pattern: /Impact revision conflict[^\n]*/i, text: () => '影响分析版本已过期（后台刚刚更新过扫描结果），请稍后重试保存。' },
  { pattern: /Git fetch failed \(exit (\d+)\)[^\n]*/i, text: match => { const detail = match[0].replace(/^Git fetch failed \(exit \d+\):?\s*/i, '').trim(); return `拉取远端仓库失败（git 退出码 ${match[1]}）：${detail || '请检查仓库地址、凭据与跟踪分支'}` } },
  { pattern: /Run did not pass execution and quality gates \(exit (\d+)\)/i, text: match => `运行未通过执行与质量门禁（退出码 ${match[1]}）。` },
  { pattern: /Please match the requested format\.?/i, text: () => '填写格式不符合要求。' },
  { pattern: /Initialization status does not exist[^\n]*/i, text: () => '初始化会话状态不存在，可能已被取消或从未创建；请重新发起新建项目。' },
  { pattern: /is already open[^\n]*/i, text: () => '工作台状态存储已被占用；刷新页面可恢复。' },
  { pattern: /command "([^"]+)" was not found on PATH/i, text: match => `找不到可执行命令「${match[1]}」：请到页头「项目配置」把 Python 解释器改成已安装的解释器（例如 python，或解释器的完整路径）后重试。` },
  { pattern: /(\w+) cannot be the workspace root: (.+)$/i, text: match => {
    const labels: Record<string, string> = { sourcePath: '所选目录', path: '所选目录', localCodePath: '本地代码目录' }
    const where = labels[match[1]] || `「${match[1]}」`
    return `${where}就是项目数据目录本身：只有当它是自托管项目（目录里有 TEST_PROJECT.yaml，且 project.root 指向上一级）时才能直接接入。请改选含 TEST_PROJECT.yaml 的项目目录，或到「项目配置 → 连接设置」换一个项目数据目录。`
  } },
  { pattern: /(\w+) must stay within the configured workspace: ([^()\n]+?)(?:\s*\(workspace: ([^)]*)\))?$/i, text: match => {
    const labels: Record<string, string> = { sourcePath: '所选目录', path: '所选目录', localCodePath: '本地代码目录', projectRoot: '项目根', assetsDir: '资产目录' }
    const where = labels[match[1]] || `「${match[1]}」`
    const root = match[3]?.trim()
    const hint = match[1] === 'sourcePath' || match[1] === 'path' || match[1] === 'localCodePath'
      ? '请改选项目数据目录里含 TEST_PROJECT.yaml 的项目目录，或到「项目配置 → 连接设置」调整项目数据目录。'
      : '请在「项目配置 → 连接设置」调整项目数据目录，或把路径改到它里面。'
    return `${where}必须位于项目数据目录内：${match[2].trim()}${root ? `（项目数据目录：${root}）` : ''}。${hint}`
  } },
  { pattern: /(manifest|archive) identity mismatch[^\n]*/i, text: () => '运行记录与产物清单不一致（identity mismatch），本次证据无法核对；请重新运行该用例，并确认环境在运行期间未被改动。' },
]
/** Runtime 会在错误前置内部域前缀（如 `subprocess-local:`），对用户没有意义。 */
const internalPrefix = /^\s*(?:subprocess-local|subprocess-remote|runtime|engine|host|storage|git|impact)(?:[-.][\w.]+)?:\s*/i
export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  for (const item of errorPatterns) {
    const match = raw.match(item.pattern)
    if (match) {
      if (typeof console !== 'undefined') console.warn('[workbench] 内部错误已本地化：', raw)
      return item.text(match)
    }
  }
  return raw.replace(internalPrefix, '')
}
