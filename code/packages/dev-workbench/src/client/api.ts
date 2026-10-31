import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { FileView, FileUploadBeginRequest, FileUploadRequest, FileUploadChunkRequest, FileUploadSession, FileReadRequest, FileDeleteRequest, FileChunk, EnvironmentView, EnvironmentDocument, EnvironmentWrite } from '../shared/api.js'
import type { ProjectCreateRequest, ProjectPreviewRequest, ProjectPreview, ProjectRegisterRequest, ProjectRemoveRequest, ProjectMigrateRequest, ProjectMigrateResult, WorkspaceConfigWrite } from '../shared/api.js'
import type { ProjectInitInspectRequest, ProjectInitPrepareRequest, ProjectInitExecuteRequest, ProjectInitStatusRequest, ProjectInitCancelRequest, ProjectInitInspection, ProjectInitPrepareResult, ProjectInitProgress, ProjectInitResult } from '../shared/api.js'
import type {} from '../shared/errors.js'
import type { DocumentList, DocumentContent, ArtifactView, AssetView, AutomationView, AutomationWrite, CheckView, CollectionView, CollectRequest, CommandView, CredentialView, CredentialWrite, FeedbackRow, FeedbackUpdate, FeedbackWrite, FunctionalReviewRequest, HistoryPage, HistoryRequest, ImpactView, LogView, OpenApiPreview, OpenApiRequest, OverviewView, ProjectView, ProjectSettingsWrite, ProjectWrite, RefreshView, RunRequest, RunView, TaskView, WorkspaceView, AnalysisRequest, SuggestionWrite, ProposalRow, ProposalWrite, ProposalUpdate, CockpitView } from '../shared/api.js'

/** Structural face checked against the generated Remote namespace at the composition boundary. */
export interface WorkbenchRemote {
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
  workspace(): Promise<RemoteResult<WorkspaceView>>
  createProject(request: ProjectCreateRequest): Promise<RemoteResult<WorkspaceView>>
  previewProject(request: ProjectPreviewRequest): Promise<RemoteResult<ProjectPreview>>
  registerProject(request: ProjectRegisterRequest): Promise<RemoteResult<WorkspaceView>>
  removeProject(request: ProjectRemoveRequest): Promise<RemoteResult<WorkspaceView>>
  inspectProjectInit(request: ProjectInitInspectRequest): Promise<RemoteResult<ProjectInitInspection>>
  prepareProjectInit(request: ProjectInitPrepareRequest): Promise<RemoteResult<ProjectInitPrepareResult>>
  executeProjectInit(request: ProjectInitExecuteRequest): Promise<RemoteResult<ProjectInitResult>>
  getProjectInitStatus(request: ProjectInitStatusRequest): Promise<RemoteResult<ProjectInitProgress>>
  cancelProjectInit(request: ProjectInitCancelRequest): Promise<RemoteResult<ProjectInitProgress>>
  migrateProjects(request: ProjectMigrateRequest): Promise<RemoteResult<ProjectMigrateResult>>
  updateWorkspaceConfig(request: WorkspaceConfigWrite): Promise<RemoteResult<WorkspaceView>>
  project(projectId: string): Promise<RemoteResult<ProjectView>>
  saveProjectSettings(request: ProjectSettingsWrite): Promise<RemoteResult<ProjectView>>
  assets(projectId: string): Promise<RemoteResult<AssetView>>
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
  reviewFunctionalCases(request: FunctionalReviewRequest): Promise<RemoteResult<AssetView>>
  listFeedback(projectId: string): Promise<RemoteResult<{feedback:FeedbackRow[]}>>
  createFeedback(request: FeedbackWrite): Promise<RemoteResult<FeedbackRow>>
  updateFeedback(request: FeedbackUpdate): Promise<RemoteResult<FeedbackRow>>
  listProposals(projectId: string): Promise<RemoteResult<{proposals:ProposalRow[]}>>
  createProposal(request: ProposalWrite): Promise<RemoteResult<ProposalRow>>
  updateProposal(request: ProposalUpdate): Promise<RemoteResult<ProposalRow>>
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
  documents(projectId: string): Promise<RemoteResult<DocumentList>>
  document(projectId: string, path: string): Promise<RemoteResult<DocumentContent>>
  tasks(): Promise<RemoteResult<TaskView[]>>
}
export async function value<T>(request: Promise<RemoteResult<T>>): Promise<T> {
  const result = await request
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}
export function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error) }
