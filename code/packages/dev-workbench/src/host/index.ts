import { requirementVersionBinding, sameRequirementScope } from '../superagent/host/requirement-bindings.ts'
import { formalRunRequirementExecutionSchema } from '../shared/requirement-binding.ts'
import type { FormalRunRequirementExecution } from '../superagent/shared/api.ts'
import type { RequirementDeliveryTrace } from '../superagent/shared/requirement-trace.ts'
import type { RequirementActivationReceiverPort } from '../shared/ports.ts'
import { sourceRevisionSchema } from '../shared/source-revision.ts'
import { resolveScenarioHandoffTarget } from '../scenarios/asset-handoff.ts'
import { scenarioRegistry } from '../scenarios/builtins.ts'
import { ScenarioCompositionService } from '../scenarios/composition.ts'
import type { ScenarioCompositionRequest, ScenarioCompositionWrite, ScenarioCompositionView } from '../scenarios/composition.ts'
import { scenarioCompositionDomain } from './scenario-composition.ts'
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, appendFileSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import type { LedgerWriteResult, ProjectContextRequest, ProjectContextView, ProjectInitRecovery, ProjectGitTopologyView, GithubRepository, GithubRepositoryList, ProjectInitRecord, GitEnvLoginState, GitEnvProxyRequest, GitEnvProxyResult, GitEnvRepositoryList, GitEnvSnapshot } from '../shared/api.js'
import type { DocumentContent, DocumentList, DocumentHistoryRequest, DocumentHistoryResult, DocumentBaselineRequest, DocumentBaselineResult, DocumentVersionRequest, DocumentVersionResult, ArtifactView, AssetView, AutomationView, AutomationWrite, CheckView, CollectionView, CollectRequest, CommandView, CredentialView, CredentialWrite, DefectRow, DefectUpdate, DefectWrite, FeedbackRow, FeedbackUpdate, FeedbackWrite, IssuesSettingsWrite, IssuesSyncView, ProposalRow, ProposalWrite, ProposalUpdate, ProposalReviseRequest, FunctionalReviewRequest, HistoryPage, HistoryRequest, ImpactView, LogView, OpenApiPreview, OpenApiRequest, OverviewView, ProjectView, ProjectWrite, RefreshView, RunRequest, RunView, SuggestionWrite, TaskView, WorkspaceView, AnalysisRequest, CapabilityView, EngineCapability, ProjectCreateRequest, ProjectPreviewRequest, ProjectPreview, ProjectRegisterRequest, ProjectRemoveRequest, ProjectMigrateRequest, ProjectMigrateResult, WorkspaceConfigWrite, CockpitView, ExecutableProbe, ProjectInitInspectRequest, ProjectInitPrepareRequest, ProjectInitExecuteRequest, ProjectInitStatusRequest, ProjectInitCancelRequest, ProjectInitInspection, ProjectInitPrepareResult, ProjectInitProgress, ProjectInitResult, ReleasesView, ReleasePlanWrite, ReleaseStatusWrite, ProductDocsBaselineView } from '../shared/api.ts'
import type { ReviewRequest, ReviewSnapshot, ReviewStatus, ConfirmProductDocumentRequest, ProductDocReviewRequest, ProductDocReviewResult, ProductDocCommitRequest, ProductDocCommitResult, PushBranchRequest, PushBranchResult, CreatePrRequest, CreatePrResult, PrStatusRequest, PrStatusResult, PrMergeRequest, PrMergeResult, SyncBaselineRequest, SyncBaselineResult } from '../shared/api.ts'
import type { ModuleCreate, RequirementCreate, RequirementUpdate, EntityPatch, WritePreviewRequest, EntityValidationRequest, EntityWriteResult, WritePreviewResult } from '../shared/api.ts'
import type { RequirementVersionGetRequest, RequirementVersionGetResult, RequirementVersionListRequest, RequirementVersionListResult, RequirementVersionCreateDraftRequest, RequirementVersionCreateDraftResult, RequirementVersionCompareRequest, RequirementVersionCompareResult, RequirementVersionRestoreAsDraftRequest, RequirementVersionRestoreAsDraftResult, RequirementVersionApproveRequest, RequirementVersionApproveResult, RequirementVersionActivationPreflightRequest, RequirementVersionActivationPreflightResult, RequirementVersionActivateRequest, RequirementVersionActivateResult } from '../shared/api.ts'
import type { GenerateUiHandoffRequest, ListUiDesignDraftsRequest, ReadUiDesignFileRequest, ReadUiDesignFileResult, RecordUiImpactRequest, RecordUiQaRequest, CreateUiVisualEditRequest, RegisterUiDesignVersionRequest, UiDesignAssetSummary, UiDesignAssetSource, UiDesignCapabilities, UiDesignDraft, UiDesignVersionSummary, UiDesignVersionView, UiHandoffResult, UiImpactArtifactView, UiQaReportView, UiRegisterResult, UiVisualEditView } from '../shared/ui-design.ts'
import { UiDesignService } from '../ui-design/service.ts'
import { command, collectArgs, runCommand } from './command.ts'
import { RuntimeManager } from './runtime/manager.ts'
import { RuntimeNotReadyError } from './runtime/errors.ts'
import type { RuntimeStatus } from '../shared/runtime.ts'
import type { RuntimeConfig } from './command.ts'
import { blockedMessage, completeOverride, overrideValid } from './environment-gate.ts'
import { FeedbackWorkflows, feedbackWorkflowDomain, updateStage } from './feedback-workflow.ts'
import type { WorkflowRecord } from './feedback-workflow.ts'
import { IssuesSettingsManager, issueDescription, issueExternalKey, issueKeyFromFeedback, issueBelongsToRepository, issueSource, issueTitle, issuesSettingsDomain, issuesSettingsOf, listGitHubIssues, repositoryFromRemote } from './issues.ts'
import type { GhIssue } from './issues.ts'
import { GithubRepositoryService } from './github-repos.ts'
import { GitEnvironmentService } from './git-environment.ts'
import type { GitEnvOperationRecord } from './git-environment.ts'
import { InitRecords, initRecordsDomain } from './init-records.ts'
import type { InitRecord } from './init-records.ts'
import { assertAgentRemoteCall, callerSessionId, currentWorkbenchToolScope } from './call-session.ts'
import { sameWorkbenchPath } from '../shared/workbench-tool-project-scope.ts'
import { losslessOf, objectWithout, requirementVersionResult } from './requirement-version-results.ts'
import type { FeedbackWorkflowBinding, FeedbackWorkflowLookup, FeedbackWorkflowUpdate, FeedbackWorkflowApproval, FeedbackWorkflowOptions, FeedbackWorkflowView } from '../shared/api.ts'
import { TaskManager } from './tasks.ts'
import type { TaskStore } from './tasks.ts'
import { archivedSessionIds } from './archived.ts'
import { registerPresetTools, registerTools, workbenchToolCapabilities } from './tools.ts'
import { capabilityCatalogOf } from '../superagent/host/capabilities.ts'
import { QueryCache } from './query-cache.ts'
import { projectFingerprint } from './fingerprint.ts'
import { ProjectOperations, workspaceIdentity } from './project-operations.ts'
import { ProjectContextService } from '../context/project-context-service.ts'
import { buildContextManifest } from '../context/context-manifest-service.ts'
import type { FileView, FileUploadBeginRequest, FileUploadRequest, FileUploadChunkRequest, FileUploadSession, FileReadRequest, FileDeleteRequest, FileChunk, EnvironmentView, EnvironmentDocument, EnvironmentWrite, EnvironmentHealth } from '../shared/api.ts'
export type * from '../shared/api.ts'
import { apply as applySuperagent } from '../superagent/host/index.ts'
import type { SuperagentConfig } from '../superagent/host/config.ts'
import { DEFAULT_CONFIG as SA_DEFAULT_CONFIG } from '../superagent/host/config.ts'
import { internalRegistry } from '../shared/registry.ts'
import type { ContextCenterPort, RawSuperagent, RawWorkbench, SuperagentExecutionPort, LegacySuperagentExecutionSnapshot, WorkControlPort, WorkControlContext, WorkMainControlBinding } from '../shared/ports.ts'

declare module '@deepseek-ai/cordis' { interface Context { testWorkbench: TestWorkbench } }
import type {} from '../shared/errors.ts'
import { agentRunStartSchema, testRunStartSchema, artifactPromotionRequestSchema, workDomain } from '../work/model.ts'
import type { Artifact, ArtifactCreateRequest, ArtifactVersionAppendRequest, ArtifactDecision, ArtifactPromotion, ArtifactSubmitRequest, ArtifactDecisionStartReviewRequest, ArtifactDecisionResolveRequest, ArtifactPromotionRequest, Plan, PlanCreateRequest, PlanTransitionRequest, ProjectWorksListRequest, Run, RunPage, RunPageRequest, RunCreateRequest, RunCreateResult, RunEvidenceAppendRequest, RunUpdateRequest, AgentRunStartRequest, Step, StepAcceptRequest, StepCreateRequest, StepTransitionRequest, StepUpdateRequest, Work, WorkArchiveRequest, WorkCompletionGate, WorkCreateRequest, WorkCreateResult, WorkDeleteRequest, WorkDeleteResult, WorkListRequest, WorkPage, WorkPageRequest, WorkProjectLinkCreateRequest, WorkProjectUnlinkRequest, WorkRestoreRequest, WorkTicketLink, WorkTransitionRequest, WorkUpdateRequest, TestRunStartRequest, RunContextConfirmRequest } from '../shared/api.ts'
import type { LegacyPlanProjection } from '../work/legacy-plan-adapter.ts'
import { WorkRepository } from '../work/repository.ts'
import { WorkService } from '../work/service.ts'
import { ArtifactPromotionService } from '../work/promotion.ts'
import { projectSuperagentRun } from '../work/superagent-run-adapter.ts'
import { projectWorkbenchRun } from '../work/workbench-run-adapter.ts'

/** 默认资产目录跟随当前用户（Windows 读 USERPROFILE），不再依赖 DSH 进程的启动目录。 */
export function defaultWorkspaceRoot(): string {
  return join(homedir(), '.dsh', 'dsh-workbench', 'project')
}

export interface Config extends SuperagentConfig { workspaceRoot:Volatile<string>; pythonExecutable:Volatile<string>; toolsOnly:boolean }
export const Config: schema<any, Config> = schema.object({workspaceRoot:schema.string().default(defaultWorkspaceRoot()).description('Asset workspace root containing DEV_WORKSPACE.yaml; defaults to <user home>/.dsh/dsh-workbench/project').volatile(),pythonExecutable:schema.string().default('').description('高级覆盖：留空使用 Workbench 自动准备并隔离的 Python Runtime；仅诊断或特殊环境填写绝对路径/PATH 名称').volatile(),toolsOnly:schema.boolean().default(false).description('预设作用域专用：只注册 dsh_dev_* 工具，不重复注册 host 服务'),artifactsSubdir:schema.string().default(SA_DEFAULT_CONFIG.artifactsSubdir).description('Ticket 产物目录，相对项目根目录'),maxConcurrentWorkers:schema.number().default(SA_DEFAULT_CONFIG.maxConcurrentWorkers).description('同时执行的 Worker 数量，首期固定为 1'),defaultTimeoutMinutes:schema.number().default(SA_DEFAULT_CONFIG.defaultTimeoutMinutes).description('执行超时时间（分钟）'),maxAttempts:schema.number().default(SA_DEFAULT_CONFIG.maxAttempts).description('同一 Ticket 的最大执行次数'),permissionCeiling:schema.union(['read-only', 'workspace-write', 'danger-full-access'] as const).default(SA_DEFAULT_CONFIG.permissionCeiling).description('宿主允许的最高权限预设'),allowDangerFullAccess:schema.boolean().default(SA_DEFAULT_CONFIG.allowDangerFullAccess).description('是否允许 danger-full-access（仍需人工逐次批准）'),strictNativeToolScope:schema.boolean().default(SA_DEFAULT_CONFIG.strictNativeToolScope).description('严格工具范围：限制原生读写到当前租约，禁用通用命令和递归扫描；不是操作系统读沙箱'),promptMaxBytes:schema.number().default(SA_DEFAULT_CONFIG.promptMaxBytes).description('派发提示词上限'),stopTimeoutMs:schema.number().default(SA_DEFAULT_CONFIG.stopTimeoutMs).description('等待 Runtime 停止确认的上限（毫秒）'),stopPollMs:schema.number().default(SA_DEFAULT_CONFIG.stopPollMs).description('停止状态观察轮询间隔（毫秒）'),sessionsProcessScoped:schema.boolean().default(SA_DEFAULT_CONFIG.sessionsProcessScoped).description('Agent Session 是否与 Host 进程同生命周期')})
export { Superagent } from '../superagent/host/index.ts'
const packageRoot=dirname(createRequire(import.meta.url).resolve('dsh-dev-workbench/package.json'))
const packageVersion=(():string=>{try{return (JSON.parse(readFileSync(join(packageRoot,'package.json'),'utf8')) as {version?:string}).version||'0.0.0'}catch{return '0.0.0'}})()
type RuntimeRemoteCode='dev-workbench/runtime'|'dev-workbench/runtime-not-ready'|'dev-workbench/runtime-installing'|'dev-workbench/runtime-failed'
const commandSchema=z.object({executable:z.string(),argv:z.array(z.string()),cwd:z.string(),display:z.string()})
const taskSchema=z.object({requirementExecution:formalRunRequirementExecutionSchema.optional(),taskId:z.string(),runId:z.string(),projectId:z.string(),env:z.string(),suite:z.string(),status:z.string(),createdAt:z.string(),startedAt:z.string().optional(),finishedAt:z.string(),outputDir:z.string(),workRunId:z.string().optional(),workspaceRoot:z.string(),projectIdentity:z.object({projectRoot:z.string(),projectPath:z.string()}).optional(),archiveComplete:z.boolean(),effectivePass:z.boolean(),sourceRevision:sourceRevisionSchema.optional(),environmentRevision:z.string().optional(),message:z.string(),exitCode:z.number().nullable(),command:commandSchema,config:z.object({workspaceRoot:z.string(),pythonExecutable:z.string(),runtimeRoot:z.string()}),logPath:z.string(),cancelRequested:z.boolean()})
const tasksDomain=defineDomain({name:'dev_workbench',version:1,tables:{tasks:domainTable(taskSchema)}})
function errorOf(error:unknown):RemoteError<RuntimeRemoteCode> {
  if(error instanceof RuntimeNotReadyError){
    const runtime=error.status
    if(runtime.state==='failed')return new RemoteError('dev-workbench/runtime-failed',error.message,{code:'RUNTIME_INSTALL_FAILED',message:error.message,runtime},{cause:error})
    if(runtime.state==='installing'||runtime.state==='checking')return new RemoteError('dev-workbench/runtime-installing',error.message,{code:runtime.state==='installing'?'RUNTIME_INSTALLING':'RUNTIME_NOT_READY',message:error.message,runtime},{cause:error})
    return new RemoteError('dev-workbench/runtime-not-ready',error.message,{code:'RUNTIME_NOT_READY',message:error.message,runtime},{cause:error})
  }
  const message=error instanceof Error?error.message:String(error);return new RemoteError('dev-workbench/runtime',message,{message},{cause:error})
}
const messageOf=(error:unknown):string=>error instanceof Error?error.message:String(error)
type QueryCleanupResult={ok:true}|{ok:false;error:unknown}
/** 写工具的 CLI 以 exit 0 返回 `{"ok":false,"error":{...}}`：映射成结构化结果，失败不抛异常，error.code/message/detail 原样带出。 */
function jsonTextOf(value:unknown):string|undefined {
  return value===undefined?undefined:JSON.stringify(value)
}
/** changes 在 Remote 边界是 JSON 对象文本（递归 JSON 值无法渲染成 tool schema）；写协议只收对象。 */
function changesOf(changes:string,label='changes'):Record<string,unknown> {
  let parsed:unknown
  try { parsed=JSON.parse(changes) } catch { throw new Error(`${label} 不是合法 JSON，请传 JSON 对象文本，例如 {"title":"新标题"}`) }
  if (parsed===null||typeof parsed!=='object'||Array.isArray(parsed)) throw new Error(`${label} 必须是 JSON 对象文本，不能是数组、字符串或数字`)
  return parsed as Record<string,unknown>
}
/** 工具输出必须是 lossless JSON：显式删除 undefined 键，否则 harness 报 `"..." must be a lossless JSON value`。 */
function compact<T extends Record<string,unknown>>(value:T):T {
  const out:Record<string,unknown>={}
  for(const [key,item] of Object.entries(value)) if(item!==undefined) out[key]=item
  return out as T
}
function writeError(raw:Record<string,unknown>):{errorCode?:string;errorMessage?:string;errorDetailJson?:string} {
  const error=(raw.error??{}) as Record<string,unknown>
  return compact({errorCode:typeof error.code==='string'?error.code:undefined,errorMessage:typeof error.message==='string'?error.message:undefined,errorDetailJson:jsonTextOf(error.detail)})
}
function entityWriteResult(raw:Record<string,unknown>):EntityWriteResult {
  return compact({ok:raw.ok===true,entity:typeof raw.entity==='string'?raw.entity:undefined,entityId:typeof raw.entityId==='string'?raw.entityId:undefined,revision:typeof raw.revision==='number'?raw.revision:undefined,replayed:raw.replayed===true,rowJson:jsonTextOf(raw.row),errorsJson:jsonTextOf(raw.errors),warningsJson:jsonTextOf(raw.warnings),...writeError(raw)})
}
function writePreviewResult(raw:Record<string,unknown>):WritePreviewResult {
  return compact({ok:raw.ok===true,entity:typeof raw.entity==='string'?raw.entity:undefined,entityId:typeof raw.entityId==='string'?raw.entityId:undefined,wouldConflict:raw.wouldConflict===true,currentRevision:typeof raw.currentRevision==='number'?raw.currentRevision:undefined,beforeJson:jsonTextOf(raw.before),afterJson:jsonTextOf(raw.after),diffJson:jsonTextOf(raw.diff),warningsJson:jsonTextOf(raw.warnings),...writeError(raw)})
}

/** Shared business service for typed Remote and native Agent Tools. */
export class TestWorkbench extends TypertRemoteService {
  static inject=['subprocess','storageDomain','tools']
  private initialization?:Promise<void>
  private manager!:TaskManager
  /** Workbench 自带的 Python Runtime；与 TaskManager 解耦，生命周期跟随 Host。 */
  private readonly pythonRuntime:RuntimeManager
  private domain?:Domain<typeof tasksDomain>
  private workflowDomain?:Domain<typeof feedbackWorkflowDomain>
  private workflows!:FeedbackWorkflows
  private issuesDomain?:Domain<typeof issuesSettingsDomain>
  private compositionDomain?:Domain<typeof scenarioCompositionDomain>
  private compositions?:ScenarioCompositionService
  private workStorageDomain?:Domain<typeof workDomain>
  private workService?:WorkService
  private uiDesign?:UiDesignService
  private artifactPromotion?:ArtifactPromotionService
  private issues?:IssuesSettingsManager
  private initRecordsDomain?:Domain<typeof initRecordsDomain>
  private initRecords?:InitRecords
  private readonly githubRepositories=new GithubRepositoryService()
  private readonly gitEnvironment=new GitEnvironmentService(undefined,undefined,record=>this.appendGitEnvRecord(record))
  /** 同一项目的同步互斥：并发请求共享同一个 Promise，不重复调用 gh、不重复写台账。 */
  private readonly issueSyncs=new Map<string,Promise<IssuesSyncView>>()
  /** Work Run hand-offs stay observable so cancellation can wait for a just-starting Task. */
  private readonly workRunStartTasks=new Map<string,Promise<TaskView>>()
  private readonly queries=new Set<AbortController>()
  private readonly queryCompletions=new Set<Promise<QueryCleanupResult>>()
  private readonly cache=new QueryCache()
  private readonly observedTerminalTasks=new Set<string>()
  private fingerprints?: Map<string,Promise<string>>
  private closing=false
  private scheduler?:ReturnType<typeof setTimeout>
  private readonly scheduledProjects=new Set<string>()
  private scheduleRunning=false
  private readonly scheduledAnalyses=new Set<string>()
  /** Per-project daily scan plan cached from one `impact` read; dropped on configuration change and day rollover. */
  private readonly schedulePlans=new Map<string,{enabled:boolean;minutes:number;day:string}>()
  private readonly scheduleRetries=new Map<string,number>()
  private readonly startedAt=new Date()
  private projectOperations?:ProjectOperations
  private uploadOrigins?:Map<string,{config:RuntimeConfig;projectId:string}>
  constructor(ctx:Context,private readonly config:Config) {
    super(ctx,'testWorkbench',{namespace:'testWorkbench'})
    this.pythonRuntime=new RuntimeManager({
      root:process.env.DSH_WORKBENCH_RUNTIME_ROOT?.trim()||join(homedir(),'.dsh','dsh-workbench','runtime'),
      runtimeRoot:join(packageRoot,'runtime'),
      version:packageVersion,
    })
    // Runtime 准备与 Host 初始化并行：不阻塞工作区、项目与文档等已有数据的加载。
    void this.pythonRuntime.ensureReady().catch(()=>{})
    // TestWorkbench 先注册：把自身只读查询适配成内部端口，供后续 SuperAgent 通过 registry.require 获取。
    const signal = (): AbortSignal => new AbortController().signal
    const rawWorkbench: RawWorkbench = {
      workspace: (s = signal()) => this.workspace(s),
      project: (projectId, s = signal()) => this.project(projectId, s),
      assets: (projectId, s = signal()) => this.assets(projectId, s) as unknown as ReturnType<RawWorkbench['assets']>,
      releaseTargetSnapshot: projectId => this.releaseTargetSnapshot(projectId),
      registeredRequirement: async (projectId, requirementId) => {
        const raw = await this.payload<Record<string, unknown>>('requirement-versions', projectId, { action: 'list', requirementId, limit: 1 }, undefined, false)
        const receipt = requirementVersionResult<RequirementVersionListResult>(raw, 'list')
        const visibleVersionId = raw.workspaceVisibleVersionId
        return receipt.ok && receipt.requirementId === requirementId
          && typeof visibleVersionId === 'string' && visibleVersionId === receipt.latestVersionId ? visibleVersionId : undefined
      },
      activeRequirementBinding: (projectId,requirementId) => this.readActiveRequirementBinding(projectId,requirementId),
      task: (taskId) => this.task(taskId) as unknown as Promise<Record<string, unknown> | undefined>,
      recoverActivationDeliveries: (projectId) => this.payload<Record<string, unknown>>('requirement-versions', projectId, {action:'recover-activation-deliveries'}),
      acknowledgeActivationDelivery: (projectId, event, receiptId) => this.payload<Record<string, unknown>>('requirement-versions', projectId, {
        action:'ack-activation-delivery',request:{eventId:event.eventId,payloadHash:event.payloadHash,
          requirementId:event.requirementId,requirementVersionId:event.requirementVersionId,requirementRevision:event.requirementRevision,receiptId},
      }),
      runArchive: async (projectId, runId, s = signal()) => {
        const view = await this.query<ArtifactView>('artifact', ['--project', projectId, '--run-id', runId, '--name', 'run-manifest.json'], s)
        return view.run as unknown as Record<string, unknown> | undefined
      },
      history: (projectId, s = signal()) => this.history(projectId ?? '', s) as unknown as Promise<Record<string, unknown>[] | undefined>,
      capabilityCatalog: (s = signal()) => this.capabilityCatalog(s),
    }
    internalRegistry.provide<RawWorkbench>('workbench', rawWorkbench)
    internalRegistry.provide<ContextCenterPort>('context-center', { context: request => this.projectContext(request, signal()) })
    internalRegistry.provide<WorkControlPort>('work-control', {
      context: workId => this.workControlContext(workId),
      scenarioSources: (projectId, kind) => this.scenarioSources(projectId, kind),
      sourceVersion: (expectedWorkspace, source) => this.scenarioSourceVersion(expectedWorkspace, source),
      functionalCaseDraft: async (projectId, expectedProjectRoot, request) => {
        const config=this.snapshot()
        return this.payload('scoped-functional-case-draft',projectId,{...request,expectedProjectRoot},undefined,request.action==='write'?'mutation':false,config)
      },
      requirementIndexDraft: async (projectId, expectedProjectRoot, request) => {
        const config = this.snapshot()
        return this.payload('scoped-requirement-index-draft',projectId,{...request,expectedProjectRoot},undefined,'mutation',config)
      },
      productDocDraft: async (projectId, expectedProjectRoot, request) => {
        const config = this.snapshot()
        return this.payload('scoped-product-doc-draft',projectId,{...request,expectedProjectRoot},undefined,'mutation',config)
      },
      testAsset: async (projectId, expectedWorkspaceIdentity, request) => {
        const config = this.snapshot()
        if (workspaceIdentity(config.workspaceRoot) !== expectedWorkspaceIdentity) throw new Error('测试资产所属工作区已变化')
        return this.payload('scoped-test-asset',projectId,{...request},undefined,request.action==='write'?'mutation':false,config)
      },
      composition: async projectId => {
        await this.ready()
        const root = this.snapshot().workspaceRoot
        await this.assertCompositionScope(root, projectId)
        return this.compositions!.read(workspaceIdentity(root), projectId)
      },
      bind: async (workId, binding: WorkMainControlBinding, expectedRevision: number) => {
        await this.ready()
        await this.workService!.bindMainControl({ workId, expectedRevision, ...binding }, binding.boundBy)
      },
    })
    // 预设作用域挂工具时复用宿主同一份服务，不新建 storage domain。
    internalRegistry.provide<TestWorkbench>('testWorkbench-service', this)
    // 首次初始化在后台启动；失败时丢弃缓存的 Promise，等下一次请求重新初始化（见 ready()）。
    void this.ready().catch(()=>{})
    ctx.effect(()=>()=>this.close())
    ctx.effect(async()=>{await this.ready();return registerTools(ctx,this,packageRoot,()=>this.snapshot().workspaceRoot)})
    this.scheduler=setTimeout(()=>{void this.scheduleTick()},1000)
  }
  private snapshot():RuntimeConfig{
    const workspaceRoot=this.config.workspaceRoot.get()
    this.assertToolWorkspaceScope(workspaceRoot)
    return {workspaceRoot:workspaceRoot.trim()?resolve(workspaceRoot):workspaceRoot,pythonExecutable:this.config.pythonExecutable.get(),runtimeRoot:join(packageRoot,'runtime')}
  }
  private assertToolWorkspaceScope(workspaceRoot:string):void {
    const scope=currentWorkbenchToolScope()
    if(scope&&!sameWorkbenchPath(scope.workspaceRoot,workspaceRoot))throw new Error('当前会话所属工作区已变化，拒绝工具调用')
  }
  /** 运行 Python 前唯一入口：显式覆盖优先，否则等待托管 Runtime 就绪并返回隔离解释器。 */
  private async pythonExecutable(signal?:AbortSignal):Promise<string>{
    const override=this.config.pythonExecutable.get().trim()
    if(override)return this.ctx.subprocess.resolveExecutable(override,undefined,signal)
    const status=await this.pythonRuntime.ensureReady(signal)
    if(!status.executable)throw new RuntimeNotReadyError(status)
    return status.executable
  }
  private async resolvePython(command:string):Promise<string>{
    return command.trim()?this.ctx.subprocess.resolveExecutable(command):this.pythonExecutable()
  }
  private async runtimeStatus():Promise<RuntimeStatus>{
    const override=this.config.pythonExecutable.get().trim()
    if(!override)return this.pythonRuntime.status()
    const base:RuntimeStatus={state:'ready',phase:'idle',version:packageVersion,platform:process.platform,arch:process.arch,retryable:false,diagnostics:[],managed:false,executable:override,lastCheckedAt:new Date().toISOString()}
    try{return {...base,executable:await this.ctx.subprocess.resolveExecutable(override)}}catch(error){
      return {...base,state:'failed',executable:undefined,error:error instanceof Error?error.message:String(error),errorCode:'RUNTIME_OVERRIDE_INVALID',retryable:false}
    }
  }
  private cacheScope(config:RuntimeConfig,projectId:string):string{return JSON.stringify([config.workspaceRoot,projectId])}
  /** Share one filesystem walk while a read burst starts; never memoize a completed walk. */
  private fingerprint(config:RuntimeConfig,projectId:string):Promise<string>{
    const key=JSON.stringify([config,projectId])
    const memo=this.fingerprints??=new Map()
    const running=memo.get(key)
    if(running)return running
    const value=projectFingerprint(config,projectId)
    memo.set(key,value)
    const settle=()=>{if(memo.get(key)===value)memo.delete(key)}
    value.then(settle,settle)
    return value
  }
  private invalidate(scope?:string):void{
    this.cache.invalidate(scope);this.fingerprints?.clear()
    if(scope)this.schedulePlans.delete(scope);else this.schedulePlans.clear()
    this.scheduleSoon()
  }
  /** Re-plan shortly after a configuration change; a scan never runs from here. */
  private scheduleSoon():void{
    if(this.closing||this.scheduleRunning)return
    if(this.scheduler)clearTimeout(this.scheduler)
    this.scheduler=setTimeout(()=>{void this.scheduleTick()},1000)
  }
  private scheduleDay(at=new Date()):string{return `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`}
  /** Wake for the next due scan, the day rollover, or a bounded re-check of the project list; never a fixed 30s poll. */
  private scheduleNextWake():void{
    if(this.closing)return
    if(this.scheduler)clearTimeout(this.scheduler)
    const now=Date.now()
    const midnight=new Date()
    midnight.setHours(0,0,0,0)
    const day=this.scheduleDay()
    let next=now+30*60_000
    for(const [scope,plan] of this.schedulePlans) {
      if(!plan.enabled)continue
      if(this.scheduledProjects.has(`${scope}:${day}`)){next=Math.min(next,midnight.getTime()+24*3600_000+60_000);continue}
      const due=midnight.getTime()+plan.minutes*60_000
      next=Math.min(next,due>now?due:Math.max(this.scheduleRetries.get(scope)??0,now+1000))
    }
    // Issues 自动同步同样参与唤醒时间：上次尝试 + 间隔，30 分钟兜底一次重新核对项目清单。
    const issuesWorkspace=workspaceIdentity(this.snapshot().workspaceRoot)
    for(const record of this.issues?.entries()??[]) {
      if(record.mode!=='auto'||record.workspaceRoot!==issuesWorkspace)continue
      const attempted=Date.parse(record.lastAttemptAt)
      const due=Number.isFinite(attempted)?attempted+record.intervalMinutes*60_000:now+1000
      next=Math.min(next,Math.max(due,now+1000))
    }
    this.scheduler=setTimeout(()=>{void this.scheduleTick()},Math.min(Math.max(next-now,1000),30*60_000))
  }
  private pruneScheduleHistory(day:string):void{
    for(const slot of this.scheduledProjects)if(!slot.endsWith(`:${day}`))this.scheduledProjects.delete(slot)
    for(const scope of this.scheduleRetries.keys())if(!this.schedulePlans.has(scope))this.scheduleRetries.delete(scope)
  }
  private validateWorkspace(workspaceRoot:string):RuntimeConfig {
    const config=this.snapshot()
    if(this.closing)throw new Error('Workbench is stopping')
    if(!config.workspaceRoot.trim()||workspaceIdentity(config.workspaceRoot)!==workspaceIdentity(workspaceRoot))throw new Error('工作区已切换，请刷新项目列表后重试（workspace changed）。')
    return config
  }
  private async registered(config:RuntimeConfig,projectId:string,origin=false):Promise<void> {
    if(!origin)this.validateWorkspace(config.workspaceRoot)
    const workspace=await this.query<WorkspaceView>('workspace',[],new AbortController().signal,config)
    if(!origin)this.validateWorkspace(config.workspaceRoot)
    const registered=workspace.projects.find(project=>project.id===projectId)
    if(!registered)throw new Error(`项目未登记（not registered）：${projectId}`)
    const scope=currentWorkbenchToolScope()
    if(scope&&!scope.projects.some(project=>project.id===projectId&&sameWorkbenchPath(project.projectRoot,registered.projectRoot)
      &&(!project.projectPath||sameWorkbenchPath(project.projectPath,registered.path))))throw new Error('当前会话项目登记根已变化')
  }
  private async projectOperation<T>(config:RuntimeConfig,projectId:string,operation:()=>Promise<T>,mode:boolean|'environment'|'mutation'|'execution'=false,origin=false):Promise<T> {
    this.projectOperations??=new ProjectOperations()
    return this.projectOperations.run(config.workspaceRoot,projectId,mode,async()=>{
      if((mode===true||mode==='environment'||mode==='mutation')&&this.manager?.isBusy(config.workspaceRoot,projectId))throw new Error('项目有正式运行任务（busy），请等待执行及进程清理完成后修改或移除。')
      await this.registered(config,projectId,origin)
      return operation()
    })
  }
  private observeTerminal(task:TaskView):TaskView {
    if(['completed','failed','cancelled','interrupted','orphaned'].includes(task.status) && !this.observedTerminalTasks.has(task.taskId)) {
      this.observedTerminalTasks.add(task.taskId)
      this.invalidate(this.cacheScope({...this.snapshot(),workspaceRoot:task.workspaceRoot},task.projectId))
      if(this.observedTerminalTasks.size>256)this.observedTerminalTasks.delete(this.observedTerminalTasks.values().next().value!)
    }
    return task
  }
  /** Promotion 编排只依赖 Host 能力，按需构造即可：测试夹具不跑 initialize 也能直接调用 Remote。 */
  private promotion():ArtifactPromotionService {
    this.artifactPromotion??=new ArtifactPromotionService({
      getWork:id=>this.workService!.get(id),
      getArtifact:(workId,artifactId)=>this.workService!.getArtifact(workId,artifactId),
      preparePromotion:(request,actor)=>this.workService!.prepareArtifactPromotion(request,actor),
      completePromotion:request=>this.workService!.completeArtifactPromotion(request),
      projectRegistered:async projectId=>(await this.workspace(new AbortController().signal)).projects.some(project=>project.id===projectId),
      createRequirementDraft:request=>this.requirementVersionCreateDraft(request as never),
      writeLedger:(kind,projectId,body)=>this.ledgerWrite(kind,projectId,body as never),
      indexUiBaseline:async(projectId,body)=>{
        const work=await this.workService!.get(String(body.workId ?? ''))
        const artifact=await this.workService!.getArtifact(String(body.workId ?? ''),String(body.artifactId ?? ''))
        if(!work || !artifact || artifact.latestVersion!==body.artifactVersion || artifact.revision!==body.artifactRevision)throw new Error('Accepted baseline changed before project indexing')
        const verified=await this.uiDesignService().verifyPromotionBaseline(work,artifact,projectId,body)
        return this.payload('ui-design-index',projectId,{...body,...verified} as never)
      },
    })
    return this.artifactPromotion
  }
  private async initialize():Promise<void> {
    // 重试时不要重复 open：storage domain 的 open 以 name 占位，第二次会抛 already open 并把真实初始化错误盖掉。
    this.domain??=await this.ctx.storageDomain.open(tasksDomain)
    this.workflowDomain??=await this.ctx.storageDomain.open(feedbackWorkflowDomain)
    const workflowTable=this.workflowDomain.table('workflows')
    this.workflows=new FeedbackWorkflows({entries:()=>workflowTable.entries(),put:(key,value)=>workflowTable.put(key,value)})
    this.issuesDomain??=await this.ctx.storageDomain.open(issuesSettingsDomain)
    this.compositionDomain??=await this.ctx.storageDomain.open(scenarioCompositionDomain)
    const compositionTable=this.compositionDomain.table('compositions')
    this.compositions=new ScenarioCompositionService(scenarioRegistry,{get:key=>compositionTable.get(key),put:(key,value)=>compositionTable.put(key,value)})
    this.workStorageDomain??=await this.ctx.storageDomain.open(workDomain)
    this.workService=new WorkService(new WorkRepository(this.workStorageDomain), undefined, async projectId => { const workspace = await this.workspace(new AbortController().signal); return workspace.projects.some(project => project.id === projectId) }, async () => internalRegistry.has('superagent-read') ? internalRegistry.require<RawSuperagent>('superagent-read').tickets() : [], async ({ actorId, projectId, action }) => {
      const workspace = await this.workspace(new AbortController().signal)
      if (!workspace.projects.some(project => project.id === projectId)) return false
      // The current host is a single-user workspace. Agent identities may read a linked Project,
      // but link/unlink remains a human-only operation until a durable multi-user ACL exists.
      return action === 'read' || actorId === 'user'
    }, async work => this.uiDesignService().verifyCompletionBaselines(work))
    this.promotion()
    this.uiDesign=new UiDesignService({
      workService:this.workService,
      projectRoot:async projectId=>{const view=await this.project(projectId,new AbortController().signal);return view.project.projectRoot},
    })
    const issueTable=this.issuesDomain.table('settings')
    this.issues=new IssuesSettingsManager({entries:()=>issueTable.entries(),put:(key,value)=>issueTable.put(key,value)})
    this.initRecordsDomain??=await this.ctx.storageDomain.open(initRecordsDomain)
    const initRecordTable=this.initRecordsDomain.table('records')
    this.initRecords=new InitRecords({
      entries:()=>initRecordTable.entries(),
      get:key=>initRecordTable.get(key),
      put:(key,value)=>initRecordTable.put(key,value),
    })
    await this.initRecords.reconcile(async record=>{
      try{
        const config=this.validateWorkspace(record.workspaceRoot)
        const status=await this.query<ProjectInitProgress>('project-init-status',['--input'],new AbortController().signal,config,{workspaceRoot:record.workspaceRoot,initId:record.initId})
        return status.inferredState||status.state
      }catch{return 'interrupted'}
    })
    const table=this.domain.table('tasks')
    const store:TaskStore={entries:()=>[...table.entries()].map(([,v])=>v),get:id=>table.get(id),put:task=>table.put(task.taskId,task)}
    this.manager=new TaskManager(store,spec=>this.ctx.subprocess.spawn(spec),()=>this.snapshot(),executable=>this.resolvePython(executable))
    await this.manager.ready
    await this.reconcileActiveWorkRuns()
    await this.reconcileWorkArchives()
  }
  /** Work 归档协议是「先写归档、再切热行」，崩溃只会留下重复或孤儿归档。
   *  启动时按 Work 粒度重压一遍并把明细记入日志，失败不阻断 Host 初始化。 */
  private async reconcileWorkArchives():Promise<void>{
    try{
      const result=await this.workService!.reconcileArchives()
      if(result.repaired.length||result.failed.length)this.ctx.logger?.warn?.(
        `Work 归档核对：检查 ${result.inspected} 个 Work，修复 ${result.repaired.length} 个，失败 ${result.failed.length} 个`,
        { repaired:result.repaired, failed:result.failed },
      )
    }catch{/* 归档核对失败不能拖住启动：下次启动会再核对一遍。 */}
  }
  /** 初始化任务账写入失败不阻断工程初始化；页面单独显示读取失败。 */
  private async writeInitRecord(initId:string,attempt:number,state:InitRecord['state'],extra:Partial<InitRecord>={}):Promise<void>{
    if(!this.initRecords||attempt<=0)return
    const now=new Date().toISOString()
    try{
      await this.initRecords.put({
        recordId:`${initId}:${attempt}`,initId,attempt,
        projectId:extra.projectId??'',projectName:extra.projectName??'',
        projectRoot:extra.projectRoot??'',workspaceRoot:extra.workspaceRoot??String(this.config.workspaceRoot),
        state,stage:extra.stage??'',startedAt:extra.startedAt??now,
        finishedAt:['completed','failed','cancelled','interrupted'].includes(state)?now:'',
        error:extra.error??'',sessionId:callerSessionId()??'',
      })
    }catch(error){console.error('[dev-workbench] init record write failed:',error)}
  }
  private async scenarioSources(projectId: string, kind: string) {
    const config = this.snapshot()
    const signal = new AbortController().signal
    if (kind === 'test_report') {
      const page = await this.query<HistoryPage>('history-page',['--project',projectId,'--offset','0','--limit','50'],signal,config)
      this.validateWorkspace(config.workspaceRoot)
      return page.items.filter(run => run.projectId === projectId).map(run => ({
        assetId: run.runId, title: [run.runId, run.env, run.suite].filter(Boolean).join(' · '),
      }))
    }
    const field = kind === 'requirement' ? 'requirements'
      : kind === 'proposal' ? 'proposals'
      : kind === 'defect' ? 'defects' : undefined
    if (!field) throw new Error('场景来源类型无效')
    const assets = await this.query<AssetView>('assets',['--project',projectId],signal,config)
    this.validateWorkspace(config.workspaceRoot)
    if (assets.projectId !== projectId) throw new Error('来源项目不匹配')
    const ids = new Set<string>()
    for (const row of assets[field]) {
      if (ids.has(row.id)) throw new Error('场景来源编号重复，请核对项目台账后重试。')
      ids.add(row.id)
    }
    return assets[field].map(row => ({
      assetId: row.id, title: row.title || row.id,
      ...(row.revision === undefined ? {} : { revision: String(row.revision) }),
    }))
  }

  private async scenarioSourceVersion(expectedWorkspace: string, source: NonNullable<WorkControlContext['scenarioSource']>) {
    const config = this.snapshot()
    if (workspaceIdentity(config.workspaceRoot) !== expectedWorkspace) throw new Error('来源所属工作区已变化')
    const signal = new AbortController().signal
    if (source.assetType === 'test_report') {
      const result = await this.query<{ fingerprint: string }>('report-fingerprint',['--project',source.projectId,'--run-id',source.assetId],signal,config)
      this.validateWorkspace(config.workspaceRoot)
      return result
    }
    const field = source.assetType === 'requirement' ? 'requirements'
      : source.assetType === 'proposal' ? 'proposals'
      : source.assetType === 'defect' ? 'defects' : undefined
    if (!field) return undefined
    const assets = await this.query<AssetView>('assets',['--project',source.projectId],signal,config)
    this.validateWorkspace(config.workspaceRoot)
    if (assets.projectId !== source.projectId) throw new Error('来源项目不匹配')
    const matches = assets[field].filter(item => item.id === source.assetId)
    if (matches.length > 1) throw new Error('场景来源编号重复，请核对项目台账后重试。')
    const row = matches[0]
    if (!row) return undefined
    return {
      ...(row.revision === undefined ? {} : { revision: String(row.revision) }),
      fingerprint: createHash('sha256').update(JSON.stringify(row)).digest('hex'),
    }
  }

  /** Read the Work context for the SuperAgent main control; never writes or infers a Project link. */
  private async workControlContext(workId:string):Promise<WorkControlContext|undefined>{
    await this.ready()
    const work=await this.workService!.get(workId)
    if(!work)return undefined
    const workspace=await this.workspace(new AbortController().signal)
    const projects:WorkControlContext['projects']=[]
    const missingProjectIds:string[]=[]
    for(const link of work.projectLinks){
      const project=workspace.projects.find(item=>item.id===link.projectId)
      if(project)projects.push({id:project.id,name:project.name,projectRoot:project.projectRoot,projectPath:project.path})
      else missingProjectIds.push(link.projectId)
    }
    const primaryLink=work.projectLinks.find(link=>link.isPrimary&&projects.some(project=>project.id===link.projectId))
      ??work.projectLinks.find(link=>projects.some(project=>project.id===link.projectId))
    const primaryProject=primaryLink?projects.find(project=>project.id===primaryLink.projectId):undefined
    const source=work.origin.kind==='project_asset'&&work.origin.sourceRef&&projects.some(project=>project.id===work.origin.sourceRef!.projectId)?work.origin.sourceRef:undefined
    const scenarioId=work.origin.kind==='scenario'?work.origin.entry:source?resolveScenarioHandoffTarget(source.assetType,work.origin.entry):undefined
    return {
      workId:work.workId,
      ...(scenarioId?{scenarioId,scenarioDescription:work.description}:{}),
      ...(source?{scenarioSource:{...source,revision:work.origin.sourceRevision}}:{}),
      title:work.title,
      goal:work.goal,
      status:work.status,
      revision:work.revision,
      archived:Boolean(work.archivedAt),
      workspaceRoot:primaryProject?.projectRoot||workspace.workspaceRoot,
      workbenchWorkspaceRoot:workspace.workspaceRoot,
      projectIds:projects.map(project=>project.id),
      projects,
      missingProjectIds,
      ...(primaryProject?{primaryProjectId:primaryProject.id}:{}),
    }
  }
  private async reconcileActiveWorkRuns():Promise<void>{
    const works=await this.workService!.listForRunRecovery()
    for(const work of works){
      for(const run of work.runs??[]){
        if(!['queued','starting','running'].includes(run.status))continue
        try{
          if(run.executorType==='test_engine'){
            const task=this.manager!.taskForWorkRun(run.runId)
            if(task){
              let pythonRun:RunView|undefined
              try{pythonRun=await this.pythonRunForTask(task)}catch{/* Task recovery remains authoritative if report lookup is temporarily unavailable. */}
              await this.syncWorkbenchRun(run,task,pythonRun)
            }else if(['starting','running'].includes(run.status)){
              const latest=await this.workService!.get(run.workId)
              const current=await this.workService!.getRun(run.workId,run.runId)
              if(latest&&current&&['starting','running'].includes(current.status))await this.workService!.updateRun({
                workId:run.workId,runId:run.runId,expectedWorkRevision:latest.revision,expectedRevision:current.revision,
                status:'interrupted',endedAt:new Date().toISOString(),effectivePass:false,
                errorSummary:'Persisted Workbench Task is missing after Host recovery',
                reason:'Host recovery could not find the Task referenced by this Run',
              },'system')
            }
          }else if(run.executorType==='agent'&&run.ticketId&&internalRegistry.has('superagent-execution')){
            const port=internalRegistry.require<SuperagentExecutionPort>('superagent-execution')
            await port.ready()
            const snapshot=port.ticketDetail(run.ticketId)
            if(snapshot)await this.syncSuperagentRun(run,snapshot)
          }
        }catch{/* Keep one failed recovery from blocking Host initialization or other Runs. */}
      }
    }
  }

  /** 宿主 storage domain 的 open() 会以 "domain ... is already open" 拒绝（并发激活/重载后的瞬时状态）。
   * 初始化失败不能把服务永久锁死：清掉缓存的 Promise，下一次请求重新初始化；对 already open 再就地重试一次。 */
  private ready():Promise<void>{
    if(this.initialization)return this.initialization
    const attempt=this.initializeWithRetry()
    this.initialization=attempt
    attempt.catch(()=>{if(this.initialization===attempt)this.initialization=undefined})
    return attempt
  }
  private async initializeWithRetry():Promise<void>{
    try { await this.initialize() }
    catch(error){
      // 第一次失败原因比后续 already open 更可信：先留痕，再判断是否可重试。
      console.error('[dev-workbench] initialize failed:', (error as Error)?.message ?? error)
      if(!/already open/i.test(String((error as Error)?.message??error)))throw error
      await new Promise(resolve=>setTimeout(resolve,250))
      await this.initialize()
    }
  }
  private async close():Promise<void> {
    this.closing=true
    this.pythonRuntime?.close()
    this.gitEnvironment?.dispose()
    if(this.scheduler)clearTimeout(this.scheduler)
    this.cache?.close()
    for(const controller of this.queries)controller.abort()
    const shutdowns=[
      (this.initialization??Promise.resolve()).then(()=>this.manager?.close()),
      Promise.all([...this.queryCompletions]).then(results=>{
        const errors=results.flatMap(result=>result.ok?[]:[result.error])
        if(errors.length)throw new AggregateError(errors,'Query process cleanup failed')
      }),
    ]
    const results=await Promise.allSettled(shutdowns)
    const errors=results.flatMap(result=>result.status==='rejected'?[result.reason]:[])
    if(errors.length)throw new AggregateError(errors,'Workbench shutdown incomplete')
    await this.workStorageDomain?.close()
    await this.workflowDomain?.close()
    await this.compositions?.drain()
    await this.compositionDomain?.close()
    await this.issuesDomain?.close()
    await this.domain?.close()
  }
  private async cachedQuery<T extends object>(action:string,args:string[],projectId:string,signal:AbortSignal,refresh=false):Promise<{value:T;cacheHit:boolean;revision:string}> {
    try {
      if(this.closing)throw new Error('Workbench is stopping')
      signal.throwIfAborted()
      const config=this.snapshot()
      if(currentWorkbenchToolScope())await this.registered(config,projectId)
      const fingerprint=await this.fingerprint(config,projectId)
      signal.throwIfAborted()
      const key=JSON.stringify([config,action,args])
      // 静态读只要输入指纹没变就可无限复用：fingerprint 已同时覆盖项目、runtime、workspace 清单与配置。
      // collect 与 env-health 依赖环境/服务，保留短 TTL，不能跟着静态读一起常驻。
      const result=await this.cache.read<T>(key,this.cacheScope(config,projectId),fingerprint,async sharedSignal=>{
        const value=await this.query<T>(action,args,sharedSignal,{...config})
        return action==='collect'?{...value,collectedAt:new Date().toISOString()}:value
      },signal,{refresh,cacheable:value=>!(value as {errors?:string[]}).errors?.length,...(action==='collect'?{}:action==='env-health'?{ttlMs:60_000}:{ttlMs:Number.POSITIVE_INFINITY})})
      return {...result,revision:fingerprint}
    }catch(error){throw errorOf(error)}
  }
  private stateRoot(workspaceRoot=this.snapshot().workspaceRoot):string {
    const identity=createHash('sha256').update(resolve(workspaceRoot)).digest('hex')
    return join(homedir(),'.dsh','dev-workbench','state',identity)
  }
  /** Git 管理页的操作记录只落动作、旧值、新值与结果；凭据已由服务层掩码。 */
  private appendGitEnvRecord(record:GitEnvOperationRecord):void {
    try {
      const dir=this.stateRoot()
      mkdirSync(dir,{recursive:true})
      appendFileSync(join(dir,'git-env-operations.jsonl'),`${JSON.stringify(record)}\n`,'utf8')
    } catch { /* 记录失败不影响检测与写入本身 */ }
  }
  private async query<T>(action:string,args:string[],signal:AbortSignal,config=this.snapshot(),input?:Record<string,unknown>):Promise<T> {
    if(this.closing)throw errorOf(new Error('Workbench is stopping'))
    const controller=new AbortController();this.queries.add(controller)
    let complete!:(result:QueryCleanupResult)=>void
    const completion=new Promise<QueryCleanupResult>(resolve=>{complete=resolve})
    this.queryCompletions.add(completion)
    const relay=()=>controller.abort(signal.reason);signal.addEventListener('abort',relay,{once:true});if(signal.aborted)relay()
    let handle
    try {
      config.pythonExecutable=config.pythonExecutable.trim()
        ? await this.ctx.subprocess.resolveExecutable(config.pythonExecutable,undefined,controller.signal)
        : await this.pythonExecutable(controller.signal)
      this.assertToolWorkspaceScope(config.workspaceRoot)
      if(currentWorkbenchToolScope())this.assertToolWorkspaceScope(this.config.workspaceRoot.get())
      const spec=command(config,action,args)
      const scope=currentWorkbenchToolScope()
      handle=this.ctx.subprocess.spawn({argv:[spec.executable,...spec.argv],cwd:spec.cwd,stdio:{stdin:input?{data:JSON.stringify(input)}:'ignore',stdout:{maxBytes:4*1024*1024},stderr:{maxBytes:128*1024}},graceMs:1500,signal:controller.signal,env:{PYTHONUTF8:'1',PYTHONUNBUFFERED:'1',TSTWB_STATE_DIR:this.stateRoot(config.workspaceRoot),TSTWB_TOOL_PROJECT_SCOPE:scope?JSON.stringify(scope):''}})
      const outcome=await handle.done;handle.terminate();if(!await handle.waitForExit())throw new Error('Query process cleanup incomplete')
      signal.throwIfAborted()
      const output=handle.collected.stdout!.readFrom(0)
      if(output.lossy)throw new Error('Runtime JSON exceeded the 4 MiB protocol limit')
      let result:T & {errors?:string[]}
      try{result=JSON.parse(output.text.trim())}catch(error){throw new Error(`Runtime returned invalid JSON: ${error instanceof Error?error.message:String(error)}\n${handle.collected.stderr!.readFrom(0).text}`)}
      if(outcome.exitCode!==0 && !['check','audit','collect'].includes(action))throw new Error(result.errors?.join('\n')||handle.collected.stderr!.readFrom(0).text||`${action} failed (${outcome.exitCode})`)
      return result
    }catch(error){throw errorOf(error)}finally {
      let cleanup:QueryCleanupResult={ok:true}
      try {
        if(handle){handle.terminate();if(!await handle.waitForExit())throw new Error('Query process cleanup incomplete')}
      }catch(error){cleanup={ok:false,error};throw errorOf(error)}finally {
        signal.removeEventListener('abort',relay);this.queries.delete(controller)
        // Preserve failed cleanup results so a later disposer cannot report success.
        if(cleanup.ok)this.queryCompletions.delete(completion)
        complete(cleanup)
      }
    }
  }
  private async scheduleTick():Promise<void> {
    if(this.closing||this.scheduleRunning)return
    this.scheduleRunning=true
    try {
      const config=this.snapshot()
      if(!config.workspaceRoot.trim())return
      const workspace=await this.query<WorkspaceView>('workspace',[],new AbortController().signal,config)
      const local=new Date()
      const day=this.scheduleDay(local)
      const now=local.getHours()*60+local.getMinutes()
      for(const project of workspace.projects) {
        const scope=this.cacheScope(config,project.id)
        // GitHub Issues 自动同步复用同一个 tick；失败只写 lastError，不在这里重排队列。
        try { await this.issuesAutoSync(config,project.id) } catch { /* 单个项目失败不影响其它项目的扫描调度 */ }
        let plan=this.schedulePlans.get(scope)
        // One `impact` read per project per day (or after a configuration change) supplies the schedule; it is not re-read on every wake.
        if(!plan||plan.day!==day) {
          const impact=await this.query<ImpactView>('impact',['--project',project.id,'--input'],new AbortController().signal,config,{})
          const [hour,minute]=impact.source.scheduleTime.split(':').map(Number)
          const valid=Number.isSafeInteger(hour)&&Number.isSafeInteger(minute)&&hour!>=0&&hour!<24&&minute!>=0&&minute!<60
          plan={enabled:impact.source.scheduleEnabled&&valid,minutes:valid?hour!*60+minute!:0,day}
          this.schedulePlans.set(scope,plan)
        }
        const slot=`${scope}:${day}`
        if(!plan.enabled||now<plan.minutes||this.scheduledProjects.has(slot)||this.scheduledAnalyses.has(scope))continue
        this.scheduledAnalyses.add(scope)
        try {
          const startedDay=this.scheduleDay(this.startedAt)
          const startedAtMinutes=this.startedAt.getHours()*60+this.startedAt.getMinutes()
          const delayed=startedDay===day&&startedAtMinutes>=plan.minutes
          // Scheduled writes obey the same project mutex as UI mutations.
          const result=await this.projectOperation(config,project.id,()=>this.query<ImpactView>('analyze-changes',['--project',project.id,'--input'],new AbortController().signal,config,{delayed}),'mutation')
          this.cache.invalidate(scope);this.fingerprints?.clear()
          if(result.lastError)this.scheduleRetries.set(scope,Date.now()+5*60_000)
          else {this.scheduleRetries.delete(scope);this.scheduledProjects.add(slot)}
        }finally{this.scheduledAnalyses.delete(scope)}
      }
      this.pruneScheduleHistory(day)
    }catch{/* Keep the next timer tick available for retry; status is persisted by the Python runtime. */}
    finally{this.scheduleRunning=false;this.scheduleNextWake()}
  }
  private async payload<T>(operation:string,projectId:string,payload:Record<string,unknown>,signal?:AbortSignal,mode:'mutation'|'environment'|false='mutation',config=this.snapshot(),origin=false,cleanup=false):Promise<T>{
    await this.ready()
    try{return await this.projectOperation(config,projectId,async()=>{
      const result=await this.query<T>(operation,['--project',projectId,'--input'],signal??new AbortController().signal,config,payload)
      this.invalidate(this.cacheScope(config,projectId))
      return result
    },cleanup?false:mode,origin)}catch(error){throw errorOf(error)}
  }
  private fileConfig(request:{workspaceRoot?:string}):RuntimeConfig{return request.workspaceRoot===undefined?this.snapshot():this.validateWorkspace(request.workspaceRoot)}
  private async uploadPayload<T>(operation:string,request:FileUploadRequest):Promise<T>{
    const origin=this.uploadOrigins?.get(request.uploadId)
    try {
      if(origin&&origin.projectId!==request.projectId)throw new Error('上传所属项目不匹配（project changed）。')
      if(origin&&request.workspaceRoot!==undefined&&workspaceIdentity(origin.config.workspaceRoot)!==workspaceIdentity(request.workspaceRoot))throw new Error('上传所属工作区不匹配（workspace changed）。')
      const config=origin?{...origin.config}:this.fileConfig(request)
      // Cleanup only needs the origin binding; it must stay possible while a formal run holds the project.
      const result=await this.payload<T>(operation,request.projectId,request as unknown as Record<string,unknown>,undefined,'mutation',config,!!origin,operation==='upload-cancel')
      if(operation==='upload-finish'||operation==='upload-cancel')this.uploadOrigins?.delete(request.uploadId)
      return result
    }catch(error){throw errorOf(error)}
  }
  @Remote('files')
  async files(projectId:string,workspaceRoot?:string,signal?:AbortSignal):Promise<FileView>{
    assertAgentRemoteCall('files',this.ctx)
    try{return await this.query('files',['--project',projectId],signal??new AbortController().signal,this.fileConfig({workspaceRoot}))}catch(error){throw errorOf(error)}}
  @Remote('beginFileUpload')
  async beginFileUpload(request:FileUploadBeginRequest):Promise<FileUploadSession>{
    assertAgentRemoteCall('beginFileUpload',this.ctx)
    try {
      const config=this.fileConfig(request)
      const session=await this.payload<FileUploadSession>('upload-begin',request.projectId,request as unknown as Record<string,unknown>,undefined,'mutation',config)
      this.uploadOrigins??=new Map();this.uploadOrigins.set(session.uploadId,{config:{...config},projectId:request.projectId})
      return session
    }catch(error){throw errorOf(error)}
  }
  @Remote('uploadFileChunk')
  async uploadFileChunk(request:FileUploadChunkRequest):Promise<FileUploadSession>{
    assertAgentRemoteCall('uploadFileChunk',this.ctx)
    return this.uploadPayload('upload-chunk',request)}
  @Remote('finishFileUpload')
  async finishFileUpload(request:FileUploadRequest):Promise<FileView>{
    assertAgentRemoteCall('finishFileUpload',this.ctx)
    return this.uploadPayload('upload-finish',request)}
  @Remote('cancelFileUpload')
  async cancelFileUpload(request:FileUploadRequest):Promise<FileView>{
    assertAgentRemoteCall('cancelFileUpload',this.ctx)
    return this.uploadPayload('upload-cancel',request)}
  @Remote('readFile')
  async readFile(request:FileReadRequest,signal:AbortSignal):Promise<FileChunk>{
    assertAgentRemoteCall('readFile',this.ctx)
    try{return await this.query('file-chunk',['--project',request.projectId,'--input'],signal,this.fileConfig(request),request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}}
  @Remote('deleteFile')
  async deleteFile(request:FileDeleteRequest):Promise<FileView>{
    assertAgentRemoteCall('deleteFile',this.ctx)
    try{return await this.payload('delete-file',request.projectId,request as unknown as Record<string,unknown>,undefined,'mutation',this.fileConfig(request))}catch(error){throw errorOf(error)}}
  @Remote('environments')
  async environments(projectId:string,workspaceRoot?:string,signal?:AbortSignal):Promise<EnvironmentView>{
    assertAgentRemoteCall('environments',this.ctx)
    try{return await this.query('environments',['--project',projectId],signal??new AbortController().signal,this.fileConfig({workspaceRoot}))}catch(error){throw errorOf(error)}}
  @Remote('environmentDocument')
  async environmentDocument(projectId:string,id:string,workspaceRoot?:string,signal?:AbortSignal):Promise<EnvironmentDocument>{
    assertAgentRemoteCall('environmentDocument',this.ctx)
    try{return await this.query('environment-document',['--project',projectId,'--input'],signal??new AbortController().signal,this.fileConfig({workspaceRoot}),{id})}catch(error){throw errorOf(error)}}
  @Remote('environmentOperation')
  async environmentOperation(request:EnvironmentWrite):Promise<EnvironmentView>{
    assertAgentRemoteCall('environmentOperation',this.ctx)
    try{return await this.payload('environment-operation',request.projectId,request as unknown as Record<string,unknown>,undefined,'environment',this.fileConfig(request))}catch(error){throw errorOf(error)}}
  @Remote('environmentHealth')
  async environmentHealth(projectId:string,env:string,refresh:boolean,signal:AbortSignal):Promise<EnvironmentHealth>{
    assertAgentRemoteCall('environmentHealth',this.ctx)
    try {
      const config=this.snapshot()
      const load=()=>this.cachedQuery<EnvironmentHealth>('env-health',['--project',projectId,'--env',env],projectId,signal,refresh)
      return (await this.projectOperation(config,projectId,load,'execution')).value
    } catch(error) { throw errorOf(error) }
  }
  private async projectMutation(action:string,request:{workspaceRoot:string}):Promise<WorkspaceView>{
    try {const config=this.validateWorkspace(request.workspaceRoot);return await this.query(action,['--input'],new AbortController().signal,config,request as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('createProject')
  async createProject(request:ProjectCreateRequest):Promise<WorkspaceView>{
    assertAgentRemoteCall('createProject',this.ctx)
    // 默认项目目录以 DEV_WORKSPACE.yaml 为唯一真相源；请求体里的 projectsRoot 只是单次调用的显式覆盖。
    return this.projectMutation('create-project',request)
  }
  /** Composition is business intent, not an execution authorization or a runtime mutation. */
  private async assertCompositionScope(workspaceRoot:string,projectId:string):Promise<void>{
    this.validateWorkspace(workspaceRoot)
    const view=await this.workspace(new AbortController().signal)
    this.validateWorkspace(workspaceRoot)
    if(!view.configured)throw new Error('请先配置工作区。')
    if(projectId&&!view.projects.some(project=>project.id===projectId))throw new Error('项目未登记（not registered）：'+projectId)
  }
  @Remote('getScenarioComposition')
  async getScenarioComposition(request:ScenarioCompositionRequest):Promise<ScenarioCompositionView>{
    assertAgentRemoteCall('getScenarioComposition',this.ctx)
    if(callerSessionId())throw new Error('Only a human can access this configuration Remote')
    await this.ready()
    const config=this.validateWorkspace(request.workspaceRoot)
    const projectId=request.projectId??''
    await this.assertCompositionScope(config.workspaceRoot,projectId)
    return this.compositions!.read(workspaceIdentity(config.workspaceRoot),projectId)
  }
  @Remote('saveScenarioComposition')
  async saveScenarioComposition(request:ScenarioCompositionWrite):Promise<ScenarioCompositionView>{
    assertAgentRemoteCall('saveScenarioComposition',this.ctx)
    if(callerSessionId())throw new Error('Only a human can change scenario composition')
    await this.ready()
    const config=this.validateWorkspace(request.workspaceRoot)
    const projectId=request.projectId??''
    const input={...request,workspaceRoot:workspaceIdentity(config.workspaceRoot)}
    const save=()=>this.compositions!.write(input,()=>this.assertCompositionScope(config.workspaceRoot,projectId))
    return projectId?this.projectOperation(config,projectId,save):save()
  }
  @Remote('updateWorkspaceConfig')
  async updateWorkspaceConfig(request:WorkspaceConfigWrite):Promise<WorkspaceView>{
    assertAgentRemoteCall('updateWorkspaceConfig',this.ctx)
    await this.ready()
    try{
      this.validateWorkspace(request.workspaceRoot)
      const result=await this.projectMutation('update-workspace-config',request)
      this.invalidate()
      return result
    }catch(error){throw errorOf(error)}
  }
  @Remote('previewProject')
  async previewProject(request:ProjectPreviewRequest):Promise<ProjectPreview>{
    assertAgentRemoteCall('previewProject',this.ctx)
    try {const config=this.validateWorkspace(request.workspaceRoot);return await this.query('preview-project',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('registerProject')
  async registerProject(request:ProjectRegisterRequest):Promise<WorkspaceView>{
    assertAgentRemoteCall('registerProject',this.ctx)
    return this.projectMutation('register-project',request)}
  @Remote('removeProject')
  async removeProject(request:ProjectRemoveRequest):Promise<WorkspaceView>{
    assertAgentRemoteCall('removeProject',this.ctx)
    await this.ready()
    try {
      const config=this.validateWorkspace(request.workspaceRoot)
      return await this.projectOperation(config,request.projectId,async()=>{
        const result=await this.projectMutation('remove-project',request)
        const scope=this.cacheScope(config,request.projectId)
        this.invalidate(scope)
        for(const slot of this.scheduledProjects)if(slot.startsWith(`${scope}:`))this.scheduledProjects.delete(slot)
        return result
      },true)
    }catch(error){throw errorOf(error)}
  }
  @Remote('migrateProjects')
  async migrateProjects(request:ProjectMigrateRequest):Promise<ProjectMigrateResult>{
    assertAgentRemoteCall('migrateProjects',this.ctx)
    await this.ready()
    try {
      const config=this.validateWorkspace(request.workspaceRoot)
      const result=await this.query<ProjectMigrateResult>('migrate-projects',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)
      // 迁移改动了项目路径：清掉全部缓存快照，避免读到旧路径。
      this.invalidate()
      return result
    }catch(error){throw errorOf(error)}
  }
  @Remote('inspectProjectInit')
  async inspectProjectInit(request:ProjectInitInspectRequest):Promise<ProjectInitInspection>{
    assertAgentRemoteCall('inspectProjectInit',this.ctx)
    try{const config=this.validateWorkspace(request.workspaceRoot);return await this.query('project-init-inspect',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('prepareProjectInit')
  async prepareProjectInit(request:ProjectInitPrepareRequest):Promise<ProjectInitPrepareResult>{
    assertAgentRemoteCall('prepareProjectInit',this.ctx)
    try{
      const config=this.validateWorkspace(request.workspaceRoot)
      const result=await this.query<ProjectInitPrepareResult>('project-init-prepare',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)
      return result
    }catch(error){throw errorOf(error)}
  }
  @Remote('executeProjectInit')
  async executeProjectInit(request:ProjectInitExecuteRequest):Promise<ProjectInitResult>{
    assertAgentRemoteCall('executeProjectInit',this.ctx)
    await this.ready()
    try{
      const config=this.validateWorkspace(request.workspaceRoot)
      const result=await this.query<ProjectInitResult>('project-init-execute',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)
      // 登记成功后项目列表变化：清掉缓存快照，避免读到旧项目清单。
      this.invalidate()
      await this.writeInitRecord(result.initId,result.attempt??0,result.state==='completed'?'completed':'failed',{projectId:result.projectId,projectName:result.projectName,projectRoot:result.projectRoot,workspaceRoot:request.workspaceRoot,error:(result.errors||[])[0]??''})
      return result
    }catch(error){
      try{
        const config=this.validateWorkspace(request.workspaceRoot)
        const status=await this.query<ProjectInitProgress>('project-init-status',['--input'],new AbortController().signal,config,{workspaceRoot:request.workspaceRoot,initId:request.initId})
        // A rejected request can leave the previous completed attempt unchanged; do not overwrite it.
        const reported = status.inferredState || status.state
        if(reported==='failed'||reported==='cancelled'||reported==='interrupted') await this.writeInitRecord(status.initId,status.attempt??0,reported,{workspaceRoot:request.workspaceRoot,stage:status.stage,error:status.error})
      }catch{}
      throw errorOf(error)
    }
  }
  @Remote('getProjectInitStatus')
  async getProjectInitStatus(request:ProjectInitStatusRequest):Promise<ProjectInitProgress>{
    assertAgentRemoteCall('getProjectInitStatus',this.ctx)
    try{const config=this.validateWorkspace(request.workspaceRoot);return await this.query('project-init-status',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('cancelProjectInit')
  async cancelProjectInit(request:ProjectInitCancelRequest):Promise<ProjectInitProgress>{
    assertAgentRemoteCall('cancelProjectInit',this.ctx)
    try{
      const config=this.validateWorkspace(request.workspaceRoot)
      const status=await this.query<ProjectInitProgress>('project-init-cancel',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)
      await this.writeInitRecord(status.initId,status.attempt??0,status.state==='cancelled'?'cancelled':status.state==='interrupted'?'interrupted':'running',{workspaceRoot:request.workspaceRoot,stage:status.stage,error:status.error})
      return status
    }catch(error){throw errorOf(error)}
  }
  @Remote('projectInitRecovery')
  async projectInitRecovery(request:ProjectInitStatusRequest):Promise<ProjectInitRecovery>{
    assertAgentRemoteCall('projectInitRecovery',this.ctx)
    try{const config=this.validateWorkspace(request.workspaceRoot);return await this.query('project-init-recovery',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('resolveProjectInitRecovery')
  async resolveProjectInitRecovery(request:{workspaceRoot:string;initId:string;action:'adopt'|'cleanup'|'preserve'}):Promise<ProjectInitRecovery>{
    assertAgentRemoteCall('resolveProjectInitRecovery',this.ctx)
    await this.ready()
    try{
      const config=this.validateWorkspace(request.workspaceRoot)
      await this.query('project-init-resolve',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)
      this.invalidate()
      return await this.query('project-init-recovery',['--input'],new AbortController().signal,config,{workspaceRoot:request.workspaceRoot,initId:request.initId})
    }catch(error){throw errorOf(error)}
  }
  @Remote('listGithubRepositories')
  async listGithubRepositories(request:{limit?:number}):Promise<GithubRepositoryList>{
    assertAgentRemoteCall('listGithubRepositories',this.ctx)
    return this.githubRepositories.list(request?.limit ?? 100)
  }
  @Remote('inspectGithubRepository')
  async inspectGithubRepository(request:{repository:string}):Promise<GithubRepository>{
    assertAgentRemoteCall('inspectGithubRepository',this.ctx)
    return this.githubRepositories.inspect(request.repository)
  }
  @Remote('projectGitStatus')
  async projectGitStatus(projectId:string,signal:AbortSignal):Promise<ProjectGitTopologyView>{
    assertAgentRemoteCall('projectGitStatus',this.ctx)
    return this.query('project-git',['--project',projectId,'--input'],signal,this.snapshot(),{action:'status'})
  }
  /** 本机 Git/GitHub 环境检测：页面专用，不走项目 CLI，也不依赖项目登记。 */
  @Remote('gitEnvCheck')
  async gitEnvCheck(refresh:boolean):Promise<GitEnvSnapshot>{
    assertAgentRemoteCall('gitEnvCheck',this.ctx)
    try{return await this.gitEnvironment.check(refresh===true)}catch(error){throw errorOf(error)}
  }
  @Remote('gitEnvLogin')
  async gitEnvLogin(action:'start'|'status'|'cancel'):Promise<GitEnvLoginState>{
    assertAgentRemoteCall('gitEnvLogin',this.ctx)
    try{return await this.gitEnvironment.login(action)}catch(error){throw errorOf(error)}
  }
  @Remote('gitEnvRepositories')
  async gitEnvRepositories(request:{limit?:number}):Promise<GitEnvRepositoryList>{
    assertAgentRemoteCall('gitEnvRepositories',this.ctx)
    try{return await this.gitEnvironment.repositories(request?.limit??100)}catch(error){throw errorOf(error)}
  }
  @Remote('gitEnvProxy')
  async gitEnvProxy(request:GitEnvProxyRequest):Promise<GitEnvProxyResult>{
    assertAgentRemoteCall('gitEnvProxy',this.ctx)
    try{return await this.gitEnvironment.proxy(request)}catch(error){throw errorOf(error)}
  }
  @Remote('projectGitInit')
  async projectGitInit(request:{projectId:string;target:'root'|'code'|'workspace'}):Promise<ProjectGitTopologyView>{
    assertAgentRemoteCall('projectGitInit',this.ctx)
    return this.payload('project-git',request.projectId,{action:'init',target:request.target})
  }
  @Remote('projectGitSetRemote')
  async projectGitSetRemote(request:{projectId:string;target:'root'|'code'|'workspace';remoteUrl:string}):Promise<ProjectGitTopologyView>{
    assertAgentRemoteCall('projectGitSetRemote',this.ctx)
    return this.payload('project-git',request.projectId,{action:'set-remote',target:request.target,remoteUrl:request.remoteUrl})
  }
  @Remote('projectInitRecords')
  async projectInitRecords():Promise<ProjectInitRecord[]>{
    assertAgentRemoteCall('projectInitRecords',this.ctx)
    await this.ready();return this.initRecords?.list() ?? []}
  @Remote('overview')
  async overview(request:{projectIds:string[]},signal:AbortSignal):Promise<OverviewView>{
    assertAgentRemoteCall('overview',this.ctx)
    return this.query('overview',['--input'],signal,this.snapshot(),{projectIds:request.projectIds})}
  @Remote('cockpit')
  async cockpit(signal:AbortSignal):Promise<CockpitView>{
    assertAgentRemoteCall('cockpit',this.ctx)
    return this.query('cockpit',[],signal,this.snapshot())}
  @Remote('automation')
  async automation(projectId:string,signal:AbortSignal):Promise<AutomationView>{
    assertAgentRemoteCall('automation',this.ctx)
    return this.query('automation',['--project',projectId],signal)}
  @Remote('saveAutomation')
  async saveAutomation(request:AutomationWrite):Promise<AutomationView>{
    assertAgentRemoteCall('saveAutomation',this.ctx)
    return this.payload('save-automation',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('importOpenApi')
  async importOpenApi(request:OpenApiRequest):Promise<OpenApiPreview>{
    assertAgentRemoteCall('importOpenApi',this.ctx)
    return this.payload('import-openapi',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('impact')
  async impact(projectId:string,signal:AbortSignal):Promise<ImpactView>{
    assertAgentRemoteCall('impact',this.ctx)
    return this.query('impact',['--project',projectId,'--input'],signal,this.snapshot(),{})}
  @Remote('configureSource')
  async configureSource(request:ProjectWrite):Promise<ImpactView>{
    assertAgentRemoteCall('configureSource',this.ctx)
    return this.payload('configure-source',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('analyzeChanges')
  async analyzeChanges(request:AnalysisRequest,signal:AbortSignal):Promise<ImpactView>{
    assertAgentRemoteCall('analyzeChanges',this.ctx)
    return this.payload('analyze-changes',request.projectId,request as unknown as Record<string,unknown>,signal)}
  @Remote('saveImpactSuggestions')
  async saveImpactSuggestions(request:SuggestionWrite):Promise<ImpactView>{
    assertAgentRemoteCall('saveImpactSuggestions',this.ctx)
    return this.payload('impact-suggestions',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('saveVersionPlan')
  async saveVersionPlan(request:ProjectWrite):Promise<ImpactView>{
    assertAgentRemoteCall('saveVersionPlan',this.ctx)
    return this.payload('version-plan',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('setRepositoryCredential')
  async setRepositoryCredential(request:CredentialWrite):Promise<CredentialView>{
    assertAgentRemoteCall('setRepositoryCredential',this.ctx)
    return this.payload('credential-set',request.projectId,{remoteUrl:request.remoteUrl,username:request.username,token:request.token})}
  @Remote('repositoryCredential')
  async repositoryCredential(projectId:string,signal:AbortSignal):Promise<CredentialView>{
    assertAgentRemoteCall('repositoryCredential',this.ctx)
    return this.query('credential',['--project',projectId,'--input'],signal,this.snapshot(),{})}
  @Remote('reviewSnapshot')
  async reviewSnapshot(request:ReviewRequest,signal:AbortSignal):Promise<ReviewSnapshot>{
    assertAgentRemoteCall('reviewSnapshot',this.ctx)
    return this.query('review-snapshot',['--project',request.projectId,'--input'],signal,this.snapshot(),{requirementId:request.requirementId})}
  @Remote('reviewStatus')
  async reviewStatus(request:ReviewRequest,signal:AbortSignal):Promise<ReviewStatus>{
    assertAgentRemoteCall('reviewStatus',this.ctx)
    return this.query('review-status',['--project',request.projectId,'--input'],signal,this.snapshot(),{requirementId:request.requirementId})}
  @Remote('confirmProductDocument')
  async confirmProductDocument(request:ConfirmProductDocumentRequest):Promise<ReviewStatus>{
    assertAgentRemoteCall('confirmProductDocument',this.ctx)
    return this.payload('confirm-product-document',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('productDocReview')
  async productDocReview(request:ProductDocReviewRequest):Promise<ProductDocReviewResult>{
    assertAgentRemoteCall('productDocReview',this.ctx)
    return this.payload('product-doc-review',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('productDocCommit')
  async productDocCommit(request:ProductDocCommitRequest):Promise<ProductDocCommitResult>{
    assertAgentRemoteCall('productDocCommit',this.ctx)
    return this.payload('product-doc-commit',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('pushBranch')
  async pushBranch(request:PushBranchRequest):Promise<PushBranchResult>{
    assertAgentRemoteCall('pushBranch',this.ctx)
    return this.payload('push-branch',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('createPr')
  async createPr(request:CreatePrRequest):Promise<CreatePrResult>{
    assertAgentRemoteCall('createPr',this.ctx)
    return this.payload('create-pr',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('prStatus')
  async prStatus(request:PrStatusRequest):Promise<PrStatusResult>{
    assertAgentRemoteCall('prStatus',this.ctx)
    return this.query('pr-status',['--project',request.projectId,'--input'],new AbortController().signal,this.snapshot(),{projectId:request.projectId})}
  @Remote('prMerge')
  async prMerge(request:PrMergeRequest):Promise<PrMergeResult>{
    assertAgentRemoteCall('prMerge',this.ctx)
    return this.payload('pr-merge',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('syncBaseline')
  async syncBaseline(request:SyncBaselineRequest):Promise<SyncBaselineResult>{
    assertAgentRemoteCall('syncBaseline',this.ctx)
    return this.payload('sync-baseline',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('reviewFunctionalCases')
  async reviewFunctionalCases(request:FunctionalReviewRequest):Promise<AssetView>{
    assertAgentRemoteCall('reviewFunctionalCases',this.ctx)
    return this.payload('functional-review',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('engines')
  async engines(signal:AbortSignal):Promise<EngineCapability[]>{
    assertAgentRemoteCall('engines',this.ctx)
    return this.query('engines',[],signal)}
  /** Internal read adapter used by SuperAgent; not a second public write surface. */
  async capabilityCatalog(signal:AbortSignal):Promise<CapabilityView[]> {
    await this.ready()
    const [engines, tools] = await Promise.all([
      this.engines(signal),
      workbenchToolCapabilities(packageRoot),
    ])
    return capabilityCatalogOf({ tools, engines })
  }
  @Remote('createWork')
  async createWork(request:WorkCreateRequest):Promise<WorkCreateResult>{
    assertAgentRemoteCall('createWork',this.ctx)
    try{await this.ready();return await this.workService!.create(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('getWork')
  async getWork(workId:string):Promise<Work|null>{
    assertAgentRemoteCall('getWork',this.ctx)
    try{await this.ready();return await this.workService!.get(workId)}catch(error){throw errorOf(error)}
  }
  @Remote('listWorks')
  async listWorks(request:WorkListRequest):Promise<Work[]>{
    assertAgentRemoteCall('listWorks',this.ctx)
    try{await this.ready();return await this.workService!.list(request)}catch(error){throw errorOf(error)}
  }
  @Remote('listWorkPage')
  async listWorkPage(request:WorkPageRequest):Promise<WorkPage>{
    assertAgentRemoteCall('listWorkPage',this.ctx)
    try{await this.ready();return await this.workService!.listPage(request,callerSessionId()??'user')}catch(error){throw errorOf(error)}
  }
  @Remote('updateWork')
  async updateWork(request:WorkUpdateRequest):Promise<Work>{
    assertAgentRemoteCall('updateWork',this.ctx)
    try{await this.ready();return await this.workService!.update(request)}catch(error){throw errorOf(error)}
  }
  @Remote('transitionWork')
  async transitionWork(request:WorkTransitionRequest):Promise<Work>{
    assertAgentRemoteCall('transitionWork',this.ctx)
    try{await this.ready();return await this.workService!.transition(request, 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('archiveWork')
  async archiveWork(request:WorkArchiveRequest):Promise<Work>{
    assertAgentRemoteCall('archiveWork',this.ctx)
    try{await this.ready();return await this.workService!.archive(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('restoreWork')
  async restoreWork(request:WorkRestoreRequest):Promise<Work>{
    assertAgentRemoteCall('restoreWork',this.ctx)
    try{await this.ready();return await this.workService!.restore(request)}catch(error){throw errorOf(error)}
  }
  @Remote('deleteWork')
  async deleteWork(request:WorkDeleteRequest):Promise<WorkDeleteResult>{
    assertAgentRemoteCall('deleteWork',this.ctx)
    try{await this.ready();return await this.workService!.delete(request)}catch(error){throw errorOf(error)}
  }
  @Remote('linkWorkProject')
  async linkWorkProject(request:WorkProjectLinkCreateRequest):Promise<Work>{
    assertAgentRemoteCall('linkWorkProject',this.ctx)
    try{await this.ready();return await this.workService!.linkProject(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('unlinkWorkProject')
  async unlinkWorkProject(request:WorkProjectUnlinkRequest):Promise<Work>{
    assertAgentRemoteCall('unlinkWorkProject',this.ctx)
    try{await this.ready();return await this.workService!.unlinkProject(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('listProjectWorks')
  async listProjectWorks(request:ProjectWorksListRequest):Promise<Work[]>{
    assertAgentRemoteCall('listProjectWorks',this.ctx)
    try{await this.ready();return await this.workService!.listProjectWorks(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }

  private async syncSuperagentRun(run: Run, snapshot: LegacySuperagentExecutionSnapshot): Promise<Run> {
    const projection = projectSuperagentRun(run, snapshot)
    let current = run
    const basePatch = {
      ...(projection.assignmentId && projection.assignmentId !== current.assignmentId ? { assignmentId: projection.assignmentId } : {}),
      ...(projection.sessionId && projection.sessionId !== current.sessionId ? { sessionId: projection.sessionId } : {}),
      ...(!current.startedAt && projection.startedAt ? { startedAt: projection.startedAt } : {}),
      ...(projection.errorSummary && projection.errorSummary !== current.errorSummary ? { errorSummary: projection.errorSummary } : {}),
    }
    const target = projection.targetStatus
    const statuses: Run['status'][] = []
    if (target && target !== current.status) {
      if (current.status === 'queued' && ['running', 'succeeded', 'failed', 'timed_out', 'interrupted'].includes(target)) statuses.push('starting')
      if ((current.status === 'queued' || current.status === 'starting') && target === 'succeeded') statuses.push('running')
      statuses.push(target)
    }
    let patchPending = Object.keys(basePatch).length > 0
    for (const status of statuses) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while syncing SuperAgent Run')
      const terminal = ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(status)
      const updated = await this.workService!.updateRun({
        workId: current.workId,
        runId: current.runId,
        expectedWorkRevision: work.revision,
        expectedRevision: current.revision,
        ...(patchPending ? basePatch : {}),
        status,
        ...(terminal && !current.endedAt && projection.endedAt ? { endedAt: projection.endedAt } : {}),
        reason: '同步 SuperAgent Assignment / Session 状态：' + status,
      }, callerSessionId() ?? 'user')
      current = updated
      patchPending = false
    }
    if (patchPending) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while syncing SuperAgent Run')
      current = await this.workService!.updateRun({
        workId: current.workId, runId: current.runId,
        expectedWorkRevision: work.revision, expectedRevision: current.revision,
        ...basePatch, reason: '补充 SuperAgent Assignment / Session 来源引用',
      }, callerSessionId() ?? 'user')
    }
    if (projection.evidence.length > 0) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while appending SuperAgent evidence')
      current = await this.workService!.appendRunEvidence({
        workId: current.workId, runId: current.runId,
        expectedWorkRevision: work.revision, expectedRevision: current.revision,
        evidence: projection.evidence,
      })
    }
    return current
  }

  private async rejectQueuedContextRun(workId: string, runId: string, reason: string): Promise<void> {
    const work = await this.workService!.get(workId)
    const run = await this.workService!.getRun(workId, runId)
    if (!work || !run || run.status !== 'queued') return
    await this.workService!.updateRun({
      workId, runId, expectedWorkRevision: work.revision, expectedRevision: run.revision,
      status: 'rejected', errorSummary: reason.slice(0, 5000),
      reason: 'Context Manifest 装配失败，拒绝执行',
    }, callerSessionId() ?? 'user')
  }

  /** Recheck the authority boundary before a confirmed or replayed Run is dispatched. */
  private async assertRunContextAccess(work: Work, run: Run): Promise<void> {
    const manifest = run.contextManifest
    if (!manifest) throw new Error('Run has no Context Manifest')
    if (manifest.workId !== work.workId || manifest.runId !== run.runId || manifest.stepId !== run.stepId) {
      throw new Error('Context Manifest scope no longer matches the Work Run')
    }
    if (manifest.items.some(item => item.permissionDecision !== 'allowed')) {
      throw new Error('Context Manifest contains a source without confirmed access')
    }
    const step = work.steps.find(item => item.stepId === run.stepId)
    const plan = step ? work.plans.find(item => item.planId === step.planId) : undefined
    if (!step || !plan || plan.status !== 'active' || work.activePlanId !== plan.planId) {
      throw new Error('Context Manifest Step no longer belongs to the active Plan')
    }
    const planSource = manifest.items.find(item => item.itemType === 'plan')
    const stepSource = manifest.items.find(item => item.itemType === 'step')
    if (!planSource || planSource.sourceRevision !== String(plan.revision) ||
      !stepSource || stepSource.sourceRevision !== String(step.revision)) {
      throw new Error('Plan or Step changed after the Context Manifest was assembled; create a new Run')
    }
    const projectSource = manifest.items.find(item => item.itemType === 'project')
    const projectLocators = manifest.items.filter(item => item.sourceLocator.startsWith('project://'))
    if (projectLocators.length > 0 && !projectSource) {
      throw new Error('Project Context source has no matching Project access record')
    }
    if (projectSource) {
      const projectId = projectSource.sourceId
      if (!work.projectLinks.some(link => link.projectId === projectId)) {
        throw new Error('Project is no longer linked to this Work')
      }
      if (projectLocators.some(item =>
        item.sourceLocator !== `project://${projectId}` && !item.sourceLocator.startsWith(`project://${projectId}/`))) {
        throw new Error('Context Manifest contains a source from a different Project')
      }
      // This read rechecks current workspace registration and access after stale confirmation.
      await this.projectContext({
        projectId, includeProject: true, includeAssets: false, documentPaths: [],
      }, new AbortController().signal)
    }
  }

  private async attachRunContextManifest(input: {
    workId: string
    runId: string
    projectId?: string
    ticketSnapshot?: LegacySuperagentExecutionSnapshot
    testRequest?: TestRunStartRequest['testRequest']
    environment?: { id: string; name?: string; revision?: string }
  }): Promise<Run> {
    const work = await this.workService!.get(input.workId)
    if (!work) throw new Error('Work not found while assembling Context Manifest: ' + input.workId)
    let run = await this.workService!.getRun(input.workId, input.runId)
    if (!run) throw new Error('Run not found while assembling Context Manifest: ' + input.runId)
    const initialWorkRevision = work.revision
    const initialRunRevision = run.revision
    if (run.contextManifest) {
      if (run.contextManifest.state === 'blocked' && run.status === 'queued') {
        const currentWork = await this.workService!.get(input.workId)
        if (currentWork) return await this.workService!.updateRun({
          workId: input.workId, runId: input.runId,
          expectedWorkRevision: currentWork.revision, expectedRevision: run.revision,
          status: 'rejected', errorSummary: [...run.contextManifest.blockedReasons, ...run.contextManifest.missingRequired].join('；').slice(0, 5000),
          reason: '恢复 Context Manifest 阻断的 Run，拒绝执行',
        }, callerSessionId() ?? 'user')
      }
      await this.assertRunContextAccess(work, run)
      return run
    }
    if (!run.stepId) {
      await this.rejectQueuedContextRun(input.workId, input.runId, 'Context Manifest requires a Step-bound Run')
      throw new Error('Context Manifest requires a Step-bound Run')
    }
    const step = work.steps.find(item => item.stepId === run!.stepId)
    const plan = step ? work.plans.find(item => item.planId === step.planId) : undefined
    if (!step || !plan || plan.status !== 'active' || work.activePlanId !== plan.planId) {
      await this.rejectQueuedContextRun(input.workId, input.runId, 'Context Manifest requires the Run Step to belong to the active Plan')
      throw new Error('Context Manifest requires the Run Step to belong to the active Plan')
    }
    const linkedProjectIds = work.projectLinks.map(link => link.projectId)
    const preferredProjectId = input.projectId ?? work.origin.sourceRef?.projectId
    const projectId = preferredProjectId && linkedProjectIds.includes(preferredProjectId)
      ? preferredProjectId
      : work.projectLinks.find(link => link.isPrimary)?.projectId ?? linkedProjectIds[0]
    const documentPaths = [...new Set((step.inputRefs ?? []).flatMap(ref => {
      const separator = ref.indexOf(':')
      if (separator <= 0 || ref.slice(0, separator).trim() !== 'document') return []
      const path = ref.slice(separator + 1).trim()
      return path ? [path] : []
    }))]
    let projectContext: ProjectContextView | undefined
    let projectAccessError: string | undefined
    if (projectId) {
      try {
        projectContext = await this.projectContext({
          projectId, includeProject: true, includeAssets: true, documentPaths,
        }, new AbortController().signal)
      } catch (error) {
        projectAccessError = messageOf(error)
      }
    }
    let manifest: ReturnType<typeof buildContextManifest>
    try {
      manifest = buildContextManifest({
        work, plan, step, run, projectId, projectContext, projectAccessError,
        ticketSnapshot: input.ticketSnapshot, testRequest: input.testRequest,
        environment: input.environment,
      })
    } catch (error) {
      await this.rejectQueuedContextRun(input.workId, input.runId, 'Context Manifest 装配失败：' + messageOf(error))
      throw error
    }
    const latestWork = await this.workService!.get(input.workId)
    run = await this.workService!.getRun(input.workId, input.runId)
    if (!latestWork || !run) throw new Error('Work Run disappeared while attaching Context Manifest')
    if (run.contextManifest) {
      await this.assertRunContextAccess(latestWork, run)
      return run
    }
    if (latestWork.revision !== initialWorkRevision || run.revision !== initialRunRevision) {
      throw new Error('Work or Run changed while assembling Context Manifest; retry the execution request')
    }
    const attached = await this.workService!.updateRun({
      workId: input.workId, runId: input.runId,
      expectedWorkRevision: latestWork.revision, expectedRevision: run.revision,
      contextManifest: manifest, reason: '在执行派发前固定 Context Manifest 来源与权限快照',
    }, callerSessionId() ?? 'user')
    if (manifest.state === 'blocked') {
      const currentWork = await this.workService!.get(input.workId)
      const currentRun = await this.workService!.getRun(input.workId, input.runId)
      if (currentWork && currentRun?.status === 'queued') {
        await this.workService!.updateRun({
          workId: input.workId, runId: input.runId,
          expectedWorkRevision: currentWork.revision, expectedRevision: currentRun.revision,
          status: 'rejected',
          errorSummary: [...manifest.blockedReasons, ...manifest.missingRequired.map(item => '缺少必需上下文：' + item)].join('；').slice(0, 5000),
          reason: 'Context Manifest 存在未授权或缺失来源，拒绝执行',
        }, callerSessionId() ?? 'user')
      }
      throw new Error('Context Manifest 阻止执行：' + [...manifest.blockedReasons, ...manifest.missingRequired].join('；'))
    }
    return attached
  }

  @Remote('startWorkAgentRun')
  async startWorkAgentRun(request: AgentRunStartRequest): Promise<Run> {
    assertAgentRemoteCall('startWorkAgentRun',this.ctx)
    try {
      await this.ready()
      if (!internalRegistry.has('superagent-execution')) throw new Error('SuperAgent execution adapter is unavailable')
      const input = agentRunStartSchema.parse(request)
      const links = await this.workService!.listTicketLinks(input.workId, callerSessionId() ?? 'user')
      if (!links.some(link => link.ticketId === input.ticketId)) {
        throw new Error('任务单未通过已批准的来源关联绑定到该工作任务')
      }
      const port = internalRegistry.require<SuperagentExecutionPort>('superagent-execution')
      await port.ready()
      const before = port.ticketDetail(input.ticketId)
      if (!before) throw new Error('找不到 SuperAgent 任务单：' + input.ticketId)
      const created = await this.workService!.createRun({
        workId: input.workId, stepId: input.stepId, expectedWorkRevision: input.expectedWorkRevision,
        idempotencyKey: input.idempotencyKey, executorType: 'agent', ticketId: input.ticketId,
        ...(input.retryOfRunId ? { retryOfRunId: input.retryOfRunId, retryReason: input.retryReason, executionRequestHash: createHash('sha256').update(input.retryMode ?? 'resume').digest('hex') } : {}),
      }, callerSessionId() ?? 'user')
      if (created.replayed && created.run.status !== 'queued') {
        return await this.syncSuperagentRun(created.run, before)
      }
      if (created.replayed && input.retryOfRunId && !['BLOCKED', 'REVIEW'].includes(before.ticket.status)) {
        return await this.syncSuperagentRun(created.run, before)
      }
      if (created.replayed && !input.retryOfRunId && before.ticket.status !== 'READY') {
        return await this.syncSuperagentRun(created.run, before)
      }
      if (!created.replayed && !input.retryOfRunId && before.ticket.status !== 'READY') {
        const work = await this.workService!.get(input.workId)
        if (work) {
          await this.workService!.updateRun({
            workId: input.workId, runId: created.run.runId,
            expectedWorkRevision: work.revision, expectedRevision: created.run.revision,
            status: 'rejected', errorSummary: '任务单当前状态为 ' + before.ticket.status,
            reason: '任务单未处于就绪状态，拒绝启动 Agent 执行',
          }, callerSessionId() ?? 'user')
        }
        throw new Error('任务单必须处于就绪状态后才能由工作任务启动 Agent 执行')
      }
      const contextualRun = await this.attachRunContextManifest({
        workId: input.workId, runId: created.run.runId, ticketSnapshot: before,
      })
      if (contextualRun.contextManifest?.state !== 'ready') return contextualRun
      try {
        const snapshot = input.retryOfRunId ? await port.retryTicket(input.ticketId, input.retryMode ?? 'resume') : await port.startTicket(input.ticketId)
        return await this.syncSuperagentRun(created.run, snapshot)
      } catch (error) {
        const snapshotAfterFailure = port.ticketDetail(input.ticketId)
        const current = await this.workService!.getRun(input.workId, created.run.runId)
        if (snapshotAfterFailure && current && (
          !!snapshotAfterFailure.ticket.activeAssignmentId ||
          ['ASSIGNED', 'IN_PROGRESS', 'REVIEW'].includes(snapshotAfterFailure.ticket.status)
        )) {
          return await this.syncSuperagentRun(current, snapshotAfterFailure)
        }
        const work = await this.workService!.get(input.workId)
        if (work && current && current.status === 'queued') {
          await this.workService!.updateRun({
            workId: input.workId, runId: current.runId,
            expectedWorkRevision: work.revision, expectedRevision: current.revision,
            status: 'rejected', errorSummary: String(error),
            reason: 'SuperAgent 启动任务单失败',
          }, callerSessionId() ?? 'user')
        }
        throw error
      }
    } catch (error) { throw errorOf(error) }
  }

  @Remote('refreshWorkAgentRun')
  async refreshWorkAgentRun(workId: string, runId: string): Promise<Run> {
    assertAgentRemoteCall('refreshWorkAgentRun',this.ctx)
    try {
      await this.ready()
      if (!internalRegistry.has('superagent-execution')) throw new Error('SuperAgent execution adapter is unavailable')
      const run = await this.workService!.getRun(workId, runId)
      if (!run) throw new Error('Run not found: ' + runId)
      if (run.executorType !== 'agent' || !run.ticketId) throw new Error('该执行记录未关联 SuperAgent 任务单')
      const port = internalRegistry.require<SuperagentExecutionPort>('superagent-execution')
      await port.ready()
      const snapshot = port.ticketDetail(run.ticketId)
      if (!snapshot) throw new Error('找不到 SuperAgent 任务单：' + run.ticketId)
      return await this.syncSuperagentRun(run, snapshot)
    } catch (error) { throw errorOf(error) }
  }

  private async pythonRunForTask(task: TaskView): Promise<RunView | undefined> {
    if (!task.archiveComplete) return undefined
    const history = await this.history(task.projectId, new AbortController().signal)
    return history.find(item => item.runId === task.runId)
  }

  private async syncWorkbenchRun(run: Run, task: TaskView, pythonRun?: RunView): Promise<Run> {
    const projection = projectWorkbenchRun(run, task, pythonRun)
    let current = run
    const metrics = { ...current.metrics, ...projection.metrics }
    const patch = {
      ...(projection.taskId !== current.taskId ? { taskId: projection.taskId } : {}),
      ...(projection.pythonRunId !== current.pythonRunId ? { pythonRunId: projection.pythonRunId } : {}),
      ...(!current.startedAt && projection.startedAt ? { startedAt: projection.startedAt } : {}),
      ...(projection.exitCode !== undefined && projection.exitCode !== current.exitCode ? { exitCode: projection.exitCode } : {}),
      ...(projection.errorSummary && projection.errorSummary !== current.errorSummary ? { errorSummary: projection.errorSummary } : {}),
      ...(projection.effectivePass === false && current.effectivePass === undefined && (
        ['failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(projection.targetStatus ?? '')
        || projection.metrics.taskStatus === 'cleanup-failed'
      ) ? { effectivePass: false } : {}),
      ...(JSON.stringify(metrics) !== JSON.stringify(current.metrics) ? { metrics } : {}),
    }
    const target = projection.targetStatus
    const statuses: Run['status'][] = []
    if (target && target !== current.status) {
      if (current.status === 'queued' && ['running', 'succeeded', 'failed', 'timed_out', 'interrupted'].includes(target)) statuses.push('starting')
      if ((current.status === 'queued' || current.status === 'starting') && target === 'succeeded') statuses.push('running')
      statuses.push(target)
    }
    let patchPending = Object.keys(patch).length > 0
    for (const status of statuses) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while syncing Workbench Task')
      const terminal = ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(status)
      const finalPatch = terminal ? {
        ...(projection.endedAt && !current.endedAt ? { endedAt: projection.endedAt } : {}),
        ...(projection.archiveComplete && !current.archiveComplete ? { archiveComplete: true } : {}),
        ...(projection.effectivePass === true && current.effectivePass !== true ? { effectivePass: true } : {}),
        ...(projection.effectivePass === false && current.effectivePass === undefined ? { effectivePass: false } : {}),
      } : {}
      const updated = await this.workService!.updateRun({
        workId: current.workId, runId: current.runId,
        expectedWorkRevision: work.revision, expectedRevision: current.revision,
        ...(patchPending ? patch : {}),
        ...finalPatch,
        status,
        reason: '同步 Workbench Task / Python Runtime 状态：' + status,
      }, callerSessionId() ?? 'user')
      current = updated
      patchPending = false
    }
    if (patchPending || (projection.archiveComplete && !current.archiveComplete) || (projection.effectivePass === true && current.effectivePass !== true) || (projection.effectivePass === false && current.effectivePass === undefined && ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(current.status))) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while updating Workbench Run facts')
      current = await this.workService!.updateRun({
        workId: current.workId, runId: current.runId,
        expectedWorkRevision: work.revision, expectedRevision: current.revision,
        ...(patchPending ? patch : {}),
        ...(projection.archiveComplete && !current.archiveComplete ? { archiveComplete: true } : {}),
        ...(projection.effectivePass === true && current.effectivePass !== true ? { effectivePass: true } : {}),
        ...(projection.effectivePass === false && current.effectivePass === undefined && ['succeeded', 'failed', 'timed_out', 'canceled', 'interrupted', 'rejected'].includes(current.status) ? { effectivePass: false } : {}),
        reason: '补充 Workbench Task / Python Runtime 来源字段',
      }, callerSessionId() ?? 'user')
    }
    if (projection.evidence.length > 0) {
      const work = await this.workService!.get(current.workId)
      if (!work) throw new Error('Work not found while appending Python Runtime evidence')
      current = await this.workService!.appendRunEvidence({
        workId: current.workId, runId: current.runId,
        expectedWorkRevision: work.revision, expectedRevision: current.revision,
        evidence: projection.evidence,
      })
    }
    return current
  }

  @Remote('startWorkTestRun')
  async startWorkTestRun(request: TestRunStartRequest): Promise<Run> {
    assertAgentRemoteCall('startWorkTestRun',this.ctx)
    try {
      await this.ready()
      const input = testRunStartSchema.parse(request)
      const work = await this.workService!.get(input.workId)
      if (!work) throw new Error('Work not found: ' + input.workId)
      if (!work.projectLinks.some(link => link.projectId === input.testRequest.projectId)) {
        throw new Error('Test project must be linked to this Work before starting a test Run')
      }
      const config = this.snapshot()
      if (!config.pythonExecutable.trim()) config.pythonExecutable = await this.pythonExecutable()
      runCommand(config, input.testRequest, 'work-run-preflight')
      const project = await this.query<ProjectView>('project', ['--project', input.testRequest.projectId], new AbortController().signal, config)
      let originalEnv = input.testRequest.env
      if (input.testRequest.selection === 'rerun-failed') {
        const history = await this.query<RunView[]>('history', ['--project', input.testRequest.projectId], new AbortController().signal, config)
        const previous = history.find(item => item.runId === input.testRequest.rerunFailed)
        if (!previous) throw new Error('原运行不存在：' + input.testRequest.rerunFailed)
        originalEnv = previous.env
        if (originalEnv !== input.testRequest.env) throw new Error('失败重跑必须使用原环境 ' + originalEnv + '，请重新准备重跑。')
      }
      if (!project.environments.some(env => env.id === originalEnv)) {
        throw new Error('原环境已不存在：' + originalEnv + '。请重新创建环境或选择新的测试范围。')
      }
      const executionRequestHash = createHash('sha256').update(JSON.stringify(input.testRequest)).digest('hex')
      const created = await this.workService!.createRun({
        workId: input.workId, stepId: input.stepId,
        expectedWorkRevision: input.expectedWorkRevision, idempotencyKey: input.idempotencyKey,
        executorType: 'test_engine', executionRequestHash,
        ...(input.retryOfRunId ? { retryOfRunId: input.retryOfRunId, retryReason: input.retryReason } : {}),
      }, callerSessionId() ?? 'user')
      const existingTask = this.manager!.taskForWorkRun(created.run.runId)
      if (created.run.taskId && !existingTask) throw new Error('Persisted Work Run references a missing Task: ' + created.run.taskId)
      if (existingTask) return await this.syncWorkbenchRun(created.run, existingTask, await this.pythonRunForTask(existingTask))
      if (created.replayed && created.run.status !== 'queued') return created.run
      const contextualRun = await this.attachRunContextManifest({
        workId: input.workId, runId: created.run.runId, projectId: input.testRequest.projectId,
        testRequest: input.testRequest,
        environment: {
          id: originalEnv,
          name: project.environments.find(env => env.id === originalEnv)?.address,
          revision: project.environments.find(env => env.id === originalEnv)?.revision,
        },
      })
      if (contextualRun.contextManifest?.state !== 'ready') return contextualRun
      try {
        const beforeDispatch = await this.workService!.getRun(input.workId, created.run.runId)
        if (beforeDispatch && beforeDispatch.status !== 'queued') return beforeDispatch
        const step = work.steps.find(item => item.stepId === input.stepId)
        if (!step) throw new Error('Work Step not found: ' + input.stepId)
        const startPromise = this.startTask(input.testRequest, created.run.runId, step.timeoutSeconds * 1000)
        this.workRunStartTasks.set(created.run.runId, startPromise)
        let task:TaskView
        try { task = await startPromise }
        finally { if (this.workRunStartTasks.get(created.run.runId) === startPromise) this.workRunStartTasks.delete(created.run.runId) }
        const afterDispatch = await this.workService!.getRun(input.workId, created.run.runId)
        if (afterDispatch?.status === 'canceled') {
          const stopped = await this.manager!.stop(task.taskId)
          return await this.syncWorkbenchRun(afterDispatch, stopped)
        }
        return await this.syncWorkbenchRun(contextualRun, task, await this.pythonRunForTask(task))
      } catch (error) {
        const recovered = this.manager!.taskForWorkRun(created.run.runId)
        if (recovered) {
          const latestRun = await this.workService!.getRun(input.workId, created.run.runId)
          return await this.syncWorkbenchRun(latestRun ?? created.run, recovered)
        }
        const current = await this.workService!.getRun(input.workId, created.run.runId)
        const latestWork = await this.workService!.get(input.workId)
        if (current && latestWork && current.status === 'queued') {
          await this.workService!.updateRun({
            workId: input.workId, runId: current.runId,
            expectedWorkRevision: latestWork.revision, expectedRevision: current.revision,
            errorSummary: String(error).slice(0, 5000),
            reason: 'Workbench Task 启动失败，保留 queued Run 供幂等重试',
          }, callerSessionId() ?? 'user')
        }
        throw error
      }
    } catch (error) { throw errorOf(error) }
  }

  @Remote('refreshWorkTestRun')
  async refreshWorkTestRun(workId: string, runId: string): Promise<Run> {
    assertAgentRemoteCall('refreshWorkTestRun',this.ctx)
    try {
      await this.ready()
      const run = await this.workService!.getRun(workId, runId)
      if (!run) throw new Error('Run not found: ' + runId)
      if (run.executorType !== 'test_engine') throw new Error('Run is not a TestWorkbench test execution')
      const task = run.taskId ? this.manager!.task(run.taskId) : this.manager!.taskForWorkRun(run.runId)
      if (!task) throw new Error('Workbench Task not found for Run: ' + runId)
      return await this.syncWorkbenchRun(run, task, await this.pythonRunForTask(task))
    } catch (error) { throw errorOf(error) }
  }

  @Remote('cancelWorkRun')
  async cancelWorkRun(workId:string,runId:string,reason?:string):Promise<Run>{
    assertAgentRemoteCall('cancelWorkRun',this.ctx)
    try{
      await this.ready()
      const cancelReason=reason??'User requested cancellation'
      const run=await this.workService!.getRun(workId,runId)
      if(!run)throw new Error('Run not found: '+runId)
      if(['succeeded','failed','timed_out','canceled','interrupted','rejected'].includes(run.status))return run
      if(run.executorType==='test_engine'){
        let task=run.taskId?this.manager!.task(run.taskId):this.manager!.taskForWorkRun(run.runId)
        if(!task){
          const pendingStart=this.workRunStartTasks.get(run.runId)
          if(pendingStart){
            try{await pendingStart}catch{/* TaskManager may persist a failed hand-off before rejecting. */}
            task=this.manager!.taskForWorkRun(run.runId)
          }
        }
        if(!task){
          if(run.status==='queued'){
            const work=await this.workService!.get(workId)
            if(!work)throw new Error('Work not found: '+workId)
            return await this.workService!.updateRun({
              workId,runId,expectedWorkRevision:work.revision,expectedRevision:run.revision,
              status:'canceled',endedAt:new Date().toISOString(),effectivePass:false,
              errorSummary:cancelReason,reason:'在 Task hand-off 前取消 Work Run',
            },callerSessionId()??'user')
          }
          throw new Error('Workbench Task not found for active Run: '+runId)
        }
        const stopped=await this.manager!.stop(task.taskId)
        let pythonRun:RunView|undefined
        try{pythonRun=await this.pythonRunForTask(stopped)}catch{/* Preserve cancellation state; report lookup can be retried separately. */}
        return await this.syncWorkbenchRun(run,stopped,pythonRun)
      }
      if(run.executorType==='agent'&&run.ticketId){
        const port=internalRegistry.require<SuperagentExecutionPort>('superagent-execution')
        await port.ready()
        let snapshot
        try{snapshot=await port.cancelTicket(run.ticketId,cancelReason)}
        catch(error){snapshot=port.ticketDetail(run.ticketId);if(!snapshot)throw error}
        return await this.syncSuperagentRun(run,snapshot)
      }
      throw new Error('Cancellation is not supported for executor type: '+run.executorType)
    }catch(error){throw errorOf(error)}
  }

  @Remote('refreshWorkRun')
  async refreshWorkRun(workId:string,runId:string):Promise<Run>{
    assertAgentRemoteCall('refreshWorkRun',this.ctx)
    await this.ready()
    const run=await this.workService!.getRun(workId,runId)
    if(!run)throw errorOf(new Error('Run not found: '+runId))
    if(run.executorType==='agent')return this.refreshWorkAgentRun(workId,runId)
    if(run.executorType==='test_engine')return this.refreshWorkTestRun(workId,runId)
    throw errorOf(new Error('Refresh is not supported for executor type: '+run.executorType))
  }

  @Remote('listWorkArtifacts')
  async listWorkArtifacts(workId: string, stepId?: string, runId?: string): Promise<Artifact[]> {
    assertAgentRemoteCall('listWorkArtifacts',this.ctx)
    try { await this.ready(); return await this.workService!.listArtifacts(workId, stepId, runId) } catch(error) { throw errorOf(error) }
  }
  @Remote('getWorkArtifact')
  async getWorkArtifact(workId: string, artifactId: string): Promise<Artifact | null> {
    assertAgentRemoteCall('getWorkArtifact',this.ctx)
    try { await this.ready(); return await this.workService!.getArtifact(workId, artifactId) } catch(error) { throw errorOf(error) }
  }
  private uiDesignService(): UiDesignService {
    if (!this.uiDesign) throw new Error('UI design service is unavailable')
    return this.uiDesign
  }
  @Remote('recordUiImpact')
  async recordUiImpact(request: RecordUiImpactRequest): Promise<UiImpactArtifactView> {
    assertAgentRemoteCall('recordUiImpact',this.ctx)
    try { await this.ready(); return await this.uiDesignService().recordImpact(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('listUiDesignVersions')
  async listUiDesignVersions(workId: string): Promise<UiDesignVersionSummary[]> {
    assertAgentRemoteCall('listUiDesignVersions',this.ctx)
    try { await this.ready(); return await this.uiDesignService().listVersions(workId) } catch(error) { throw errorOf(error) }
  }
  @Remote('listUiDesignDrafts')
  async listUiDesignDrafts(request: ListUiDesignDraftsRequest): Promise<UiDesignDraft[]> {
    assertAgentRemoteCall('listUiDesignDrafts',this.ctx)
    try { await this.ready(); return await this.uiDesignService().listDrafts(request) } catch(error) { throw errorOf(error) }
  }
  @Remote('registerUiDesignVersion')
  async registerUiDesignVersion(request: RegisterUiDesignVersionRequest): Promise<UiRegisterResult> {
    assertAgentRemoteCall('registerUiDesignVersion',this.ctx)
    try { await this.ready(); return await this.uiDesignService().registerVersion(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('getUiDesignVersion')
  async getUiDesignVersion(workId: string, designId: string, version: number): Promise<UiDesignVersionView> {
    assertAgentRemoteCall('getUiDesignVersion',this.ctx)
    try { await this.ready(); return await this.uiDesignService().getVersion(workId, designId, version) } catch(error) { throw errorOf(error) }
  }
  @Remote('readUiDesignFile')
  async readUiDesignFile(request: ReadUiDesignFileRequest): Promise<ReadUiDesignFileResult> {
    assertAgentRemoteCall('readUiDesignFile',this.ctx)
    try { await this.ready(); return await this.uiDesignService().readFile(request) } catch(error) { throw errorOf(error) }
  }
  @Remote('generateUiHandoff')
  async generateUiHandoff(request: GenerateUiHandoffRequest): Promise<UiHandoffResult> {
    assertAgentRemoteCall('generateUiHandoff',this.ctx)
    try { await this.ready(); return await this.uiDesignService().generateHandoff(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('getUiDesignCapabilities')
  async getUiDesignCapabilities(): Promise<UiDesignCapabilities> {
    assertAgentRemoteCall('getUiDesignCapabilities',this.ctx)
    try { await this.ready(); return await this.uiDesignService().capabilities() } catch(error) { throw errorOf(error) }
  }
  @Remote('listProjectUiDesignAssets')
  async listProjectUiDesignAssets(projectId: string, source?: UiDesignAssetSource): Promise<UiDesignAssetSummary[]> {
    assertAgentRemoteCall('listProjectUiDesignAssets',this.ctx)
    try { await this.ready(); return await this.uiDesignService().listProjectAssets(projectId, callerSessionId() ?? 'user', source) } catch(error) { throw errorOf(error) }
  }
  @Remote('recordUiQa')
  async recordUiQa(request: RecordUiQaRequest): Promise<UiQaReportView> {
    assertAgentRemoteCall('recordUiQa',this.ctx)
    try { await this.ready(); return await this.uiDesignService().recordQa(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('createUiVisualEdit')
  async createUiVisualEdit(request: CreateUiVisualEditRequest): Promise<UiVisualEditView> {
    assertAgentRemoteCall('createUiVisualEdit',this.ctx)
    try { await this.ready(); return await this.uiDesignService().createVisualEdit(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('createWorkArtifact')
  async createWorkArtifact(request: ArtifactCreateRequest): Promise<Artifact> {
    assertAgentRemoteCall('createWorkArtifact',this.ctx)
    try { await this.ready(); return await this.workService!.createArtifact(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }
  @Remote('appendWorkArtifactVersion')
  async appendWorkArtifactVersion(request: ArtifactVersionAppendRequest): Promise<Artifact> {
    assertAgentRemoteCall('appendWorkArtifactVersion',this.ctx)
    try { await this.ready(); return await this.workService!.appendArtifactVersion(request, callerSessionId() ?? 'user') } catch(error) { throw errorOf(error) }
  }

  @Remote('submitWorkArtifact')
  async submitWorkArtifact(request: ArtifactSubmitRequest): Promise<ArtifactDecision> {
    assertAgentRemoteCall('submitWorkArtifact',this.ctx)
    try {
      await this.ready()
      if (callerSessionId()) throw new Error('Only a human can submit an Artifact for review')
      return await this.workService!.submitArtifact(request, 'user')
    } catch(error) { throw errorOf(error) }
  }

  @Remote('startWorkArtifactReview')
  async startWorkArtifactReview(request: ArtifactDecisionStartReviewRequest): Promise<ArtifactDecision> {
    assertAgentRemoteCall('startWorkArtifactReview',this.ctx)
    try {
      await this.ready()
      if (callerSessionId()) throw new Error('Only a human can start Artifact review')
      return await this.workService!.startArtifactReview(request)
    } catch(error) { throw errorOf(error) }
  }

  @Remote('decideWorkArtifact')
  async decideWorkArtifact(request: ArtifactDecisionResolveRequest): Promise<ArtifactDecision> {
    assertAgentRemoteCall('decideWorkArtifact',this.ctx)
    try {
      await this.ready()
      if (callerSessionId()) throw new Error('Only a human can approve or reject an Artifact')
      return await this.workService!.decideArtifact(request, 'user')
    } catch(error) { throw errorOf(error) }
  }

  @Remote('promoteWorkArtifact')
  async promoteWorkArtifact(input: ArtifactPromotionRequest): Promise<ArtifactPromotion> {
    assertAgentRemoteCall('promoteWorkArtifact',this.ctx)
    try {
      await this.ready()
      // Remote 边界只负责可信身份与错误映射，跨领域编排在 ArtifactPromotionService。
      if (callerSessionId()) throw new Error('Only a human can promote an Artifact into a Project Asset')
      return await this.promotion().promote(input)
    } catch(error) { throw errorOf(error) }
  }

  @Remote('listWorkRuns')
  async listWorkRuns(workId:string,stepId?:string):Promise<Run[]>{
    assertAgentRemoteCall('listWorkRuns',this.ctx)
    try{await this.ready();return await this.workService!.listRuns(workId,stepId)}catch(error){throw errorOf(error)}
  }
  /** 热行只保留近期窗口，完整执行历史按游标翻页读取。 */
  @Remote('listWorkRunsPage')
  async listWorkRunsPage(input:RunPageRequest):Promise<RunPage>{
    assertAgentRemoteCall('listWorkRunsPage',this.ctx)
    try{await this.ready();return await this.workService!.listRunsPage(input)}catch(error){throw errorOf(error)}
  }
  @Remote('getWorkRun')
  async getWorkRun(workId:string,runId:string):Promise<Run|null>{
    assertAgentRemoteCall('getWorkRun',this.ctx)
    try{await this.ready();return await this.workService!.getRun(workId,runId)}catch(error){throw errorOf(error)}
  }
  @Remote('createWorkRun')
  async createWorkRun(request:RunCreateRequest):Promise<RunCreateResult>{
    assertAgentRemoteCall('createWorkRun',this.ctx)
    try{await this.ready();return await this.workService!.createRun(request,callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('updateWorkRun')
  async updateWorkRun(request:RunUpdateRequest):Promise<Run>{
    assertAgentRemoteCall('updateWorkRun',this.ctx)
    try{await this.ready();return await this.workService!.updateRun(request,callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('confirmWorkRunContext')
  async confirmWorkRunContext(request:RunContextConfirmRequest):Promise<Run>{
    assertAgentRemoteCall('confirmWorkRunContext',this.ctx)
    try {
      await this.ready()
      const work = await this.workService!.get(request.workId)
      const run = await this.workService!.getRun(request.workId, request.runId)
      if (!work || !run) throw new Error('Work Run not found while confirming Context Manifest')
      if (run.contextManifest?.contextId !== request.contextId) throw new Error('Context Manifest no longer matches this Run')
      await this.assertRunContextAccess(work, run)
      return await this.workService!.confirmRunContext(request, callerSessionId() ?? 'user')
    } catch(error) { throw errorOf(error) }
  }
  @Remote('appendWorkRunEvidence')
  async appendWorkRunEvidence(request:RunEvidenceAppendRequest):Promise<Run>{
    assertAgentRemoteCall('appendWorkRunEvidence',this.ctx)
    try{await this.ready();return await this.workService!.appendRunEvidence(request)}catch(error){throw errorOf(error)}
  }
  @Remote('listWorkPlans')
  async listWorkPlans(workId:string):Promise<Plan[]>{
    assertAgentRemoteCall('listWorkPlans',this.ctx)
    try{await this.ready();return await this.workService!.listPlans(workId)}catch(error){throw errorOf(error)}
  }
  @Remote('listWorkSteps')
  async listWorkSteps(workId:string,planId:string):Promise<Step[]>{
    assertAgentRemoteCall('listWorkSteps',this.ctx)
    try{await this.ready();return await this.workService!.listSteps(workId,planId)}catch(error){throw errorOf(error)}
  }
  @Remote('createWorkPlan')
  async createWorkPlan(request:PlanCreateRequest):Promise<Work>{
    assertAgentRemoteCall('createWorkPlan',this.ctx)
    try{await this.ready();return await this.workService!.createPlan(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('transitionWorkPlan')
  async transitionWorkPlan(request:PlanTransitionRequest):Promise<Work>{
    assertAgentRemoteCall('transitionWorkPlan',this.ctx)
    try{await this.ready();return await this.workService!.transitionPlan(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('createWorkStep')
  async createWorkStep(request:StepCreateRequest):Promise<Work>{
    assertAgentRemoteCall('createWorkStep',this.ctx)
    try{await this.ready();return await this.workService!.createStep(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('updateWorkStep')
  async updateWorkStep(request:StepUpdateRequest):Promise<Work>{
    assertAgentRemoteCall('updateWorkStep',this.ctx)
    try{await this.ready();return await this.workService!.updateStep(request)}catch(error){throw errorOf(error)}
  }
  @Remote('transitionWorkStep')
  async transitionWorkStep(request:StepTransitionRequest):Promise<Work>{
    assertAgentRemoteCall('transitionWorkStep',this.ctx)
    try{await this.ready();return await this.workService!.transitionStep(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }

  @Remote('acceptWorkStep')
  async acceptWorkStep(request:StepAcceptRequest):Promise<Work>{
    assertAgentRemoteCall('acceptWorkStep',this.ctx)
    try{await this.ready();return await this.workService!.acceptStep(request, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }
  @Remote('getWorkCompletionGate')
  async getWorkCompletionGate(workId:string):Promise<WorkCompletionGate>{
    assertAgentRemoteCall('getWorkCompletionGate',this.ctx)
    try{await this.ready();return await this.workService!.getCompletionGate(workId)}catch(error){throw errorOf(error)}
  }

  /** Read-only legacy Ticket association projection; never mutates SuperAgent records. */
  @Remote('listWorkTicketLinks')
  async listWorkTicketLinks(workId:string):Promise<WorkTicketLink[]>{
    assertAgentRemoteCall('listWorkTicketLinks',this.ctx)
    try{await this.ready();return await this.workService!.listTicketLinks(workId, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }

  /** Read-only projection of legacy Ticket.plan / stages into the Work Plan view. */
  @Remote('listWorkLegacyPlans')
  async listWorkLegacyPlans(workId:string):Promise<LegacyPlanProjection[]>{
    assertAgentRemoteCall('listWorkLegacyPlans',this.ctx)
    try{await this.ready();return await this.workService!.listLegacyPlans(workId, callerSessionId() ?? 'user')}catch(error){throw errorOf(error)}
  }

  /** Runtime 状态不依赖 Python 进程，安装过程中也可以查询。 */
  @Remote('runtimeStatus')
  async runtimeStatusRemote():Promise<RuntimeStatus>{
    assertAgentRemoteCall('runtimeStatus',this.ctx)
    return this.runtimeStatus()
  }
  /** 失败后由用户显式触发；不会因页面轮询自动重复下载。 */
  @Remote('retryRuntime')
  async retryRuntime():Promise<RuntimeStatus>{
    assertAgentRemoteCall('retryRuntime',this.ctx)
    if(this.config.pythonExecutable.get().trim())return this.runtimeStatus()
    try{return await this.pythonRuntime.retry()}catch{return this.pythonRuntime.status()}
  }
  /** 用户主动开户：清单缺失时创建空清单；纯读取（workspace）仍按原口径报缺失。 */
  @Remote('initializeWorkspace')
  async initializeWorkspace(signal:AbortSignal):Promise<WorkspaceView>{
    assertAgentRemoteCall('initializeWorkspace',this.ctx)
    const config=this.snapshot()
    // Runtime 进程以工作区根为 cwd；目录尚不存在时 spawn 会直接 ENOENT，开户前先建目录再交给 Python 写清单。
    if(config.workspaceRoot.trim())mkdirSync(resolve(config.workspaceRoot),{recursive:true})
    return this.query('init-workspace',[],signal)
  }
  /** Internal tools-only scopes need the same current workspace as the Host service. */
  toolWorkspaceRoot(): string { return this.snapshot().workspaceRoot }

  @Remote('workspace')
  async workspace(signal:AbortSignal):Promise<WorkspaceView> {
    assertAgentRemoteCall('workspace',this.ctx)
    const config=this.snapshot()
    if(!config.workspaceRoot.trim())return {configured:false,...config,projects:[],message:'请先在设置中选择工作台使用的项目目录。'}
    const manifest=join(config.workspaceRoot,'DEV_WORKSPACE.yaml')
    if(!existsSync(manifest))return {configured:false,...config,projects:[],message:`所选目录缺少工作区清单 ${manifest}；请点击「初始化第一个项目」创建工作区清单，或选择已包含该清单的目录。`}
    return this.query('workspace',[],signal,config)
  }
  /** 保存连接设置前校验 Python 解释器：只解析可执行文件，不启动进程。 */
  @Remote('probeExecutable')
  async probeExecutable(command:string):Promise<ExecutableProbe>{
    assertAgentRemoteCall('probeExecutable',this.ctx)
    const target=String(command??'').trim()
    if(!target)return {command:target,ok:false,resolved:'',error:'Python 解释器不能为空：请填写已安装的解释器（例如 python）或它的完整路径。'}
    try{return {command:target,ok:true,resolved:await this.ctx.subprocess.resolveExecutable(target),error:''}}
    catch{return {command:target,ok:false,resolved:'',error:`Python 解释器不可用：找不到可执行命令「${target}」；请填写已安装的解释器（例如 python）或它的完整路径。`}}
  }
  @Remote('projectContext')
  async projectContext(request:ProjectContextRequest,signal:AbortSignal):Promise<ProjectContextView>{
    assertAgentRemoteCall('projectContext',this.ctx)
    const config=this.snapshot()
    const assertCurrent=()=>{if(config.workspaceRoot.trim())this.validateWorkspace(config.workspaceRoot);else if(this.snapshot().workspaceRoot.trim())throw new Error('工作区已切换，请刷新项目列表后重试（workspace changed）。')}
    const service=new ProjectContextService({
      workspace:async childSignal=>{assertCurrent();const result=await this.workspace(childSignal);assertCurrent();return result},
      project:async(projectId,childSignal)=>{assertCurrent();const result=await this.query<ProjectView>('project',['--project',projectId],childSignal,config);assertCurrent();return result},
      assets:async(projectId,childSignal)=>{assertCurrent();const result=await this.query<AssetView>('assets',['--project',projectId],childSignal,config);assertCurrent();return result},
      documents:async(projectId,childSignal)=>{assertCurrent();const result=await this.query<DocumentList>('documents',['--project',projectId],childSignal,config);assertCurrent();return result},
      document:async(projectId,path,childSignal)=>{assertCurrent();const result=await this.query<DocumentContent>('document',['--project',projectId,'--input'],childSignal,config,{projectId,path});assertCurrent();return result},
      assertCurrent,
      assertAccess:async(projectId,childSignal)=>{
        assertCurrent()
        const currentWorkspace=await this.workspace(childSignal)
        assertCurrent()
        if(!currentWorkspace.configured||!currentWorkspace.projects.some(project=>project.id===projectId)){
          throw new Error(`项目已从当前工作区移除或不再可访问（not registered）：${projectId}`)
        }
      },
    })
    return service.read(request,signal)
  }
  @Remote('project')
  async project(projectId:string,signal:AbortSignal):Promise<ProjectView>{
    assertAgentRemoteCall('project',this.ctx)
    return (await this.cachedQuery<ProjectView>('project',['--project',projectId],projectId,signal)).value}
  @Remote('assets')
  async assets(projectId:string,signal:AbortSignal):Promise<AssetView>{
    assertAgentRemoteCall('assets',this.ctx)
    const result=await this.cachedQuery<AssetView>('assets',['--project',projectId],projectId,signal)
    return {...result.value,revision:result.revision}
  }
  async releaseTargetSnapshot(projectId: string): Promise<ReleasesView> {
    return this.query<ReleasesView>('releases', ['--project', projectId], new AbortController().signal, this.snapshot())
  }
  @Remote('releases')
  async releases(projectId:string,signal:AbortSignal):Promise<ReleasesView>{
    assertAgentRemoteCall('releases',this.ctx)
    const result=await this.cachedQuery<ReleasesView>('releases',['--project',projectId],projectId,signal)
    return result.value
  }
  @Remote('saveReleasePlan')
  async saveReleasePlan(request:ReleasePlanWrite):Promise<ReleasesView>{
    assertAgentRemoteCall('saveReleasePlan',this.ctx)
    return this.payload<ReleasesView>('save-release-plan',request.projectId,{...request,actor:callerSessionId()??'human'} as unknown as Record<string,unknown>)
  }
  @Remote('setReleaseStatus')
  async setReleaseStatus(request:ReleaseStatusWrite):Promise<ReleasesView>{
    assertAgentRemoteCall('setReleaseStatus',this.ctx)
    if(callerSessionId())throw new Error('Only a human can change a release plan status')
    return this.payload<ReleasesView>('set-release-status',request.projectId,{...request,actor:'human'} as unknown as Record<string,unknown>)
  }
  @Remote('productDocsBaseline')
  async productDocsBaseline(projectId:string,signal:AbortSignal):Promise<ProductDocsBaselineView>{
    assertAgentRemoteCall('productDocsBaseline',this.ctx)
    return this.query<ProductDocsBaselineView>('product-docs-baseline',['--project',projectId],signal,this.snapshot())}
  @Remote('documents')
  async documents(projectId:string,signal:AbortSignal):Promise<DocumentList>{
    assertAgentRemoteCall('documents',this.ctx)
    return (await this.cachedQuery<DocumentList>('documents',['--project',projectId],projectId,signal)).value}
  @Remote('document')
  async document(projectId:string,path:string,signal:AbortSignal):Promise<DocumentContent>{
    assertAgentRemoteCall('document',this.ctx)
    return this.query<DocumentContent>('document',['--project',projectId,'--input'],signal,this.snapshot(),{projectId,path})}
  @Remote('documentHistory')
  async documentHistory(request:DocumentHistoryRequest,signal:AbortSignal):Promise<DocumentHistoryResult>{
    assertAgentRemoteCall('documentHistory',this.ctx)
    return this.query<DocumentHistoryResult>('document-history',['--project',request.projectId,'--input'],signal,this.snapshot(),{path:request.path,limit:request.limit ?? 20})}
  @Remote('documentBaseline')
  async documentBaseline(request:DocumentBaselineRequest,signal:AbortSignal):Promise<DocumentBaselineResult>{
    assertAgentRemoteCall('documentBaseline',this.ctx)
    return this.query<DocumentBaselineResult>('document-baseline',['--project',request.projectId,'--input'],signal,this.snapshot(),{path:request.path})}
  @Remote('documentVersion')
  async documentVersion(request:DocumentVersionRequest,signal:AbortSignal):Promise<DocumentVersionResult>{
    assertAgentRemoteCall('documentVersion',this.ctx)
    return this.query<DocumentVersionResult>('document-version',['--project',request.projectId,'--input'],signal,this.snapshot(),{path:request.path,commit:request.commit})}
  @Remote('tasks')
  async tasks():Promise<TaskView[]>{
    assertAgentRemoteCall('tasks',this.ctx)
    await this.ready()
    // 归档会话产生的记录不再展示：归档是收起对话的意图，记录不该指向不可达的会话。
    const archived=archivedSessionIds(this.ctx)
    return this.manager.list().filter(task=>!task.sessionId||!archived.has(task.sessionId))
  }
  private async workflowView(record:WorkflowRecord,signal:AbortSignal,assetSnapshot?:AssetView):Promise<FeedbackWorkflowView> {
    let assets:FeedbackWorkflowView['assets']={available:false,error:'',feedback:null,requirement:null,proposals:[]}
    try {
      // record.workspaceRoot 存的是 workspaceIdentity 哈希，不是路径；投影必须用当前配置，否则会被误判为工作区已切换。
      const config=this.snapshot()
      if(workspaceIdentity(config.workspaceRoot)!==record.workspaceRoot)throw new Error('工作区已切换，请刷新项目列表后重试（workspace changed）。')
      const data=assetSnapshot??await this.query<AssetView>('assets',['--project',record.projectId],signal,config)
      if(data.errors?.length)throw new Error(data.errors.join('; '))
      const feedback=data.feedback.find(item=>item.id===record.feedbackId)??null
      if(record.requirementId&&feedback?.linkedRequirementId&&record.requirementId!==feedback.linkedRequirementId)throw new Error('Workflow asset bindings conflict')
      const boundRequirementId=record.requirementId||feedback?.linkedRequirementId||''
      // 会话可能在需求落库前就绑定了工作流；没有显式绑定时，单需求项目按项目当前需求投影，避免显示「未落库」。
      const requirement=data.requirements.find(item=>item.id===boundRequirementId)
        ??(!boundRequirementId&&data.requirements.length===1?data.requirements[0]:null)??null
      const proposals=data.proposals.filter(item=>(!!record.feedbackId&&item.linkedFeedbackIds.includes(record.feedbackId))||(requirement&&item.linkedRequirementIds.includes(requirement.id)))
      assets={available:true,error:'',feedback,requirement,proposals}
    } catch(error) {if(signal.aborted)throw error;assets.error=error instanceof Error?error.message:String(error)}
    return {...record,assets}
  }
  @Remote('bindFeedbackWorkflow')
  async bindFeedbackWorkflow(request:FeedbackWorkflowBinding,signal:AbortSignal):Promise<FeedbackWorkflowView> {
    assertAgentRemoteCall('bindFeedbackWorkflow',this.ctx)
    if(callerSessionId())throw new Error('Only a human can bind a workflow')
    await this.ready();const config=this.validateWorkspace(request.workspaceRoot)
    return this.projectOperation(config,request.projectId,async()=>{
      const data=await this.query<AssetView>('assets',['--project',request.projectId],signal,config)
      if(data.errors?.length)throw new Error(data.errors.join('; '))
      const workspaceRoot=workspaceIdentity(config.workspaceRoot)
      const current=request.workflowId?this.workflows.find({workspaceRoot,projectId:request.projectId,workflowId:request.workflowId}):this.workflows.get(workspaceRoot,request.sessionId)
      const feedbackId=request.feedbackId||current?.feedbackId||''
      const requirementId=request.requirementId||current?.requirementId||''
      const feedback=feedbackId?data.feedback.find(item=>item.id===feedbackId):undefined
      if(feedbackId&&!feedback)throw new Error('Feedback not found')
      if(requirementId&&!data.requirements.some(item=>item.id===requirementId))throw new Error('Requirement not found')
      if(requirementId&&feedback&&feedback.linkedRequirementId!==requirementId)throw new Error('Workflow asset bindings conflict')
      const relatedRequirement=requirementId||feedback?.linkedRequirementId||''
      const relatedFeedback=data.feedback.filter(item=>item.id===feedbackId||(relatedRequirement&&item.linkedRequirementId===relatedRequirement))
      const candidates=[...(relatedRequirement?[this.workflows.find({workspaceRoot,projectId:request.projectId,requirementId:relatedRequirement})]:[]),...relatedFeedback.map(item=>this.workflows.find({workspaceRoot,projectId:request.projectId,feedbackId:item.id}))].filter((item):item is WorkflowRecord=>!!item)
      if(candidates.some(item=>item.workflowId!==current?.workflowId))throw new Error('Existing workflow requires explicit selection')
      const record=await this.workflows.bind({...request,workspaceRoot})
      return this.workflowView(record,signal,data)
    })
  }
  @Remote('getFeedbackWorkflow')
  async getFeedbackWorkflow(request:FeedbackWorkflowLookup,signal:AbortSignal):Promise<FeedbackWorkflowView | null> {
    assertAgentRemoteCall('getFeedbackWorkflow',this.ctx)
    await this.ready();const config=this.validateWorkspace(request.workspaceRoot)
    const caller=callerSessionId();if(caller&&caller!==request.sessionId)throw new Error('Session mismatch')
    const lookup={...request,workspaceRoot:workspaceIdentity(config.workspaceRoot)}
    let record=this.workflows.find(lookup)
    if(!caller&&request.requirementId&&request.projectId&&!request.sessionId&&!request.workflowId&&!request.feedbackId) {
      const data=await this.query<AssetView>('assets',['--project',request.projectId],signal,config)
      if(data.errors?.length)throw new Error(data.errors.join('; '))
      if(!data.requirements.some(item=>item.id===request.requirementId))throw new Error('Requirement not found')
      const matches=[record,...data.feedback.filter(item=>item.linkedRequirementId===request.requirementId).map(item=>this.workflows.find({workspaceRoot:lookup.workspaceRoot,projectId:request.projectId,feedbackId:item.id}))].filter((item):item is WorkflowRecord=>!!item)
      const unique=new Map(matches.map(item=>[item.workflowId,item]))
      if(unique.size>1)throw new Error('Ambiguous workflow binding')
      record=[...unique.values()][0]
    }
    if(!record)return null
    return this.projectOperation(config,record.projectId,()=>this.workflowView(record,signal))
  }
  @Remote('updateFeedbackWorkflow')
  async updateFeedbackWorkflow(request:FeedbackWorkflowUpdate,signal:AbortSignal):Promise<FeedbackWorkflowView> {
    assertAgentRemoteCall('updateFeedbackWorkflow',this.ctx)
    const sessionId=callerSessionId();if(!sessionId)throw new Error('Agent session required')
    await this.ready();const config=this.validateWorkspace(request.workspaceRoot)
    return this.projectOperation(config,request.projectId,async()=>{
      const record=await this.workflows.change({workspaceRoot:workspaceIdentity(config.workspaceRoot),projectId:request.projectId,feedbackId:request.feedbackId,workflowId:request.workflowId,sessionId},request.expectedRevision,item=>updateStage(item,request.stage,request.draft,request.summary))
      return this.workflowView(record,signal)
    })
  }
  @Remote('approveFeedbackWorkflow')
  async approveFeedbackWorkflow(request:FeedbackWorkflowApproval,signal:AbortSignal):Promise<FeedbackWorkflowView> {
    assertAgentRemoteCall('approveFeedbackWorkflow',this.ctx)
    if(callerSessionId())throw new Error('Only a human can approve a workflow')
    await this.ready();const config=this.validateWorkspace(request.workspaceRoot)
    return this.projectOperation(config,request.projectId,async()=>{
      const record=await this.workflows.change({...request,workspaceRoot:workspaceIdentity(config.workspaceRoot)},request.expectedRevision,item=>{
        if(request.stage!=='requirement'&&request.stage!=='proposal')throw new Error('Invalid approval stage')
        const stage=item.stages[request.stage]
        if(!stage.draft.trim()||stage.draftRevision!==request.draftRevision)throw new Error('Draft revision conflict')
        stage.approvedRevision=stage.draftRevision
      })
      return this.workflowView(record,signal)
    })
  }
  @Remote('setFeedbackWorkflowOptions')
  async setFeedbackWorkflowOptions(request:FeedbackWorkflowOptions,signal:AbortSignal):Promise<FeedbackWorkflowView> {
    assertAgentRemoteCall('setFeedbackWorkflowOptions',this.ctx)
    if(callerSessionId())throw new Error('Only a human can change workflow options')
    if(typeof request.functionalCases!=='boolean')throw new Error('Invalid functional cases option')
    await this.ready();const config=this.validateWorkspace(request.workspaceRoot)
    return this.projectOperation(config,request.projectId,async()=>{
      const record=await this.workflows.change({...request,workspaceRoot:workspaceIdentity(config.workspaceRoot)},request.expectedRevision,item=>{item.functionalCases=request.functionalCases})
      return this.workflowView(record,signal)
    })
  }
  @Remote('listFeedback')
  async listFeedback(projectId:string,signal:AbortSignal):Promise<{feedback:FeedbackRow[]}>{
    assertAgentRemoteCall('listFeedback',this.ctx)
    return (await this.cachedQuery<{feedback:FeedbackRow[]}>('feedback',['--project',projectId],projectId,signal)).value}
  /**
   * 旧台账写工具：Python 侧返回统一信封（成功带行、失败带错误码），这里映射成 LedgerWriteResult。
   * 不能把行直接声明成 Remote 返回——失败分支是错误信封，行契约校验会判 invalid output（findings F22）。
   */
  private async ledgerWrite(operation:string,projectId:string,payload:Record<string,unknown>,config?:RuntimeConfig):Promise<LedgerWriteResult>{
    const raw=await this.payload<Record<string,unknown>>(operation,projectId,payload,undefined,'mutation',config)
    const warnings=Array.isArray(raw.warnings)?raw.warnings.filter((item):item is string=>typeof item==='string'):[]
    const warningField=warnings.length?{warningsJson:JSON.stringify(warnings)}:{}
    if(raw.ok===false){
      const error=(raw.error??{}) as {code?:unknown;message?:unknown;detail?:unknown}
      return {ok:false,errorCode:String(error.code??'ERROR'),errorMessage:String(error.message??'写操作失败'),...(error.detail===undefined?{}:{errorDetailJson:JSON.stringify(error.detail)}),...warningField}
    }
    const {ok:_ok,warnings:_warnings,error:_error,...row}=raw
    return {ok:true,rowJson:JSON.stringify(row),...warningField}
  }
  @Remote('createFeedback')
  async createFeedback(request:FeedbackWrite):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('createFeedback',this.ctx)
    return this.ledgerWrite('create-feedback',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('updateFeedback')
  async updateFeedback(request:FeedbackUpdate):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('updateFeedback',this.ctx)
    return this.ledgerWrite('update-feedback',request.projectId,request as unknown as Record<string,unknown>)}
  /**
   * 台账写工具：唯一写入口是 Python 写协议（CAS + 幂等 + journal），Host 只转发、不直接读写台账文件。
   * write-preview 与 validate-entity 不落盘，用 mode=false 跳过项目写锁，但仍校验项目登记。
   */
  @Remote('moduleCreate')
  async moduleCreate(request:ModuleCreate):Promise<EntityWriteResult>{
    assertAgentRemoteCall('moduleCreate',this.ctx)
    return entityWriteResult(await this.payload<Record<string,unknown>>('module-create',request.projectId,request as unknown as Record<string,unknown>))}
  @Remote('requirementCreate')
  async requirementCreate(request:RequirementCreate):Promise<EntityWriteResult>{
    assertAgentRemoteCall('requirementCreate',this.ctx)
    return entityWriteResult(await this.payload<Record<string,unknown>>('requirement-create',request.projectId,request as unknown as Record<string,unknown>))}
  @Remote('requirementUpdate')
  async requirementUpdate(request:RequirementUpdate):Promise<EntityWriteResult>{
    assertAgentRemoteCall('requirementUpdate',this.ctx)
    return entityWriteResult(await this.payload<Record<string,unknown>>('requirement-update',request.projectId,request as unknown as Record<string,unknown>))}
  @Remote('requirementVersionGet')
  async requirementVersionGet(request:RequirementVersionGetRequest):Promise<RequirementVersionGetResult>{
    assertAgentRemoteCall('requirementVersionGet',this.ctx)
    const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'get',requirementId:request.requirementId,requirementVersionId:request.requirementVersionId},undefined,false);return requirementVersionResult<RequirementVersionGetResult>(raw,'get',request)}
  private async readActiveRequirementBinding(projectId:string,requirementId:string,config=this.snapshot()){
    const listRaw=await this.payload<Record<string,unknown>>('requirement-versions',projectId,{action:'list',requirementId,limit:1},undefined,false,config)
    const list=requirementVersionResult<RequirementVersionListResult>(listRaw,'list')
    if(!list.ok||list.requirementId!==requirementId)throw new Error(`需求 ${requirementId} 版本台账不可核验`)
    if(!list.activeVersionId)return undefined
    const requirementVersionId=list.activeVersionId
    let version=list.versions?.find(row=>row.requirementVersionId===requirementVersionId)
    if(!version){
      const raw=await this.payload<Record<string,unknown>>('requirement-versions',projectId,{action:'get',requirementId,requirementVersionId},undefined,false,config)
      const result=requirementVersionResult<RequirementVersionGetResult>(raw,'get',{requirementId,requirementVersionId})
      if(!result.ok||!result.version)throw new Error(`需求 ${requirementId} 生效版本不可核验`)
      version=result.version
    }
    if(version.requirementVersionId!==requirementVersionId||workspaceIdentity(config.workspaceRoot)!==workspaceIdentity(this.snapshot().workspaceRoot))throw new Error('需求版本读取范围已变化')
    return requirementVersionBinding(requirementId,version)
  }
  private async verifyFormalRequirementExecution(execution:FormalRunRequirementExecution,config:RuntimeConfig,projectId:string,projectRoot:string):Promise<boolean>{
    if(workspaceIdentity(this.snapshot().workspaceRoot)!==workspaceIdentity(config.workspaceRoot))return false
    const currentProject=await this.query<ProjectView>('project',['--project',projectId],new AbortController().signal,{...config})
    if(currentProject.project.id!==projectId||workspaceIdentity(currentProject.project.projectRoot)!==workspaceIdentity(projectRoot))return false
    const bindings:FormalRunRequirementExecution['scope']['bindings']=[],unboundRequirementIds:string[]=[]
    const ids=[...new Set([...execution.scope.bindings.map(row=>row.requirementId),...execution.scope.unboundRequirementIds])].sort()
    for(const id of ids){const binding=await this.readActiveRequirementBinding(projectId,id,config);if(binding)bindings.push(binding);else unboundRequirementIds.push(id)}
    return workspaceIdentity(this.snapshot().workspaceRoot)===workspaceIdentity(config.workspaceRoot)&&sameRequirementScope(execution.scope,{bindings,unboundRequirementIds})
  }
  @Remote('requirementDeliveryTrace')
  async requirementDeliveryTrace(projectId:string,requirementId:string,cursor:string|undefined,limit:number|undefined,signal:AbortSignal):Promise<RequirementDeliveryTrace>{
    assertAgentRemoteCall('requirementDeliveryTrace',this.ctx)
    await this.ready()
    const config=this.snapshot()
    return this.projectOperation(config,projectId,async()=>{
    const project=await this.query<ProjectView>('project',['--project',projectId],signal,{...config})
    const assets=await this.query<AssetView>('assets',['--project',projectId],signal,{...config})
    if(project.project.id!==projectId||assets.projectId!==projectId||!assets.requirements.some(row=>row.id===requirementId))throw errorOf(new Error('当前项目需求不存在或资产不可读'))
    if(!internalRegistry.has('superagent-read'))throw errorOf(new Error('任务追溯服务未就绪'))
    const port=internalRegistry.require<RawSuperagent>('superagent-read')
    if(!port.requirementTrace)throw errorOf(new Error('任务追溯服务未就绪'))
    signal.throwIfAborted()
    if(workspaceIdentity(this.snapshot().workspaceRoot)!==workspaceIdentity(config.workspaceRoot))throw errorOf(new Error('项目工作区已发生变化'))
    return {...port.requirementTrace(projectId,project.project.projectRoot,requirementId,cursor,limit),assetDiagnosticsCount:assets.errors.length}
    })
  }
  @Remote('requirementVersionList')
  async requirementVersionList(request:RequirementVersionListRequest):Promise<RequirementVersionListResult>{
    assertAgentRemoteCall('requirementVersionList',this.ctx)
    const body={action:'list',requirementId:request.requirementId,limit:request.limit,cursor:request.cursor};const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,losslessOf(body) as Record<string,unknown>,undefined,false);return requirementVersionResult<RequirementVersionListResult>(raw,'list')}
  @Remote('requirementVersionCreateDraft')
  async requirementVersionCreateDraft(request:RequirementVersionCreateDraftRequest):Promise<RequirementVersionCreateDraftResult>{
    assertAgentRemoteCall('requirementVersionCreateDraft',this.ctx)
    const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'create-draft',request:objectWithout(request as unknown as Record<string,unknown>,['projectId'])});return requirementVersionResult<RequirementVersionCreateDraftResult>(raw,'create-draft')}
  @Remote('requirementVersionCompare')
  async requirementVersionCompare(request:RequirementVersionCompareRequest):Promise<RequirementVersionCompareResult>{
    assertAgentRemoteCall('requirementVersionCompare',this.ctx)
    const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'compare',fromVersionId:request.fromVersionId,toVersionId:request.toVersionId},undefined,false);return requirementVersionResult<RequirementVersionCompareResult>(raw,'compare')}
  @Remote('requirementVersionRestoreAsDraft')
  async requirementVersionRestoreAsDraft(request:RequirementVersionRestoreAsDraftRequest):Promise<RequirementVersionRestoreAsDraftResult>{
    assertAgentRemoteCall('requirementVersionRestoreAsDraft',this.ctx)
    const body=objectWithout(request as unknown as Record<string,unknown>,['projectId','requirementVersionId']);const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'restore-as-draft',requirementVersionId:request.requirementVersionId,request:body});return requirementVersionResult<RequirementVersionRestoreAsDraftResult>(raw,'restore-as-draft')}
  @Remote('requirementVersionApprove')
  async requirementVersionApprove(request:RequirementVersionApproveRequest):Promise<RequirementVersionApproveResult>{
    assertAgentRemoteCall('requirementVersionApprove',this.ctx)
    if(callerSessionId())throw new Error('Only a human can approve a requirement version');const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'approve',requirementVersionId:request.requirementVersionId,request:losslessOf(request.request) as Record<string,unknown>});return requirementVersionResult<RequirementVersionApproveResult>(raw,'approve')}
  @Remote('requirementVersionActivationPreflight')
  async requirementVersionActivationPreflight(request:RequirementVersionActivationPreflightRequest):Promise<RequirementVersionActivationPreflightResult>{
    assertAgentRemoteCall('requirementVersionActivationPreflight',this.ctx)
    const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'activation-preflight',requirementVersionId:request.requirementVersionId},undefined,false);return requirementVersionResult<RequirementVersionActivationPreflightResult>(raw,'activation-preflight')}
  @Remote('requirementVersionActivate')
  async requirementVersionActivate(request:RequirementVersionActivateRequest):Promise<RequirementVersionActivateResult>{
    assertAgentRemoteCall('requirementVersionActivate',this.ctx)
    if(callerSessionId())throw new Error('Only a human can activate a requirement version')
    const raw=await this.payload<Record<string,unknown>>('requirement-versions',request.projectId,{action:'activate',requirementVersionId:request.requirementVersionId,request:losslessOf(request.request) as Record<string,unknown>})
    if(raw.ok===true&&raw.eventDeliveryPending===true&&typeof raw.deliveryEventId==='string'&&internalRegistry.has('requirement-activation-receiver')){
      // A committed version is not a delivered event. Only the receiver's durable receipt and exact Python acknowledgement may clear pending.
      const receiptId=await internalRegistry.require<RequirementActivationReceiverPort>('requirement-activation-receiver').deliver(request.projectId,raw.deliveryEventId).catch(()=>undefined)
      if(receiptId){
        raw.eventDeliveryPending=false
        raw.deliveryReceiptId=receiptId
        if(Array.isArray(raw.warnings))raw.warnings=raw.warnings.filter(item=>typeof item!=='string'||!item.startsWith('SuperAgent 执行绑定和事件投递')&&!item.startsWith('启用事件尚未收到 SuperAgent'))
      }
    }
    return requirementVersionResult<RequirementVersionActivateResult>(raw,'activate')}
  @Remote('entityPatch')
  async entityPatch(request:EntityPatch):Promise<EntityWriteResult>{
    assertAgentRemoteCall('entityPatch',this.ctx)
    return entityWriteResult(await this.payload<Record<string,unknown>>('entity-patch',request.projectId,{...request,changes:changesOf(request.changes)}))}
  @Remote('writePreview')
  async writePreview(request:WritePreviewRequest):Promise<WritePreviewResult>{
    assertAgentRemoteCall('writePreview',this.ctx)
    return writePreviewResult(await this.payload<Record<string,unknown>>('write-preview',request.projectId,{...request,changes:changesOf(request.changes)},undefined,false))}
  @Remote('validateEntity')
  async validateEntity(request:EntityValidationRequest):Promise<EntityWriteResult>{
    assertAgentRemoteCall('validateEntity',this.ctx)
    return entityWriteResult(await this.payload<Record<string,unknown>>('validate-entity',request.projectId,request.changes===undefined?{...request}:{...request,changes:changesOf(request.changes)},undefined,false))}
  private issueStore():IssuesSettingsManager {
    if(!this.issues)throw new Error('Issues 同步设置尚未初始化，请稍后重试。')
    return this.issues
  }
  /** 从项目仓库信息（TEST_PROJECT.yaml 的 source.remote.url，经影响分析投影）推导 owner/repo。 */
  private async deriveIssuesRepository(config:RuntimeConfig,projectId:string):Promise<string> {
    const impact=await this.query<ImpactView>('impact',['--project',projectId,'--input'],new AbortController().signal,config,{})
    return repositoryFromRemote(impact.source?.url??'')
  }
  private async issuesView(config:RuntimeConfig,projectId:string,repositoryOverride?:string):Promise<IssuesSyncView> {
    const record=this.issueStore().get(workspaceIdentity(config.workspaceRoot),projectId)
    const repository=repositoryOverride!==undefined?repositoryOverride:record.repository||await this.deriveIssuesRepository(config,projectId).catch(()=>'')
    const view:IssuesSyncView={settings:{...issuesSettingsOf(record),repository},repositorySource:record.repository?'configured':repository?'derived':'missing',imported:record.imported,skipped:record.skipped}
    if(record.lastSyncAt)view.lastSyncAt=record.lastSyncAt
    if(record.lastError)view.lastError=record.lastError
    return view
  }
  /** 一次同步：失败写 lastError 并原样返回，导入计数只统计真实写入；绝不自动改需求或转需求。 */
  private async runIssuesSync(config:RuntimeConfig,projectId:string):Promise<IssuesSyncView> {
    const workspaceRoot=workspaceIdentity(config.workspaceRoot)
    const manager=this.issueStore()
    const recordOutcome=async(outcome:{keys?:string[];imported:number;skipped:number;error?:string},repository?:string):Promise<IssuesSyncView>=>{
      await manager.record(workspaceRoot,projectId,outcome)
      return this.issuesView(config,projectId,repository)
    }
    try{await this.registered(config,projectId)}catch(error){return recordOutcome({imported:0,skipped:0,error:messageOf(error)},'')}
    const record=manager.get(workspaceRoot,projectId)
    // 关闭同步时不偷偷拉取：显式请求也按配置拒绝，页面与工具拿到同一条可读原因。
    if(record.mode==='off')return recordOutcome({imported:0,skipped:0,error:'Issues 同步已关闭：请先把同步模式改为手动或自动。'})
    let repository=record.repository
    if(!repository){
      try{repository=await this.deriveIssuesRepository(config,projectId)}
      catch(error){return recordOutcome({imported:0,skipped:0,error:messageOf(error)},'')}
    }
    if(!repository)return recordOutcome({imported:0,skipped:0,error:'未配置 GitHub 仓库：请先填写 owner/repo（例如 T-tang-tao/dsh-workbench）。'},'')
    let issues:GhIssue[]
    try{issues=await listGitHubIssues(repository,record.labels)}
    catch(error){return recordOutcome({imported:0,skipped:0,error:messageOf(error)},repository)}
    if(issues.some(issue=>!issueBelongsToRepository(issue,repository)))return recordOutcome({imported:0,skipped:0,error:'GitHub Issue 来源仓库或编号不一致，已拒绝本次导入。'},repository)
    // Read the project ledger, not the bounded settings cache, as the fast path.
    // The durable Python writer repeats the same check under its lock for races
    // and lost Host acknowledgements; failure to read here cannot cause duplicates.
    const existing=new Set<string>()
    try{
      const view=await this.query<{feedback?:FeedbackRow[]}>('feedback',['--project',projectId],new AbortController().signal,config)
      for(const row of view.feedback??[]){const key=issueKeyFromFeedback(row);if(key)existing.add(key)}
    }catch{/* Python owns idempotency even if the snapshot is unavailable */}
    const keys:string[]=[]
    let imported=0
    let skipped=0
    for(const issue of issues){
      const key=issueExternalKey(repository,issue.number)
      if(existing.has(key)){keys.push(key);skipped++;continue}
      try {
        const created=await this.ledgerWrite('create-feedback',projectId,{projectId,title:issueTitle(issue),description:issueDescription(issue),severity:'medium',source:issueSource(repository,issue.number),externalKey:key},config)
        if(created.ok!==true)throw new Error(`${created.errorCode??'ERROR'}：${created.errorMessage??'Issue 导入失败'}`)
        const importedRow = created.rowJson ? JSON.parse(created.rowJson) as {replayedExternal?:boolean} : undefined
        keys.push(key);existing.add(key)
        if(importedRow?.replayedExternal===true)skipped++;else imported++
      } catch(error) {
        // 已导入的保留；剩余不再尝试，错误如实返回，不把失败计成成功。
        return recordOutcome({keys,imported,skipped,error:`导入 Issue #${issue.number} 失败：${messageOf(error)}`},repository)
      }
    }
    return recordOutcome({keys,imported,skipped},repository)
  }
  /** 同一项目同时只跑一次同步：并发请求共享同一个 Promise，不重复调用 gh。 */
  private syncIssuesInternal(config:RuntimeConfig,projectId:string):Promise<IssuesSyncView> {
    const scope=this.cacheScope(config,projectId)
    const running=this.issueSyncs.get(scope)
    if(running)return running
    const run=this.runIssuesSync(config,projectId).finally(()=>{if(this.issueSyncs.get(scope)===run)this.issueSyncs.delete(scope)})
    this.issueSyncs.set(scope,run)
    return run
  }
  /** 自动模式入口：复用 scheduleTick，距上次尝试不足间隔就跳过；失败由 record 记 lastError，下次按间隔再试。 */
  private async issuesAutoSync(config:RuntimeConfig,projectId:string):Promise<void> {
    if(!this.issues)return
    const record=this.issues.get(workspaceIdentity(config.workspaceRoot),projectId)
    if(record.mode!=='auto')return
    const attempted=Date.parse(record.lastAttemptAt)
    if(Number.isFinite(attempted)&&Date.now()-attempted<record.intervalMinutes*60_000)return
    await this.syncIssuesInternal(config,projectId)
  }
  @Remote('issuesSettings')
  async issuesSettings(projectId:string):Promise<IssuesSyncView> {
    assertAgentRemoteCall('issuesSettings',this.ctx)
    await this.ready()
    if(!projectId?.trim())throw errorOf(new Error('projectId is required'))
    try{return await this.issuesView(this.snapshot(),projectId)}
    catch(error){throw errorOf(error)}
  }
  @Remote('setIssuesSettings')
  async setIssuesSettings(request:IssuesSettingsWrite):Promise<IssuesSyncView> {
    assertAgentRemoteCall('setIssuesSettings',this.ctx)
    await this.ready()
    if(!request.projectId?.trim())throw errorOf(new Error('projectId is required'))
    const config=this.snapshot()
    try {
      await this.registered(config,request.projectId)
      await this.issueStore().patch(workspaceIdentity(config.workspaceRoot),request.projectId,request)
      return await this.issuesView(config,request.projectId)
    } catch(error) { throw errorOf(error) }
  }
  @Remote('syncIssues')
  async syncIssues(projectId:string):Promise<IssuesSyncView> {
    assertAgentRemoteCall('syncIssues',this.ctx)
    await this.ready()
    if(!projectId?.trim())throw errorOf(new Error('projectId is required'))
    try{return await this.syncIssuesInternal(this.snapshot(),projectId)}
    catch(error){throw errorOf(error)}
  }
  @Remote('createDefect')
  async createDefect(request:DefectWrite):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('createDefect',this.ctx)
    return this.ledgerWrite('create-defect',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('updateDefect')
  async updateDefect(request:DefectUpdate):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('updateDefect',this.ctx)
    return this.ledgerWrite('update-defect',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('listProposals')
  async listProposals(projectId:string,signal:AbortSignal):Promise<{proposals:ProposalRow[]}>{
    assertAgentRemoteCall('listProposals',this.ctx)
    return (await this.cachedQuery<{proposals:ProposalRow[]}>('proposals',['--project',projectId],projectId,signal)).value}
  @Remote('createProposal')
  async createProposal(request:ProposalWrite):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('createProposal',this.ctx)
    return this.ledgerWrite('create-proposal',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('updateProposal')
  async updateProposal(request:ProposalUpdate):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('updateProposal',this.ctx)
    return this.ledgerWrite('update-proposal',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('reviseProposal')
  async reviseProposal(request:ProposalReviseRequest):Promise<LedgerWriteResult>{
    assertAgentRemoteCall('reviseProposal',this.ctx)
    return this.ledgerWrite('revise-proposal',request.projectId,request as unknown as Record<string,unknown>)}
  @Remote('refresh')
  async refresh(projectId:string):Promise<RefreshView>{
    assertAgentRemoteCall('refresh',this.ctx)
    if(!projectId.trim())throw errorOf(new Error('projectId is required'))
    this.invalidate(this.cacheScope(this.snapshot(),projectId))
    return {invalidated:true}
  }
  @Remote('check')
  async check(projectId:string,env:string,probe:boolean,signal:AbortSignal):Promise<CheckView>{
    assertAgentRemoteCall('check',this.ctx)
    const config=this.snapshot();const check=()=>this.query<CheckView>('check',['--project',projectId,'--env',env,...probe?['--probe']:[]],signal,config)
    return probe?this.projectOperation(config,projectId,check,'execution'):check()
  }
  @Remote('audit')
  async audit(projectId:string,signal:AbortSignal):Promise<CheckView>{
    assertAgentRemoteCall('audit',this.ctx)
    return this.query('audit',['--project',projectId],signal)}
  @Remote('collect')
  async collect(request:CollectRequest,signal:AbortSignal):Promise<CollectionView>{
    assertAgentRemoteCall('collect',this.ctx)
    return this.projectOperation(this.snapshot(),request.projectId,async()=>{
      const result=await this.cachedQuery<CollectionView>('collect',collectArgs(request),request.projectId,signal,request.refresh)
      return {...result.value,cacheHit:result.cacheHit}
    },'execution')
  }
  @Remote('preview')
  async preview(request:RunRequest):Promise<CommandView>{
    assertAgentRemoteCall('preview',this.ctx)
    try{const config=this.snapshot();config.pythonExecutable=await this.pythonExecutable();return runCommand(config,request,`run-${randomUUID()}`)}catch(error){throw errorOf(error)}}
  private async startTask(request: RunRequest, workRunId?: string, timeoutMs?: number): Promise<TaskView> {
    await this.ready()
    try {
      if(this.closing)throw new Error('Workbench is stopping')
      const config=this.snapshot()
      const task=await this.projectOperation(config,request.projectId,async()=>{
        // 先完成项目登记校验，再等待 Runtime；未登记项目仍返回「未登记」而不是安装错误。
        config.pythonExecutable=await this.pythonExecutable()
        const project=await this.query<ProjectView>('project',['--project',request.projectId],new AbortController().signal,config)
        let originalEnv=request.env
        if(request.selection==='rerun-failed') {
          const history=await this.query<RunView[]>('history',['--project',request.projectId],new AbortController().signal,config)
          const run=history.find(run=>run.runId===request.rerunFailed)
          if(!run)throw new Error(`原运行不存在：${request.rerunFailed}`)
          originalEnv=run.env
          if(originalEnv!==request.env)throw new Error(`失败重跑必须使用原环境 ${originalEnv}，请重新准备重跑。`)
        }
        if(!project.environments.some(env=>env.id===originalEnv))throw new Error(`原环境已不存在：${originalEnv}。请重新创建环境或选择新的测试范围。`)
        const signal=new AbortController().signal
        const health=await this.query<EnvironmentHealth>('env-health',['--project',request.projectId,'--env',originalEnv],signal,config)
        if(!health.passed||health.stale){
          if(!overrideValid(request.environmentOverride,health))throw new RemoteError('dev-workbench/environment-blocked',blockedMessage(health),{health})
          request={...request,environmentOverride:completeOverride(request.environmentOverride!,health,callerSessionId()??'page')}
        }else if(request.environmentOverride){
          request={...request,environmentOverride:undefined}
        }
        const caller=callerSessionId()
        const readPort=caller&&internalRegistry.has('superagent-read')?internalRegistry.require<RawSuperagent>('superagent-read'):undefined
        const requirementExecution=caller?await readPort?.formalRunRequirementScope?.(caller,request.projectId,project.project.projectRoot):undefined
        if(requirementExecution&&!readPort?.formalRunSourceLocation)throw new Error('正式运行源码身份服务尚未就绪')
        const isolatedSource=caller?await readPort?.formalRunSourceLocation?.(caller,request.projectId,project.project.projectRoot):undefined
        const sourceLocation=isolatedSource&&caller?{...isolatedSource,verify:async()=>{
          const current=await readPort?.formalRunSourceLocation?.(caller,request.projectId,project.project.projectRoot)
          return !!current&&workspaceIdentity(this.snapshot().workspaceRoot)===workspaceIdentity(config.workspaceRoot)&&workspaceIdentity(current.checkoutPath)===workspaceIdentity(isolatedSource.checkoutPath)&&workspaceIdentity(current.projectRoot)===workspaceIdentity(isolatedSource.projectRoot)
        }}:project.sourceCheckoutPath?{checkoutPath:project.sourceCheckoutPath,projectRoot:project.project.projectRoot}:undefined
        return this.manager.start(request,config,workRunId,timeoutMs,sourceLocation,requirementExecution?{execution:requirementExecution,verify:()=>this.verifyFormalRequirementExecution(requirementExecution,config,request.projectId,project.project.projectRoot)}:undefined,project.project.projectRoot&&project.project.path?{projectRoot:project.project.projectRoot,projectPath:project.project.path}:undefined)
      },'execution')
      this.invalidate(this.cacheScope({...this.snapshot(),workspaceRoot:task.workspaceRoot},task.projectId))
      void this.manager.wait(task.taskId).then(()=>this.observeTerminal(this.manager.task(task.taskId))).catch(()=>{})
      return task
    }catch(error){throw errorOf(error)}
  }

  @Remote('start')
  async start(request:RunRequest):Promise<TaskView>{
    assertAgentRemoteCall('start',this.ctx)
    return this.startTask(request)
  }
  @Remote('stop')
  async stop(taskId:string):Promise<TaskView>{
    assertAgentRemoteCall('stop',this.ctx)
    await this.ready();try{return this.observeTerminal(await this.manager.stop(taskId))}catch(error){throw errorOf(error)}}
  @Remote('history')
  async history(projectId:string,signal:AbortSignal):Promise<RunView[]>{
    assertAgentRemoteCall('history',this.ctx)
    return this.query('history',['--project',projectId],signal)}
  @Remote('historyPage')
  async historyPage(request:HistoryRequest,signal:AbortSignal):Promise<HistoryPage>{
    assertAgentRemoteCall('historyPage',this.ctx)
    if(!Number.isSafeInteger(request.offset)||request.offset<0)throw errorOf(new Error('offset must be a non-negative integer'))
    if(!Number.isSafeInteger(request.limit)||request.limit<1||request.limit>100)throw errorOf(new Error('limit must be an integer between 1 and 100'))
    return this.query('history-page',['--project',request.projectId,'--offset',String(request.offset),'--limit',String(request.limit)],signal)
  }
  /** Internal scope proof for registered tools; not a public Remote field. */
  toolTaskProjectIdentity(taskId:string):import('./tasks.ts').TaskProjectIdentity|undefined {
    return this.manager.record(taskId).projectIdentity
  }
  @Remote('task')
  async task(taskId:string):Promise<TaskView>{
    assertAgentRemoteCall('task',this.ctx)
    await this.ready();try{return this.observeTerminal(this.manager.task(taskId))}catch{throw new RemoteError('dev-workbench/task-not-found',`Task not found: ${taskId}`,{taskId})}}
  @Remote('logs')
  async logs(taskId:string,cursor:number):Promise<LogView>{
    assertAgentRemoteCall('logs',this.ctx)
    await this.ready();try{return await this.manager.logs(taskId,cursor)}catch(error){throw errorOf(error)}}
  @Remote('artifact')
  async artifact(projectId:string,runId:string,name:string,signal:AbortSignal):Promise<ArtifactView>{
    assertAgentRemoteCall('artifact',this.ctx)
    return this.query('artifact',['--project',projectId,'--run-id',runId,'--name',name],signal)}
}
export const name='dev-workbench'
export const inject=['subprocess','storageDomain','tools']
export function apply(ctx:Context,config:Config):void {
  // 预设作用域只挂工具：Agent 预设是独立插件作用域，全局工具不可见，但服务仍用宿主已注册的那一份。
  if (config.toolsOnly) {
    const service=internalRegistry.has('testWorkbench-service')
      ? internalRegistry.require<TestWorkbench>('testWorkbench-service')
      : ctx.get('testWorkbench') as unknown as TestWorkbench | undefined
    if(!service)throw new Error('dsh-dev-workbench toolsOnly 预设需要宿主先注册 testWorkbench 服务')
    ctx.effect(()=>{
      let dispose:(()=>void)|undefined
      let cancelled=false
      void registerPresetTools(ctx,service,packageRoot).then(result=>{if(cancelled)result();else dispose=result})
      return ()=>{cancelled=true;dispose?.()}
    },'dev-workbench: preset tools')
    return
  }
  // 单一 host 入口：TestWorkbench 先注册（构造函数内 provide 内部端口），再注册 SuperAgent。
  ctx.plugin(TestWorkbench,config)
  applySuperagent(ctx,config)
}
