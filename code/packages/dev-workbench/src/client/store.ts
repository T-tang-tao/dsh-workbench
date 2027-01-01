import type { ArtifactView, AssetView, AutomationView, AutomationWrite, CheckView, CollectionView, CollectRequest, CommandView, DefectUpdate, DefectWrite, DocumentContent, DocumentList, FeedbackUpdate, FeedbackWrite, HistoryPage, ImpactView, OpenApiPreview, OverviewView, ProjectView, ProposalUpdate, ProposalWrite, ProposalReviseRequest, RunRequest, RunView, TaskView, VersionTestPlan, WorkspaceView, CockpitView, ProjectInitDraft, ProjectInitDraftPatch, ProjectInitProgress, ProjectInitResult, ProjectInitSource, ProjectInitSourceScan, ProjectInitRepository, ProjectGitTopology, ProjectGitTopologyView, GithubRepository, ProjectInitRecovery } from '../shared/api.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { domainOf, domains, firstSection, type DomainId, type SectionId } from './navigation.js'
import { appendLogs, emptyLogs, executionLevels, executionSuites, initialFilters, runRequest, terminal, type Filters, type LogState } from './model.js'
import type { ProjectMigrateResult } from '../shared/api.js'
import type { FileView, FileUploadBeginRequest, FileUploadRequest, FileUploadChunkRequest, FileUploadSession, FileReadRequest, FileDeleteRequest, FileChunk, EnvironmentView, EnvironmentDocument, EnvironmentWrite, EnvironmentHealth, EnvironmentOverride } from '../shared/api.js'
import type { ProductDocsView, ProductDocReviewRequest, ProductDocCommitRequest, DocumentHistoryResult, DocumentBaselineResult, DocumentVersionResult, PrStatusResult, ReleasesView, ReleasePlanWrite, ReleaseStatusWrite, ProductDocsBaselineView, RuntimeStatus } from '../shared/api.js'

/** 宿主 busy 错误表示写锁被占用、本次操作没有执行：这类错误可以安全重试。 */
function busyError(error: unknown): boolean { return /正忙|\bbusy\b/i.test(errorText(error)) }

/** 收集结果的 errors 里也可能只有项目写锁被占用（busy）：这类错误不代表用例有问题，等锁释放后重试即可。 */
function busyErrors(errors: readonly string[]): boolean { return errors.some(error => /正忙|\bbusy\b/i.test(error)) }

/** 兼容旧调用：页面标识收敛为域内子页标识。 */
export type PageId = SectionId
/** 每个域记住自己最后停留的子页，切换域再回来不会跳回首屏。 */
export function initialSections(): Record<DomainId, SectionId> {
  return Object.fromEntries(domains.map(domain => [domain.id, firstSection(domain.id)])) as Record<DomainId, SectionId>
}
const sameSections = (left: Record<DomainId, SectionId>, right: Record<DomainId, SectionId>): boolean => domains.every(domain => left[domain.id] === right[domain.id])
/** 反馈 FB-20261031-033：整页刷新后项目选择回退到工作区默认项目。这里按工作区记住用户最后一次
 *  手动选中的项目，刷新后优先恢复；只有该记忆失效（项目被移除）时才回退到 defaultProjectId。 */
import { canConfirmInitDefaults } from './desktop-retest.js'

const projectMemoryKey = (workspaceRoot: string): string => `dsh.workbench.project:${workspaceRoot}`
function readProjectMemory(workspaceRoot: string): string {
  try { return (globalThis.localStorage?.getItem(projectMemoryKey(workspaceRoot)) || '').trim() } catch { return '' }
}
function writeProjectMemory(workspaceRoot: string, projectId: string): void {
  try {
    if (projectId) globalThis.localStorage?.setItem(projectMemoryKey(workspaceRoot), projectId)
    else globalThis.localStorage?.removeItem(projectMemoryKey(workspaceRoot))
  } catch { /* 隐私模式/禁用存储时忽略：只是少了一次记忆 */ }
}
/** lifecycle 是需求页的生命周期分桶（draft / active / other），只有需求页会读它。 */
const emptyViewFilter: ViewFilter = Object.freeze({ query: '', module: '', status: '', priority: '' })
export interface ViewFilter { query: string; module: string; status: string; priority: string; lifecycle?: string }
export interface CollectionSnapshot { key: string; request: CollectRequest; value: CollectionView; elapsedMs: number; localCacheHit?: boolean }
export interface CheckSnapshot { title: string; result: CheckView; env: string; at: string; probe: boolean }
export interface ArtifactSnapshot { runId: string; name: string; data?: ArtifactView; error?: string; inspection?: RunView }
export interface PendingFileCleanup { workspaceRoot: string; projectId: string; uploadId: string; name: string; error: string; cleaning: boolean }
/** 建项弹窗第一屏只选来源；名称、ID 与技术栈由 Agent 在会话里与用户确认。 */
export interface ProjectDialog { mode: 'init' | 'remove'; source: ProjectInitSource; brief: string; name: string; id: string; path: string; remoteUrl: string; branch: string; assetsDir: string; scan?: ProjectInitSourceScan; error: string; deleteFiles: boolean; projectId?: string; repository?: ProjectInitRepository | null; repositorySuggested?: { name?: string; id?: string }; repositories?: GithubRepository[]; repositoriesError?: string; codeSource?: 'github' | 'paste' | 'local' | 'remote-only'; assetSource?: 'skeleton' | 'clone' | 'local' | 'preserve'; assetRemoteUrl?: string; assetBranch?: string; gitTopology?: ProjectGitTopology }
/** 建项会话：原生会话与右栏初始化面板共享同一个 initId；工作区用于阻止跨工作区误恢复。 */
export interface ProjectInitSession { initId: string; sessionId: string; workspaceRoot: string; source: ProjectInitSource; brief: string; path: string; remoteUrl: string; branch: string; assetsDir: string; status?: ProjectInitProgress; newlyStarted?: boolean; registeredDuringSession?: boolean; error: string; executing: boolean; planInvalidated: boolean; planEdits?: ProjectInitDraft; planEditsDirty: boolean; repositoryNameWithOwner?: string; localCodePath?: string; codeSource?: ProjectDialog['codeSource']; assetSource?: ProjectDialog['assetSource']; assetRemoteUrl?: string; assetBranch?: string; gitTopology?: ProjectGitTopology }
/** Unknown restored, failed, canceled, interrupted and completed sessions are view-only. */
export function canComposeProjectInitialization(session: Pick<ProjectInitSession,'initId'|'status'|'newlyStarted'|'error'>): boolean {
  if (session.error) return false
  if (!session.status) return session.newlyStarted === true
  return session.status.initId === session.initId && session.status.state === 'prepared' && !session.status.cancelRequested
}
export function canCancelProjectInitialization(session: Pick<ProjectInitSession,'initId'|'status'|'newlyStarted'|'error'>): boolean {
  if (canComposeProjectInitialization(session)) return true
  return !session.error && session.status?.initId === session.initId && session.status.state === 'running' && !session.status.cancelRequested
}

export interface WorkbenchState {
  workspace?: WorkspaceView; project?: ProjectView; assets?: AssetView; filters: Filters
  collection?: CollectionSnapshot; selected: string[]; selection: RunRequest['selection']; rerun: string; runPlan?: { id: string; name: string }; preview?: CommandView
  task?: TaskView; hostTask?: TaskView; logs: LogState; history?: HistoryPage; historyError?: string; check?: CheckSnapshot; probe?: CheckSnapshot
  artifact?: ArtifactSnapshot; loading: readonly string[]; error: string; notice: string; noticeTone: 'success' | 'warning'
  viewFilters: Record<string, ViewFilter>; caseTab: 'functional' | 'automation' | 'executable'; overviewProjectIds: string[]
  overview?: OverviewView; automation?: AutomationView; impact?: ImpactView; openApiPreview?: OpenApiPreview; releases?: ReleasesView; productDocsBaseline?: ProductDocsBaselineView
  projectDialog?: ProjectDialog; projectInit?: ProjectInitSession; contextGeneration: number
  scenarioFocusByProject?: Readonly<Record<string, string>>
  files?: FileView; environments?: EnvironmentView
  /** 当前选中环境最近一次健康检测；未检测过时缺省，页面不得显示为健康。 */
  environmentHealth?: EnvironmentHealth
  /** 正式执行前被门禁拦下的健康结论；存在时页面显示阻断弹窗。 */
  environmentBlock?: EnvironmentHealth
  sections: Record<DomainId, SectionId>; automationTab: 'api' | 'scenario'
  documents?: DocumentList; documentsError?: string; document?: DocumentContent; tasks?: TaskView[]; projectGit?: ProjectGitTopologyView; projectGitError?: string
  cockpit?: CockpitView
  pendingFileCleanups: PendingFileCleanup[]
  migration?: ProjectMigrateResult
  /** 工作空间的项目分区等页面要求 Agent Center 打开指定项目/需求的一次性交接目标；消费后清空。 */
  agentCenterTarget?: AgentCenterTarget
  /** 扩展页 used-by 的一次性交接：打开团队画布并选中该 Agent。 */
  teamAgentTarget?: string
  /** Workbench 托管 Python Runtime 的当前状态；安装中输入框轮询刷新，失败后保留供诊断。 */
  runtime?: RuntimeStatus
}

/** 跨页面打开项目画布/需求详情的一次性目标；不写入 URL，也不改变工作台当前项目。 */
export interface AgentCenterTarget { projectId: string; ticketId?: string }

const PROJECT_INIT_STORAGE_PREFIX = 'dsh-dev-workbench.project-init.v1:'
type ProjectInitContext = Pick<ProjectInitSession, 'initId' | 'sessionId' | 'workspaceRoot' | 'source' | 'brief' | 'path' | 'remoteUrl' | 'branch' | 'assetsDir' | 'repositoryNameWithOwner' | 'localCodePath' | 'codeSource' | 'assetSource' | 'assetRemoteUrl' | 'assetBranch' | 'gitTopology'> & { suggestedName?: string; suggestedId?: string }
const PROJECT_INIT_SOURCES: readonly ProjectInitSource[] = ['unified', 'existing', 'repository', 'remote-code-separate-docs', 'unsure']

/** 浏览器本地存储只保存会话关联与首屏输入；Host 状态和冻结计划始终按 initId 重新读取。 */
function projectInitStorage(): Storage | undefined {
  try { return (globalThis as typeof globalThis & { localStorage?: Storage }).localStorage } catch { return undefined }
}
function projectInitStorageKey(sessionId: string): string { return `${PROJECT_INIT_STORAGE_PREFIX}${sessionId}` }
function readProjectInitContext(sessionId: string): ProjectInitContext | undefined {
  if (!sessionId) return undefined
  const storage = projectInitStorage(); if (!storage) return undefined
  try {
    const parsed = JSON.parse(storage.getItem(projectInitStorageKey(sessionId)) || '') as Record<string, unknown>
    if (parsed.schemaVersion !== 1 || parsed.sessionId !== sessionId || typeof parsed.initId !== 'string' || typeof parsed.workspaceRoot !== 'string' || !PROJECT_INIT_SOURCES.includes(parsed.source as ProjectInitSource) || typeof parsed.brief !== 'string' || typeof parsed.path !== 'string' || typeof parsed.remoteUrl !== 'string' || typeof parsed.branch !== 'string' || typeof parsed.assetsDir !== 'string') return undefined
    return { initId: parsed.initId, sessionId, workspaceRoot: parsed.workspaceRoot, suggestedName: typeof parsed.suggestedName === 'string' ? parsed.suggestedName : undefined, suggestedId: typeof parsed.suggestedId === 'string' ? parsed.suggestedId : undefined, source: parsed.source as ProjectInitSource, brief: parsed.brief, path: parsed.path, remoteUrl: parsed.remoteUrl, branch: parsed.branch, assetsDir: parsed.assetsDir, repositoryNameWithOwner: typeof parsed.repositoryNameWithOwner === 'string' ? parsed.repositoryNameWithOwner : undefined, localCodePath: typeof parsed.localCodePath === 'string' ? parsed.localCodePath : undefined, codeSource: parsed.codeSource === 'github' || parsed.codeSource === 'paste' || parsed.codeSource === 'local' || parsed.codeSource === 'remote-only' ? parsed.codeSource : undefined, assetSource: parsed.assetSource === 'skeleton' || parsed.assetSource === 'clone' || parsed.assetSource === 'local' || parsed.assetSource === 'preserve' ? parsed.assetSource : undefined, assetRemoteUrl: typeof parsed.assetRemoteUrl === 'string' ? parsed.assetRemoteUrl : undefined, assetBranch: typeof parsed.assetBranch === 'string' ? parsed.assetBranch : undefined, gitTopology: parsed.gitTopology === 'dual' || parsed.gitTopology === 'preserve' || parsed.gitTopology === 'skip' ? parsed.gitTopology : 'single' }
  } catch { return undefined }
}
function persistProjectInitContext(context: ProjectInitContext): void {
  const storage = projectInitStorage(); if (!storage) return
  try { storage.setItem(projectInitStorageKey(context.sessionId), JSON.stringify({ schemaVersion: 1, ...context })) } catch { /* 存储不可用时仍允许当前页面继续工作。 */ }
}
function sameWorkspaceRoot(left: string, right: string): boolean {
  const normalize = (value: string): string => {
    const path = value.trim().replace(/[\\/]+$/, '')
    return /^[a-z]:/i.test(path) ? path.toLowerCase() : path
  }
  return normalize(left) === normalize(right)
}

export function collectionKey(request: CollectRequest): string {
  return JSON.stringify([request.projectId, request.env, request.suite, request.level, request.keyword?.trim() || ''])
}

/** 产品文档状态的只读投影：随 assets 快照一起读取，页面不再单独发请求。 */
export function productDocsView(state: WorkbenchState): ProductDocsView | undefined {
  return state.assets?.productDocs
}

/** Host polls repeat the same task; keep the previous snapshot reference when nothing changed. */
const sameTask = (left?: TaskView, right?: TaskView): boolean => left === right || (!!left && !!right && left.taskId === right.taskId && left.status === right.status && left.finishedAt === right.finishedAt && left.archiveComplete === right.archiveComplete && left.effectivePass === right.effectivePass && left.message === right.message && left.exitCode === right.exitCode)

/** Profile-owned read model: module unmounts never discard queries or restart pytest. */
export class WorkbenchStore {
  private state: WorkbenchState = { filters: { ...initialFilters }, selected: [], selection: 'selected', rerun: '', logs: emptyLogs(), loading: [], error: '', notice: '', noticeTone: 'success', viewFilters: {}, caseTab: 'functional', overviewProjectIds: [], contextGeneration: 0, sections: initialSections(), automationTab: 'api', pendingFileCleanups: [] }
  private readonly listeners = new Set<() => void>()
  private readonly cache = new Map<string, unknown>()
  private readonly inflight = new Map<string, Promise<unknown>>()
  private readonly fileCleanups = new Map<string, Promise<FileView>>()
  private readonly drafts = new Map<string, Filters>()
  private readonly projectViewFilters = new Map<string, Record<string, ViewFilter>>()
  private readonly editorDrafts = new Map<string, unknown>()
  scenarioFocus(workspace: string, projectId: string): string {
    return this.state.scenarioFocusByProject?.[JSON.stringify([workspace, projectId])] ?? ''
  }
  setScenarioFocus(workspace: string, projectId: string, id: string): void {
    const key = JSON.stringify([workspace, projectId])
    if (this.scenarioFocus(workspace, projectId) === id) return
    const next = { ...this.state.scenarioFocusByProject }
    if (id) next[key] = id
    else delete next[key]
    this.patch({ scenarioFocusByProject: next })
  }
  private readonly projectTabs = new Map<string, Pick<WorkbenchState, 'sections' | 'automationTab'>>()
  private filesGeneration = 0
  private environmentsGeneration = 0
  private environmentHealthGeneration = 0
  private environmentDocumentGeneration = 0
  private environmentMutationGeneration = 0
  private overviewGeneration = 0
  private cockpitGeneration = 0
  private readonly taskSnapshots = new Map<string, TaskView>()
  private documentGeneration = 0
  private documentsGeneration = 0
  private tasksGeneration = 0
  private projectGitGeneration = 0
  private projectGitAbort?: AbortController
  private readonly archiveInspections = new Map<string, RunView>()
  private generation = 0
  private requestGeneration = 0
  private historyGeneration = 0
  private workspaceGeneration = 0
  private cacheEpoch = 0
  /** 资产请求代次：同一项目内的旧请求（静默轮询）返回后不得覆盖更新的快照。 */
  private assetsGeneration = 0
  /** 每个缓存键最近一次写入的请求代次，用于拒绝晚到的旧快照。 */
  private readonly cacheStamps = new Map<string, number>()
  private artifactGeneration = 0
  private projectPreviewGeneration = 0
  private projectInitOpener: ((sessionId: string) => void) | undefined
  private disposed = false
  private polling = false
  private quietAssetPoll = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private runtimeTimer: ReturnType<typeof setTimeout> | undefined
  private runtimeGeneration = 0
  constructor(readonly api: WorkbenchRemote) {}
  getSnapshot = (): WorkbenchState => this.state
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private patch(patch: Partial<WorkbenchState>): void {
    if (this.disposed) return
    // 轮询、页面挂载与重复读取经常提交同一份快照；没有真实字段变化时不要唤醒订阅者，
    // 否则 5 秒轮询会让整页表格/文档树每轮重渲染一次。
    let changed = false
    const next: WorkbenchState = { ...this.state }
    for (const key of Object.keys(patch) as Array<keyof WorkbenchState>) {
      const value = patch[key]
      if (Object.is(next[key], value)) continue
      Object.assign(next, { [key]: value })
      changed = true
    }
    if (!changed) return
    this.state = next
    for (const listener of this.listeners) listener()
  }
  // 缓存命中仍走原来的代次和错误处理，但不广播两次全局 loading 变化。
  private beginRead(section: string, cacheKey: string, force: boolean): void {
    if (force || !this.cache.has(cacheKey)) this.loading(section, true)
  }
  private loading(key: string, active: boolean): void {
    if (this.state.loading.includes(key) === active) return
    this.patch({ loading: active ? [...this.state.loading, key] : this.state.loading.filter(item => item !== key) })
  }
  clearError(): void { this.patch({ error: '' }) }
  notify(notice: string, tone: 'success' | 'warning' = 'success'): void { this.patch({ notice, noticeTone: tone }) }
  /** 提示是瞬态反馈：到点或用户手动关闭后清空，避免常驻遮挡页面底部。 */
  dismissNotice(): void { if (this.state.notice) this.patch({ notice: '' }) }
  fail(error: unknown): void { this.patch({ error: errorText(error) }) }
  viewFilter(view: string): ViewFilter { return this.state.viewFilters[view] ?? emptyViewFilter }
  setViewFilter(view: string, patch: Partial<ViewFilter>): void {
    const current = this.viewFilter(view)
    if (this.state.viewFilters[view] && (Object.keys(patch) as (keyof ViewFilter)[]).every(key => current[key] === patch[key])) return
    this.patch({ viewFilters: { ...this.state.viewFilters, [view]: { ...current, ...patch } } })
  }
  /** 记录一次“打开 Agent Center 项目画布/需求”的交接；不改变当前项目，由 Agent Center 页面消费。 */
  openAgentCenter(projectId: string, ticketId?: string): void {
    if (!projectId) return
    this.patch({ agentCenterTarget: { projectId, ...(ticketId ? { ticketId } : {}) } })
  }
  /** 一次性消费交接目标；页面只在挂载时调用一次，避免刷新/回退重复跳转。 */
  consumeAgentCenterTarget(): AgentCenterTarget | undefined {
    const target = this.state.agentCenterTarget
    if (!target) return undefined
    this.patch({ agentCenterTarget: undefined })
    return target
  }
  /** 记录一次“从扩展页打开团队画布 Agent 档案”的交接；由团队页消费一次。 */
  openTeamAgent(agentId: string): void {
    if (!agentId) return
    this.patch({ teamAgentTarget: agentId })
  }
  consumeTeamAgentTarget(): string | undefined {
    const target = this.state.teamAgentTarget
    if (!target) return undefined
    this.patch({ teamAgentTarget: undefined })
    return target
  }
  setCaseTab(caseTab: WorkbenchState['caseTab']): void { this.patch({ caseTab }) }
  /** 切到某个子页：只改它所属域的记录，其它域保留各自上次停留的子页。 */
  setSection(section: SectionId): void {
    const sections = { ...this.state.sections, [domainOf(section).id]: section }
    if (sameSections(sections, this.state.sections)) return
    this.patch({ sections }); this.rememberTabs()
  }
  setAutomationTab(automationTab: WorkbenchState['automationTab']): void { this.patch({ automationTab }); this.rememberTabs() }
  private rememberTabs(): void {
    const { projectId } = this.state.filters
    if (projectId) this.projectTabs.set(projectId, { sections: this.state.sections, automationTab: this.state.automationTab })
  }
  setOverviewProjects(ids: readonly string[]): void { this.overviewGeneration++; this.patch({ overview: undefined, overviewProjectIds: [...new Set(ids)].filter(id => this.state.workspace?.projects.some(project => project.id === id)) }) }
  editorDraft<T>(key: string, fallback: T): T { return this.editorDrafts.get(`${this.state.filters.projectId}:${key}`) as T ?? fallback }
  saveEditorDraft<T>(key: string, draft: T): void { this.editorDrafts.set(`${this.state.filters.projectId}:${key}`, draft) }
  clearEditorDraft(key: string): void { this.editorDrafts.delete(`${this.state.filters.projectId}:${key}`) }
  /** 用户主动开户：清单缺失时先创建空清单；纯读取路径不调用本方法。 */
  async initializeWorkspace(): Promise<boolean> {
    if (this.state.loading.includes("project-mutation")) return false
    try {
      await value(this.api.initializeWorkspace())
      await this.loadWorkspace(true)
      return true
    } catch (error) { this.fail(error); return false }
  }
  /** 保存连接设置后：目录已填写但缺清单时，用户已明确选择该目录，补建空清单再刷新；纯读取/刷新仍不创建。 */
  async ensureWorkspaceManifest(): Promise<void> {
    await this.loadWorkspace(true)
    const workspace = this.state.workspace
    if (!workspace || workspace.configured || !workspace.workspaceRoot.trim()) return
    await this.initializeWorkspace()
  }
  async openProjectDialog(mode: ProjectDialog["mode"], projectId?: string, source: ProjectInitSource = "unified"): Promise<void> {
    if (this.state.loading.includes("project-mutation")) return
    if (!this.state.workspace?.configured) {
      if (mode !== "init") return
      const ready = await this.initializeWorkspace()
      if (!ready) return
    }
    // 移除目标由弹窗携带，行内移除任意项目都不必先切换当前项目。
    const target = projectId ?? this.state.filters.projectId
    if (mode === "remove" && !(this.state.workspace?.projects.some(project => project.id === target) ?? false)) return
    this.projectPreviewGeneration++
    this.patch({ projectDialog: { mode, source, brief: "", name: "", id: "", path: "", remoteUrl: "", branch: "", assetsDir: "", error: "", deleteFiles: false, projectId: mode === "remove" ? target : undefined }, error: "" })
  }
  /** 打开引导式建项入口；第一屏只选来源，技术栈在原生 Agent 会话中沟通。 */
  openProjectInit(): void { void this.openProjectDialog("init") }
  /** 空态并列入口：直接把来源预设为「接入已有项目」，仍然进同一个建项弹窗与同一套校验。 */
  openProjectAttach(): void { void this.openProjectDialog("init", undefined, "existing") }
  /** 注册原生会话右栏打开器；右栏能力不可用时主工作台继续工作。 */
  setProjectInitOpener(opener: (sessionId: string) => void): void { this.projectInitOpener = opener }
  /** 重新打开当前建项会话，不创建第二个初始化编号。 */
  openProjectInitSession(sessionId = this.state.projectInit?.sessionId): void {
    if (sessionId && this.restoreProjectInitSession(sessionId)) {
      this.projectInitOpener?.(sessionId)
      return
    }
    // Local storage can be disabled. A still-live draft in the current workspace is safe to reopen.
    const active = this.state.projectInit
    const workspace = this.state.workspace
    if (sessionId && active?.sessionId === sessionId && workspace?.configured
      && sameWorkspaceRoot(active.workspaceRoot, workspace.workspaceRoot)) this.projectInitOpener?.(sessionId)
  }

  savedProjectInitializations(): { sessionId: string; label: string; source: ProjectInitSource; brief: string }[] {
    const workspace = this.state.workspace
    if (!workspace?.configured) return []
    const storage = projectInitStorage()
    const entries: ReturnType<WorkbenchStore['savedProjectInitializations']> = []
    const append = (context: ProjectInitContext) => {
      if (!sameWorkspaceRoot(context.workspaceRoot, workspace.workspaceRoot) || entries.some(row => row.sessionId === context.sessionId)) return
      const label = [context.suggestedName, context.suggestedId, context.brief, context.path]
        .find(text => text?.trim())?.trim().replace(/\s+/gu, ' ').slice(0, 88) || '未命名的初始化'
      entries.push({ sessionId: context.sessionId, label, source: context.source, brief: context.brief })
    }
    try {
      if (storage) for (let index = storage.length - 1; index >= 0 && entries.length < 8; index--) {
        const key = storage.key(index)
        if (!key?.startsWith(PROJECT_INIT_STORAGE_PREFIX)) continue
        const context = readProjectInitContext(key.slice(PROJECT_INIT_STORAGE_PREFIX.length))
        if (context) append(context)
      }
    } catch { /* local storage unavailable; keep the live draft visible */ }
    const active = this.state.projectInit
    if (active) append(active)
    return entries.slice(0, 9)
  }

  closeProjectDialog(): void { this.projectPreviewGeneration++; this.patch({ projectDialog: undefined }); this.loading("project-scan", false) }
  updateProjectDialog(patch: Partial<Pick<ProjectDialog, "source" | "brief" | "name" | "id" | "path" | "remoteUrl" | "branch" | "assetsDir" | "deleteFiles" | "repository" | "repositories" | "repositoriesError" | "codeSource" | "assetSource" | "assetRemoteUrl" | "assetBranch" | "gitTopology">>): void {
    const dialog = this.state.projectDialog; if (!dialog || this.state.loading.includes("project-mutation")) return
    const changedAddress = dialog.source === "repository" && "remoteUrl" in patch && patch.remoteUrl?.trim() !== dialog.remoteUrl.trim()
    const leftRepository = dialog.source === "repository" && "source" in patch && patch.source !== "repository"
    const changedSlot = dialog.source === "repository" && "codeSource" in patch && patch.codeSource !== dialog.codeSource
    const changedRepository = changedAddress || leftRepository || changedSlot
    if ("path" in patch || "source" in patch || changedRepository) { this.projectPreviewGeneration++; this.loading("project-scan", false) }
    // Repository-derived suggestions belong to that URL, not the project chosen by the user.
    const suggested = { ...dialog.repositorySuggested }
    const identity: {name?: string; id?: string} = {}
    if (changedAddress || leftRepository) {
      if (suggested.name !== undefined && dialog.name === suggested.name) identity.name = ""
      if (suggested.id !== undefined && dialog.id === suggested.id) identity.id = ""
      delete suggested.name; delete suggested.id
    }
    // Even editing to the same value makes that field explicit rather than automatic.
    if ("name" in patch) delete suggested.name
    if ("id" in patch) delete suggested.id
    const next = changedRepository ? { repository: undefined, path: "", ...(changedAddress || leftRepository ? { branch: "" } : {}), ...(changedSlot ? { gitTopology: undefined } : {}), ...identity, ...patch } : patch
    this.patch({ projectDialog: { ...dialog, ...next, repositorySuggested: Object.keys(suggested).length ? suggested : undefined,
      error: "", ...("path" in next || "source" in next ? { scan: undefined } : {}) } })
  }
  /** 只读扫描已有项目目录：清单、代码目录、文档目录与 Git 状态；不写任何文件。 */
  async scanProjectSource(): Promise<void> {
    const dialog = this.state.projectDialog; const workspace = this.state.workspace
    if (dialog?.mode !== "init" || !workspace?.configured || !dialog.path.trim()) return
    const token = ++this.projectPreviewGeneration; const generation = this.workspaceGeneration
    this.loading("project-scan", true); this.patch({ projectDialog: { ...dialog, scan: undefined, error: "" } })
    try {
      const inspection = await value(this.api.inspectProjectInit({ workspaceRoot: workspace.workspaceRoot, sourcePath: dialog.path.trim() }))
      if (token === this.projectPreviewGeneration && generation === this.workspaceGeneration && this.state.projectDialog) this.patch({ projectDialog: { ...this.state.projectDialog, scan: inspection.source } })
    } catch (error) {
      if (token === this.projectPreviewGeneration && generation === this.workspaceGeneration && this.state.projectDialog) this.patch({ projectDialog: { ...this.state.projectDialog, error: errorText(error) } })
    } finally { if (token === this.projectPreviewGeneration) this.loading("project-scan", false) }
  }
  /** 检查 gh 登录态并列出仓库；失败保留错误原因，不把空列表当成「没有仓库」。 */
  async loadGithubRepositories(): Promise<void> {
    const dialog = this.state.projectDialog
    const workspace = this.state.workspace
    if (dialog?.mode !== "init" || !workspace?.configured) return
    this.patch({ projectDialog: { ...dialog, repositoriesError: "正在检查 GitHub 登录态…" } })
    try {
      const result = await value(this.api.listGithubRepositories({ limit: 100 }))
      const current = this.state.projectDialog
      if (current?.mode === "init") this.patch({ projectDialog: { ...current, repositories: result.repositories, repositoriesError: result.error } })
    } catch (error) {
      const current = this.state.projectDialog
      if (current?.mode === "init") this.patch({ projectDialog: { ...current, repositoriesError: errorText(error) } })
    }
  }
  /** 选中仓库先填 owner/repo，再探测默认分支并预填标识与目录。 */
  chooseRepository(nameWithOwner: string): void {
    this.updateProjectDialog({ remoteUrl: nameWithOwner, codeSource: "github" })
    void this.inspectRepository(nameWithOwner)
  }
  async inspectRepository(nameWithOwner: string): Promise<void> {
    const requested = this.state.projectDialog
    const generation=this.projectPreviewGeneration
    try {
      const repository = await value(this.api.inspectGithubRepository({ repository: nameWithOwner }))
      const current = this.state.projectDialog
      if (generation!==this.projectPreviewGeneration || current?.mode !== "init" || current.source !== "repository" || current.codeSource !== "github" || current.remoteUrl.trim() !== nameWithOwner) return
      const name = repository.nameWithOwner.split("/").pop() || ""
      const id = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "project"
      const suggestName = current.name === requested?.name && !current.name.trim()
      const suggestId = current.id === requested?.id && !current.id.trim()
      const suggested = { ...current.repositorySuggested, ...(suggestName ? { name } : {}), ...(suggestId ? { id } : {}) }
      this.patch({ projectDialog: {
        ...current,
        repository: { provider: "github", nameWithOwner: repository.nameWithOwner, url: repository.url || "", defaultBranch: repository.defaultBranch || "", isPrivate: repository.isPrivate },
        name: suggestName ? name : current.name,
        id: suggestId ? id : current.id,
        repositorySuggested: Object.keys(suggested).length ? suggested : undefined,
        branch: current.branch !== requested?.branch || current.branch.trim() ? current.branch : repository.defaultBranch || "",
        path: "",
        repositoriesError: "",
      } })
    } catch (error) {
      const current = this.state.projectDialog
      if (generation===this.projectPreviewGeneration && current?.mode === "init" && current.source === "repository" && current.codeSource === "github" && current.remoteUrl.trim() === nameWithOwner) this.patch({ projectDialog: { ...current, repositoriesError: errorText(error) } })
    }
  }
  /** 对账：adopt 只补登记，cleanup 只删本次产物，preserve 拒绝并提示手工处理。 */
  async resolveProjectInitRecovery(initId: string, action: 'adopt' | 'cleanup' | 'preserve'): Promise<ProjectInitRecovery | undefined> {
    const workspace = this.state.workspace
    if (!workspace?.configured) return undefined
    try {
      const recovery = await value(this.api.resolveProjectInitRecovery({ workspaceRoot: workspace.workspaceRoot, initId, action }))
      await this.refreshProjectInit(initId)
      if (recovery.recommended === 'none' || recovery.terminalState === 'completed') this.notify("初始化对账完成。")
      return recovery
    } catch (error) {
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ error: errorText(error) })
      return undefined
    }
  }
  /** 读取当前项目 Git 拓扑；只读，不改任何仓库。 */
  async loadProjectGit(): Promise<void> {
    const projectId = this.state.filters.projectId
    if (!projectId) return
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
    this.projectGitAbort?.abort()
    const controller = new AbortController(); this.projectGitAbort = controller
    const token = ++this.projectGitGeneration
    const current = () => token === this.projectGitGeneration && this.contextCurrent(projectId, generation, workspace)
    this.patch({ projectGitError: undefined }); this.loading('project-git', true)
    try {
      const projectGit = await value(this.api.projectGitStatus(projectId, controller.signal))
      if (current()) this.patch({ projectGit })
    } catch (error) {
      if (current()) this.patch({ projectGit: undefined, projectGitError: errorText(error) })
    } finally {
      if (current()) { this.projectGitAbort = undefined; this.loading('project-git', false) }
    }
  }
  /** 初始化缺失仓库；不做首次提交。 */
  async initProjectGit(target: 'root' | 'code' | 'workspace'): Promise<boolean> {
    const projectId = this.state.filters.projectId
    if (!projectId) return false
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
    this.projectGitAbort?.abort(); this.projectGitAbort = undefined
    const token = ++this.projectGitGeneration
    const current = () => token === this.projectGitGeneration && this.contextCurrent(projectId, generation, workspace)
    this.loading('project-git', true)
    try {
      const projectGit = await value(this.api.projectGitInit({ projectId, target }))
      if (!current()) return true
      this.patch({ projectGit, projectGitError: undefined })
      this.notify('Git 仓库已初始化（未提交）。')
      return true
    } catch (error) { if (current()) this.patch({ projectGit: undefined, projectGitError: errorText(error) }); return false } finally { if (current()) this.loading('project-git', false) }
  }
  /** 设置或修改 origin；不推送。 */
  async setProjectGitRemote(target: 'root' | 'code' | 'workspace', remoteUrl: string): Promise<boolean> {
    const projectId = this.state.filters.projectId
    if (!projectId) return false
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
    this.projectGitAbort?.abort(); this.projectGitAbort = undefined
    const token = ++this.projectGitGeneration
    const current = () => token === this.projectGitGeneration && this.contextCurrent(projectId, generation, workspace)
    this.loading('project-git', true)
    try {
      const projectGit = await value(this.api.projectGitSetRemote({ projectId, target, remoteUrl }))
      if (!current()) return true
      this.patch({ projectGit, projectGitError: undefined })
      this.notify('远端地址已保存（未推送）。')
      return true
    } catch (error) { if (current()) this.patch({ projectGit: undefined, projectGitError: errorText(error) }); return false } finally { if (current()) this.loading('project-git', false) }
  }
  /** 记录建项会话：原生会话与右栏面板共用同一个 initId，并按 sessionId 保存刷新恢复所需的上下文。 */  startProjectInitSession(input: ProjectInitContext): void {
    persistProjectInitContext(input)
    this.patch({ projectInit: { ...input, status: undefined, newlyStarted: true, error: "", executing: false, planInvalidated: false, planEditsDirty: false }, projectDialog: undefined })
    this.projectInitOpener?.(input.sessionId)
  }
  /** 判断右栏所属会话是否有可恢复记录；读取本身不改 store，供首帧选择加载态或空状态。 */
  hasPersistedProjectInitSession(sessionId: string): boolean { return !!readProjectInitContext(sessionId) }
  /** 刷新后按原生 sessionId 恢复同一 initId；只接受当前工作区的记录。 */
  restoreProjectInitSession(sessionId: string): boolean {
    const context = readProjectInitContext(sessionId)
    const workspace = this.state.workspace
    if (!context || !workspace?.configured || !sameWorkspaceRoot(context.workspaceRoot, workspace.workspaceRoot)) return false
    const current = this.state.projectInit
    if (current?.sessionId === sessionId && sameWorkspaceRoot(current.workspaceRoot, workspace.workspaceRoot)) return true
    this.patch({ projectInit: { ...context, status: undefined, error: "", executing: false, planInvalidated: false, planEditsDirty: false }, projectDialog: undefined })
    return true
  }
  private patchProjectInit(patch: Partial<ProjectInitSession>): void {
    const current = this.state.projectInit; if (!current) return
    this.patch({ projectInit: { ...current, ...patch } })
  }
  /** 轮询初始化状态：Agent 每轮回答后重新冻结计划，右栏实时显示已确认信息与未决问题。 */
  async refreshProjectInit(initId: string): Promise<ProjectInitProgress | undefined> {
    const workspace = this.state.workspace
    if (!workspace?.configured) return undefined
    try {
      const status = await value(this.api.getProjectInitStatus({ workspaceRoot: workspace.workspaceRoot, initId }))
      const current = this.state.projectInit
      if (current?.initId !== initId) return status
      const nextDigest = status.planDigest || status.plan?.planDigest || ""
      const previousDigest = current.status?.planDigest || current.status?.plan?.planDigest || ""
      // 调整或仅分析后，同一份冻结计划立即失效；只有 Agent 重新 prepare 出新 digest 才恢复可执行。
      const planInvalidated = current.planInvalidated && (!nextDigest || nextDigest === previousDigest)
      // 本地结构化编辑只对同一份冻结摘要有效；Agent 冻结新计划后以新计划为准。
      const keepPlanEdits = current.planEditsDirty && !!nextDigest && nextDigest === previousDigest
      const registeredDuringSession = current.registeredDuringSession || (status.state === "completed" && status.result?.registered === true && current.status?.state !== "completed" && (current.newlyStarted || current.status?.state === "prepared" || current.status?.state === "running"))
      this.patchProjectInit({ status, error: "", planInvalidated, registeredDuringSession, planEdits: keepPlanEdits ? current.planEdits : undefined, planEditsDirty: keepPlanEdits })
      if (status.state === "completed" && status.result?.registered) await this.refreshWorkspaceAfterInit(status.result.projectId)
      return status
    } catch (error) {
      // 计划尚未冻结时 Host 会拒绝查询；这不是失败，只是 Agent 还在沟通。
      const message = errorText(error)
      if (this.state.projectInit?.initId === initId && !/尚未准备|not prepared/i.test(message)) this.patchProjectInit({ error: message })
      return undefined
    }
  }
  /** Only the exact newly registered project can consume the one-time navigation target. */
  consumeRegisteredProjectNavigation(initId: string, projectId: string): void {
    const current = this.state.projectInit
    if (current?.initId === initId && current.registeredDuringSession && current.status?.state === "completed" && current.status.result?.registered && current.status.result.projectId === projectId) {
      this.patchProjectInit({ registeredDuringSession: false })
    }
  }
  /** 结构化编辑仅保存在客户端；不会发送给 Agent，也不会改变已冻结的 planDigest。 */
  editProjectInitPlan(initId: string, patch: ProjectInitDraftPatch): void {
    const session = this.state.projectInit
    const frozen = session?.status?.plan?.draft
    if (!session || session.initId !== initId || !frozen) return
    const current = session.planEdits ?? frozen
    const next: ProjectInitDraft = {
      ...current,
      ...patch,
      requirementDraft: patch.requirementDraft ? { ...current.requirementDraft, ...patch.requirementDraft } : current.requirementDraft,
    }
    const dirty = JSON.stringify(next) !== JSON.stringify(frozen)
    this.patchProjectInit({ planEdits: dirty ? next : undefined, planEditsDirty: dirty })
  }
  /**
   * 应用本地结构化编辑：以当前冻结版本为并发基线重新冻结计划。
   * 成功后以服务端重新计算的方案替换右栏展示；失败时保留编辑并显示错误。
   */
  async applyProjectInitPlanEdits(initId: string): Promise<boolean> {
    const workspace = this.state.workspace
    const session = this.state.projectInit
    const draft = session?.planEdits
    const status = session?.status
    if (!workspace?.configured || !session || session.initId !== initId || !draft || !session.planEditsDirty ||
      session.executing || session.planInvalidated || !status?.expectedRevision) return false
    this.patchProjectInit({ executing: true, error: "" })
    try {
      // 只提交界面可编辑字段；sourcePath/manifestPath 等派生值由服务端按其规则重新推导，
      // 避免冻结计划里的旧路径覆盖用户对项目目录的修改。
      await value(this.api.prepareProjectInit({
        workspaceRoot: workspace.workspaceRoot,
        initId,
        expectedRevision: status.expectedRevision,
        draft: {
          mode: draft.mode,
          projectId: draft.projectId,
          name: draft.name,
          projectRoot: draft.projectRoot,
          assetsDir: draft.assetsDir,
          acquisition: draft.acquisition,
          workspaceGit: draft.workspaceGit,
          projectGit: draft.projectGit,
          remoteUrl: draft.remoteUrl,
          branch: draft.branch,
          localCodePath: draft.localCodePath,
          sourceRepo: draft.sourceRepo,
          requirementDraft: draft.requirementDraft,
        },
      }))
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ planEdits: undefined, planEditsDirty: false })
      await this.refreshProjectInit(initId)
      this.notify("方案修改已应用，确认后可执行初始化。")
      return true
    } catch (error) {
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ error: errorText(error) })
      return false
    } finally {
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ executing: false })
    }
  }
  /** 放弃本地结构化编辑，恢复当前冻结方案的字段值。 */
  resetProjectInitPlanEdits(initId: string): void {
    const session = this.state.projectInit
    if (!session || session.initId !== initId) return
    this.patchProjectInit({ planEdits: undefined, planEditsDirty: false })
  }
  /** 调整或仅分析后立即使当前冻结计划失效；新计划必须由 Agent 重新 prepare。 */
  invalidateProjectInitPlan(initId: string): void {
    const session = this.state.projectInit
    if (!session || session.initId !== initId || !session.status?.plan) return
    this.patchProjectInit({ planInvalidated: true, error: "" })
  }
  /** 撤回调整：用户放弃这次调整请求，恢复对当前冻结方案的执行资格（方案本身未变，只是解除本地失效态）。 */
  clearPlanInvalidation(initId: string): void {
    const session = this.state.projectInit
    if (!session || session.initId !== initId || !session.planInvalidated || !session.status?.plan) return
    this.patchProjectInit({ planInvalidated: false, error: "" })
  }
  /** 确认并初始化：一次点击对应一次事务；失败时保留失败阶段与未执行项。 */
  async executeProjectInit(initId: string, planDigest: string, expectedRevision: string, acceptedDefaultsDigest = ''): Promise<boolean> {
    const workspace = this.state.workspace
    const session = this.state.projectInit
    const status = session?.status
    if (!workspace?.configured || !session || session.executing || session.planInvalidated || session.planEditsDirty || session.initId !== initId || !planDigest.trim() || !expectedRevision.trim() || status?.state !== "prepared" || !status.plan || !canConfirmInitDefaults(status.plan, acceptedDefaultsDigest) || (status.plan.blockingIssues?.length ?? 0) > 0 || status.planDigest !== planDigest || status.expectedRevision !== expectedRevision) return false
    this.patchProjectInit({ executing: true, error: "" })
    try {
      const result = await value(this.api.executeProjectInit({ workspaceRoot: workspace.workspaceRoot, initId, planDigest, expectedRevision, idempotencyKey: `${initId}:${planDigest}` }))
      await this.refreshProjectInit(initId)
      this.notify(result.registered ? "项目已初始化并加入工作台。" : "初始化未完成，项目尚未加入工作台。")
      return result.registered
    } catch (error) {
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ error: errorText(error) })
      await this.refreshProjectInit(initId)
      return false
    } finally {
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ executing: false })
    }
  }
  async cancelProjectInit(initId: string): Promise<void> {
    const workspace = this.state.workspace
    if (!workspace?.configured) return
    try {
      const status = await value(this.api.cancelProjectInit({ workspaceRoot: workspace.workspaceRoot, initId }))
      if (this.state.projectInit?.initId === initId) this.patchProjectInit({ status, error: "" })
    } catch (error) { this.fail(error) }
  }
  /** 只有登记完成后项目才出现在顶部下拉框；未登记时项目列表不动。 */
  private async refreshWorkspaceAfterInit(projectId: string): Promise<void> {
    await this.loadWorkspace(true)
    if (this.state.workspace?.projects.some(project => project.id === projectId) && this.state.filters.projectId !== projectId) await this.selectProject(projectId, true)
  }

  async removeProject(): Promise<boolean> {
    const dialog = this.state.projectDialog
    // 移除目标来自弹窗：行内移除别的项目时不改动当前项目。
    const projectId = dialog?.projectId ?? this.state.filters.projectId
    if (dialog?.mode !== 'remove' || !projectId) return false
    if (!this.state.workspace?.projects.some(project => project.id === projectId)) return false
    const deleteFiles = dialog.deleteFiles
    const notice = deleteFiles
      ? '项目已移除登记，本地项目目录已删除（含用例、脚本、报告与配置）。'
      : '项目已移除登记，全部项目文件、脚本、报告和配置均已保留。'
    return this.mutateProjects(workspace => value(this.api.removeProject({ workspaceRoot: workspace.workspaceRoot, expectedRevision: workspace.revision!, projectId, deleteFiles })), undefined, notice, deleteFiles ? 'warning' : 'success')
  }
  /** 迁移计划（dry-run 结果）与执行结果分别保存，便于设置页先预览再确认。 */
  async planProjectMigration(projectsRoot: string): Promise<boolean> {
    const workspace = this.state.workspace
    if (!workspace?.configured || !workspace.revision) { this.fail('工作区尚未就绪，请先刷新。'); return false }
    const target = projectsRoot.trim()
    if (!target) { this.fail('请先填写默认项目目录。'); return false }
    this.loading('migration', true); this.patch({ error: '', notice: '', migration: undefined })
    try {
      const result = await value(this.api.migrateProjects({ workspaceRoot: workspace.workspaceRoot, expectedRevision: workspace.revision, projectsRoot: target, dryRun: true }))
      this.patch({ migration: result })
      return true
    } catch (error) { this.fail(error); return false }
    finally { this.loading('migration', false) }
  }
  async migrateProjects(projectsRoot: string): Promise<boolean> {
    const workspace = this.state.workspace
    if (!workspace?.configured || !workspace.revision) { this.fail('工作区尚未就绪，请先刷新。'); return false }
    const target = projectsRoot.trim()
    if (!target) { this.fail('请先填写默认项目目录。'); return false }
    this.loading('migration', true); this.patch({ error: '', notice: '' })
    try {
      const result = await value(this.api.migrateProjects({ workspaceRoot: workspace.workspaceRoot, expectedRevision: workspace.revision, projectsRoot: target, dryRun: false }))
      this.patch({ migration: result })
      if (!result.ok) { this.fail(new Error(result.errors.join('；') || '迁移未完成')) ; return false }
      await this.loadWorkspace(true)
      this.notify(`已迁移 ${result.moved.length} 个项目到默认目录。`)
      return true
    } catch (error) { this.fail(error); return false }
    finally { this.loading('migration', false) }
  }
  clearMigration(): void { this.patch({ migration: undefined }) }
  async updateWorkspaceConfig(patch: { projectsRoot?: string; defaultProjectId?: string }, notice = '工作区配置已更新。'): Promise<boolean> {
    const workspace = this.state.workspace
    if (!workspace?.configured || !workspace.revision) { this.fail('工作区尚未就绪，请先刷新。'); return false }
    return this.mutateProjects(ws => value(this.api.updateWorkspaceConfig({ workspaceRoot: ws.workspaceRoot, expectedRevision: ws.revision as string, projectsRoot: patch.projectsRoot, defaultProjectId: patch.defaultProjectId })), undefined, notice)
  }
  /**
   * 页头「项目管理」菜单的一键默认项目：只写 defaultProjectId，不动默认项目目录。
   * 空串是「清除」语义（DEV_WORKSPACE.yaml 里删掉该键），撤销后回退到列表首个项目。
   */
  async setDefaultProject(projectId: string): Promise<boolean> {
    const name = this.state.workspace?.projects.find(project => project.id === projectId)?.name || projectId
    return this.updateWorkspaceConfig({ defaultProjectId: projectId }, projectId ? `已将「${name}」设为默认项目。` : '已取消默认项目。')
  }
  private async mutateProjects(operation: (workspace: WorkspaceView) => Promise<WorkspaceView>, selectedId: string | undefined, notice: string, tone: 'success' | 'warning' = 'success'): Promise<boolean> {
    const before = this.state.workspace
    if (!before?.configured || this.state.loading.includes('project-mutation')) return false
    if (!before.revision) { this.fail('工作区清单版本不可用，请刷新后重试。'); return false }
    const token = ++this.workspaceGeneration
    this.cacheEpoch++; this.cache.delete('workspace'); this.inflight.delete('workspace'); this.loading('workspace', false); this.loading('project-mutation', true); this.patch({ error: '', notice: '' })
    try {
      const workspace = await operation(before)
      if (token !== this.workspaceGeneration || before.workspaceRoot !== this.state.workspace?.workspaceRoot || this.disposed) return false
      if (workspace.workspaceRoot !== before.workspaceRoot) throw new Error('项目操作返回了不同工作区，请刷新后重试。')
      this.cacheEpoch++; this.cache.clear(); this.inflight.clear(); this.overviewGeneration++; this.cockpitGeneration++
      this.cache.set('workspace', workspace)
      this.pruneProjects(workspace)
      const overviewProjectIds = this.state.overviewProjectIds.filter(id => workspace.projects.some(project => project.id === id))
      if (selectedId && !overviewProjectIds.includes(selectedId)) overviewProjectIds.push(selectedId)
      // 登记变更会使旧驾驶舱快照多出或少掉项目：清空它，并让在途的旧汇总响应作废。
      this.patch({ workspace, overview: undefined, cockpit: undefined, overviewProjectIds, projectDialog: undefined })
      const current = this.state.filters.projectId
      const defaultId = workspace.defaultProjectId || ''
      const fallback = current && workspace.projects.some(project => project.id === current) ? current : defaultId && workspace.projects.some(project => project.id === defaultId) ? defaultId : workspace.projects[0]?.id || ''
      await this.selectProject(selectedId || fallback)
      if (token !== this.workspaceGeneration) return false
      this.notify(notice, tone); return true
    } catch (error) {
      if (token === this.workspaceGeneration) { this.fail(error); if (this.state.projectDialog) this.patch({ projectDialog: { ...this.state.projectDialog, error: errorText(error) } }) }
      return false
    } finally { this.loading('project-mutation', false) }
  }
  private pruneProjects(workspace: WorkspaceView): void {
    const registered = new Set(workspace.projects.map(project => project.id))
    for (const id of this.drafts.keys()) if (!registered.has(id)) this.drafts.delete(id)
    for (const id of this.projectViewFilters.keys()) if (!registered.has(id)) this.projectViewFilters.delete(id)
    for (const id of this.projectTabs.keys()) if (!registered.has(id)) this.projectTabs.delete(id)
    for (const key of this.editorDrafts.keys()) if (!registered.has(key.split(':')[0])) this.editorDrafts.delete(key)
    for (const [key, task] of this.taskSnapshots) if (task.workspaceRoot === workspace.workspaceRoot && !registered.has(task.projectId)) this.taskSnapshots.delete(key)
    for (const key of this.archiveInspections.keys()) { const [root, projectId] = JSON.parse(key) as string[]; if (root === workspace.workspaceRoot && !registered.has(projectId!)) this.archiveInspections.delete(key) }
    if (this.state.hostTask?.workspaceRoot === workspace.workspaceRoot && !registered.has(this.state.hostTask.projectId)) this.patch({ hostTask: undefined })
  }
  async loadOverview(): Promise<void> {
    const ids = this.state.overviewProjectIds; const token = ++this.overviewGeneration; const workspace = this.state.workspace?.workspaceRoot
    this.loading('overview', true)
    try {
      const overview = await value(this.api.overview({ projectIds: ids }))
      // Conflate the selection with the registered scope the Host actually summarized: an
      // unregistered ID is dropped here instead of coming back on the next refresh.
      if (token === this.overviewGeneration && workspace === this.state.workspace?.workspaceRoot) this.patch({ overview, overviewProjectIds: [...overview.projectIds] })
    }
    catch (error) { if (token === this.overviewGeneration) this.fail(error) } finally { if (token === this.overviewGeneration) this.loading('overview', false) }
  }
  /** 驾驶舱是全局视图：不依赖当前项目，失败时保留上次成功数据并只提示错误。 */
  async loadCockpit(): Promise<void> {
    const token = ++this.cockpitGeneration; const workspace = this.state.workspace?.workspaceRoot
    this.loading('cockpit', true)
    try {
      const cockpit = await value(this.api.cockpit())
      if (token === this.cockpitGeneration && workspace === this.state.workspace?.workspaceRoot) this.patch({ cockpit })
    }
    catch (error) { if (token === this.cockpitGeneration) this.fail(error) } finally { if (token === this.cockpitGeneration) this.loading('cockpit', false) }
  }
  async loadAutomation(force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; this.beginRead('automation', `automation:${projectId}`, force)
    try { const automation = await this.cached(`automation:${projectId}`, () => value(this.api.automation(projectId)), force); if (token === this.generation) this.patch({ automation }) }
    catch (error) { if (token === this.generation) this.fail(error) } finally { if (token === this.generation) this.loading('automation', false) }
  }
  async saveAutomation(kind: AutomationWrite['kind'], asset: unknown): Promise<boolean> {
    let saved = false; const projectId = this.state.filters.projectId
    await this.action('save-automation', () => value(this.api.saveAutomation({ projectId, kind, json: JSON.stringify(asset), expectedRevision: this.state.automation?.revision })), automation => { this.invalidateProjectAssets(projectId); this.cache.set(`automation:${projectId}`, automation); this.patch({ automation, notice: '自动化用例已保存。' }); saved = true })
    return saved
  }
  async importOpenApi(content: string, confirm: boolean): Promise<void> {
    const projectId = this.state.filters.projectId
    await this.action('import-openapi', () => value(this.api.importOpenApi({ projectId, content, confirm, expectedRevision: this.state.openApiPreview?.revision || this.state.automation?.revision })), preview => { this.patch({ openApiPreview: preview }); if (preview.applied) { this.invalidateProjectAssets(projectId); void this.loadAutomation(true); this.notify('接口定义已更新。') } })
  }
  clearOpenApiPreview(): void { this.patch({ openApiPreview: undefined }) }
  async loadImpact(force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; this.beginRead('impact', `impact:${projectId}`, force)
    try { const impact = await this.cached(`impact:${projectId}`, () => value(this.api.impact(projectId)), force); if (token === this.generation) this.patch({ impact }) }
    catch (error) { if (token === this.generation) this.fail(error) } finally { if (token === this.generation) this.loading('impact', false) }
  }
  /** 版本计划只读投影：Git 失败时后端返回待确认，不阻断页面。 */
  async loadReleases(force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; this.beginRead('releases', `releases:${projectId}`, force)
    try { const releases = await this.cached(`releases:${projectId}`, () => value(this.api.releases(projectId)), force); if (token === this.generation) this.patch({ releases }) }
    catch (error) { if (token === this.generation) this.fail(error) } finally { if (token === this.generation) this.loading('releases', false) }
  }
  async saveReleasePlan(request: Omit<ReleasePlanWrite, 'projectId'>): Promise<boolean> {
    let saved = false; const projectId = this.state.filters.projectId
    await this.action('save-release-plan', () => value(this.api.saveReleasePlan({ ...request, projectId })), releases => {
      this.invalidateProjectAssets(projectId); this.cache.set(`releases:${projectId}`, releases)
      this.patch({ releases, notice: '版本计划已保存。' }); saved = true
    })
    return saved
  }
  async setReleaseStatus(request: Omit<ReleaseStatusWrite, 'projectId'>): Promise<boolean> {
    let saved = false; const projectId = this.state.filters.projectId
    await this.action('set-release-status', () => value(this.api.setReleaseStatus({ ...request, projectId })), releases => {
      this.invalidateProjectAssets(projectId); this.cache.set(`releases:${projectId}`, releases)
      this.patch({ releases, notice: '版本状态已推进。' }); saved = true
    })
    return saved
  }
  async configureSource(config: unknown): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; await this.action('save-source', () => value(this.api.configureSource({ projectId, json: JSON.stringify(config), expectedRevision: this.state.impact?.revision })), impact => { this.acceptImpact(impact); saved = true; this.notify('远端仓库与扫描配置已保存。') }); return saved }
  async analyzeChanges(base?: string, branch?: string): Promise<boolean> { const projectId = this.state.filters.projectId; let saved = false; await this.action('analyze', () => value(this.api.analyzeChanges({ projectId, ...(base ? { base } : {}), ...(branch ? { branch } : {}) })), impact => { this.acceptImpact(impact); saved = true; this.notify('提交影响分析已保存，请审阅版本测试计划。') }); if (this.state.error) await this.loadImpact(true); return saved }
  async savePlan(plan: VersionTestPlan): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; await this.action('save-plan', () => value(this.api.saveVersionPlan({ projectId, json: JSON.stringify(plan), expectedRevision: this.state.impact?.revision })), impact => { this.acceptImpact(impact); saved = true; this.notify('版本测试计划已保存。') }); return saved }
  async reviewFunctional(caseIds: string[], reviewed: boolean): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; await this.action('review-cases', () => value(this.api.reviewFunctionalCases({ projectId, caseIds, reviewed })), assets => { this.invalidateProjectAssets(projectId); this.cache.set(`assets:${projectId}`, assets); this.patch({ assets, notice: reviewed ? '功能用例已标记完成评审。' : '功能用例已恢复待评审。' }); saved = true }); return saved }
  async createFeedback(draft: Omit<FeedbackWrite, 'projectId'>, expectedProjectId?: string): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; if (expectedProjectId && projectId !== expectedProjectId) { this.notify('项目已切换，请重新选择版本。'); return false } await this.action('create-feedback', () => this.ledgerOk(value(this.api.createFeedback({ projectId, ...draft }))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); this.notify('问题已登记。'); saved = true }); return saved }
  async createDefect(draft: Omit<DefectWrite, 'projectId'>): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; await this.action('create-defect', () => this.ledgerOk(value(this.api.createDefect({ projectId, ...draft }))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); this.notify('缺陷已登记，当前状态为新登记。'); saved = true }); return saved }
  async updateDefectStatus(defectId: string, status: string, regressionCaseIds?: string[]): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; const payload: DefectUpdate = { projectId, defectId, status, ...(regressionCaseIds ? { regressionCaseIds } : {}) }; await this.action('update-defect', () => this.ledgerOk(value(this.api.updateDefect(payload))), () => { this.invalidateProjectAssets(projectId); saved = true }); // 写入必须回读后再返回：页面上的状态、回归用例与保存提示都以台账为准，不能靠本地猜测。
    if (saved) await this.loadAssets(true); return saved }
  async updateFeedbackStatus(feedbackId: string, status: string, linkedRequirementId?: string, expectedRevision?: number): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; const payload: FeedbackUpdate = { projectId, feedbackId, status, ...(linkedRequirementId ? { linkedRequirementId } : {}), ...(expectedRevision !== undefined ? { expectedRevision } : {}) }; await this.action('update-feedback', () => this.ledgerOk(value(this.api.updateFeedback(payload))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); saved = true }); return saved }
  async createProposal(draft: Omit<ProposalWrite, 'projectId'>): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; await this.action('create-proposal', () => this.ledgerOk(value(this.api.createProposal({ projectId, ...draft }))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); this.notify('方案已登记为草稿。'); saved = true }); return saved }
  async updateProposalStatus(proposalId: string, status: string, linkedRequirementIds?: string[]): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; const payload: ProposalUpdate = { projectId, proposalId, status, ...(linkedRequirementIds ? { linkedRequirementIds } : {}) }; await this.action('update-proposal', () => this.ledgerOk(value(this.api.updateProposal(payload))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); saved = true }); return saved }
  async reviseProposal(proposalId: string, draft: Omit<ProposalReviseRequest, 'projectId' | 'proposalId'>): Promise<boolean> { let saved = false; const projectId = this.state.filters.projectId; if (!projectId) return saved; const payload: ProposalReviseRequest = { projectId, proposalId, ...draft }; await this.action('revise-proposal', () => this.ledgerOk(value(this.api.reviseProposal(payload))), () => { this.invalidateProjectAssets(projectId); void this.loadAssets(true); this.notify('方案正文已修订，修订记录已留痕。'); saved = true }); return saved }
  /** 旧台账写操作返回 ok/rowJson 信封：ok:false 必须当失败抛出，否则页面会误报成功。 */
  private async ledgerOk(run: Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }>): Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> { const result = await run; if (result.ok !== true) throw new Error(`${result.errorCode ?? 'ERROR'}：${result.errorMessage ?? '写操作失败'}`); return result }
  private invalidateProjectAssets(projectId: string): void { this.assetsGeneration++; this.cacheEpoch++; for (const key of this.cache.keys()) if (key.includes(`:${projectId}`)) this.cache.delete(key); for (const key of this.inflight.keys()) if (key.includes(`:${projectId}`)) this.inflight.delete(key); this.patch({ overview: undefined, cockpit: undefined }) }
  private acceptImpact(impact: ImpactView): void { this.invalidateProjectAssets(impact.projectId); this.cache.set(`impact:${impact.projectId}`, impact); this.patch({ impact }) }
  private async cached<T>(key: string, load: () => Promise<T>, force = false, stamp?: number): Promise<T> {
    if (force) this.cache.delete(key)
    if (this.cache.has(key)) return this.cache.get(key) as T
    // 写后强刷（force）不能复用写前已在途的请求：否则旧快照会在新数据之后落地，页面看起来「保存了但没变」。
    const pending = force ? undefined : this.inflight.get(key)
    if (pending) return pending as Promise<T>
    const epoch = this.cacheEpoch
    const request = load().then(result => {
      // stamp 是请求代次：晚到的旧请求（例如写前发起的轮询）不得覆盖缓存里的新快照。
      if (this.disposed || epoch !== this.cacheEpoch || this.inflight.get(key) !== request) return result
      if (stamp !== undefined && stamp < (this.cacheStamps.get(key) ?? 0)) return result
      this.cache.set(key, result)
      if (stamp !== undefined) this.cacheStamps.set(key, stamp)
      return result
    }).finally(() => { if (this.inflight.get(key) === request) this.inflight.delete(key) })
    this.inflight.set(key, request); return request
  }
  /** 保存连接设置前先确认解释器可执行：返回中文失败原因，空串表示可用。 */
  async probeExecutable(command: string): Promise<string> {
    try { const probe = await value(this.api.probeExecutable(command)); return probe.ok ? '' : probe.error || `Python 解释器不可用：${command}。` }
    catch (error) { return errorText(error) }
  }
  /** Runtime 状态独立于工作区读取：安装中持续轮询，就绪或失败后停止，页面无需手动刷新。 */
  async loadRuntimeStatus(): Promise<void> {
    const token = ++this.runtimeGeneration
    try {
      const runtime = await value(this.api.runtimeStatus())
      if (this.disposed || token !== this.runtimeGeneration) return
      const wasReady = this.state.runtime?.state === 'ready'
      this.patch({ runtime })
      if (runtime.state === 'checking' || runtime.state === 'installing') {
        if (this.runtimeTimer) clearTimeout(this.runtimeTimer)
        this.runtimeTimer = setTimeout(() => { this.runtimeTimer = undefined; void this.loadRuntimeStatus() }, 1500)
      } else if (runtime.state === 'ready' && !wasReady) {
        // 首次就绪后补齐此前被 Runtime 门禁挡住的工作区读取。
        if (!this.state.workspace || !this.state.workspace.configured) void this.loadWorkspace(true)
      }
    } catch (error) {
      if (this.disposed || token !== this.runtimeGeneration) return
      this.patch({ runtime: { state: 'failed', phase: 'check', version: '', platform: '', arch: '', error: errorText(error), errorCode: 'RUNTIME_STATUS_UNAVAILABLE', retryable: true, diagnostics: [], managed: true } })
    }
  }
  /** 用户显式重试；失败不会自动循环，只有这里会再次触发安装。 */
  async retryRuntime(): Promise<void> {
    this.runtimeGeneration++
    if (this.runtimeTimer) { clearTimeout(this.runtimeTimer); this.runtimeTimer = undefined }
    try {
      const runtime = await value(this.api.retryRuntime())
      if (this.disposed) return
      this.patch({ runtime })
      if (runtime.state === 'checking' || runtime.state === 'installing') void this.loadRuntimeStatus()
    } catch (error) { this.patch({ runtime: { ...(this.state.runtime ?? { phase: 'check' as const, version: '', platform: '', arch: '', retryable: true, diagnostics: [], managed: true }), state: 'failed', error: errorText(error), errorCode: 'RUNTIME_RETRY_FAILED', retryable: true } }) }
  }
  async loadWorkspace(force = false): Promise<void> {
    const token = ++this.workspaceGeneration
    this.loading('workspace', true)
    try {
      const workspace = await this.cached('workspace', () => value(this.api.workspace()), force)
      if (token !== this.workspaceGeneration || this.disposed) return
      const previous = this.state.workspace
      if (previous && workspace.workspaceRoot !== previous.workspaceRoot) {
        this.cacheEpoch++; this.cache.clear(); this.inflight.clear(); this.drafts.clear(); this.projectViewFilters.clear(); this.projectTabs.clear(); this.editorDrafts.clear(); this.taskSnapshots.clear(); this.tasksGeneration++; this.archiveInspections.clear(); this.overviewGeneration++; this.cockpitGeneration++; this.cache.set('workspace', workspace)
        this.patch({ hostTask: undefined, task: undefined, tasks: undefined, assets: undefined, automation: undefined, impact: undefined, releases: undefined, productDocsBaseline: undefined, overview: undefined, cockpit: undefined, openApiPreview: undefined, documents: undefined, documentsError: undefined, document: undefined, overviewProjectIds: [], collection: undefined, history: undefined, historyError: undefined, logs: emptyLogs(), viewFilters: {}, sections: initialSections(), automationTab: 'api', filters: { ...initialFilters } })
      }
      // 同一工作区根下清单 revision 变化说明登记被别的写入方改过：旧驾驶舱快照不能再沿用。
      const revisionChanged = !!previous && workspace.workspaceRoot === previous.workspaceRoot && workspace.revision !== previous.revision
      if (revisionChanged) this.cockpitGeneration++
      this.pruneProjects(workspace)
      this.patch({ workspace, error: '', overviewProjectIds: this.state.overviewProjectIds.length ? this.state.overviewProjectIds.filter(id => workspace.projects.some(project => project.id === id)) : workspace.projects.map(project => project.id), ...(revisionChanged ? { cockpit: undefined } : {}) })
      const current = this.state.filters.projectId
      // 项目选择优先级：用户当前选中（仍有效）> 上次手动选中的项目（刷新后恢复）> 工作区默认项目 > 列表首个
      const remembered = readProjectMemory(workspace.workspaceRoot)
      const defaultId = workspace.defaultProjectId || ''
      const projectId = current && workspace.projects.some(item => item.id === current)
        ? current
        : remembered && workspace.projects.some(item => item.id === remembered) ? remembered
          : defaultId && workspace.projects.some(item => item.id === defaultId) ? defaultId : workspace.projects[0]?.id || ''
      if (workspace.configured && projectId) await this.selectProject(projectId, force)
      else { await this.selectProject(''); this.patch({ notice: workspace.message }) }
    } catch (error) {
      // Runtime 未就绪时工作区读取必然被门禁挡住；错误由 Runtime 面板呈现，不重复弹全局错误条。
      if (token === this.workspaceGeneration && (!this.state.runtime || this.state.runtime.state === 'ready')) this.fail(error)
    } finally { if (token === this.workspaceGeneration) this.loading('workspace', false) }
  }
  async selectProject(projectId: string, force = false): Promise<void> {
    if (projectId && !this.state.workspace?.projects.some(project => project.id === projectId)) return
    // 记住用户手动选中的项目：刷新后由 loadWorkspace 恢复，而不是回退到 defaultProjectId。
    if (this.state.workspace?.workspaceRoot) writeProjectMemory(this.state.workspace.workspaceRoot, projectId)
    // Dashboard drill-downs and project jumps can target the already selected project. Keep
    // its loaded modules instead of clearing them just to reload the identical context.
    if (!force && projectId === this.state.filters.projectId && this.state.project?.project.id === projectId) return
    const token = ++this.generation
    this.projectGitAbort?.abort(); this.projectGitAbort = undefined; this.projectGitGeneration++
    this.requestGeneration++; this.historyGeneration++; this.artifactGeneration++; this.projectPreviewGeneration++; this.filesGeneration++; this.environmentsGeneration++; this.environmentHealthGeneration++; this.environmentDocumentGeneration++; this.environmentMutationGeneration++
    const previous = this.state.filters
    // 需求 4.1：切换失败要退回原项目上下文，所以切换前把旧快照留一份。
    const previousContext = { project: this.state.project, assets: this.state.assets, viewFilters: this.state.viewFilters, task: this.state.task }
    if (previous.projectId && this.state.workspace?.projects.some(project => project.id === previous.projectId)) { this.drafts.set(previous.projectId, previous); this.projectViewFilters.set(previous.projectId, this.state.viewFilters) }
    const changing = previous.projectId !== projectId
    // Initial project discovery may complete after the user has already navigated.
    // Bind that selection to the first project, without inheriting another project's tabs.
    const tabs = this.projectTabs.get(projectId) || (!previous.projectId && projectId
      ? { sections: this.state.sections, automationTab: this.state.automationTab }
      : { sections: initialSections(), automationTab: 'api' as const })
    const task = this.taskSnapshots.get(this.taskKey(this.state.workspace?.workspaceRoot || '', projectId))
    // 文档面向单项目：切换项目立即清空，避免把上一个项目的正文留在页面上。
    this.documentGeneration++
    this.patch({ filters: { ...(this.drafts.get(projectId) || initialFilters), projectId }, project: undefined, assets: undefined, automation: undefined, impact: undefined, releases: undefined, projectGit: undefined, projectGitError: undefined, productDocsBaseline: undefined, openApiPreview: undefined, files: undefined, environments: undefined, collection: undefined, selected: [], preview: undefined, history: undefined, historyError: undefined, check: undefined, probe: undefined, artifact: undefined, projectDialog: undefined, contextGeneration: this.state.contextGeneration + 1, rerun: '', selection: 'selected', runPlan: undefined, task, logs: emptyLogs(task?.taskId), error: '', documents: undefined, documentsError: undefined, document: undefined, loading: this.state.loading.filter(item => ['workspace', 'refresh', 'start', 'stop', 'project-mutation'].includes(item)), ...(changing ? { viewFilters: this.projectViewFilters.get(projectId) || {}, ...tabs } : {}) })
    if (!projectId) return
    if (changing) this.rememberTabs()
    this.loading('project', true)
    try {
      const project = await this.cached(`project:${projectId}`, () => value(this.api.project(projectId)), force)
      if (token !== this.generation) return
      const draft = this.drafts.get(projectId)
      const filters: Filters = draft || { ...this.state.filters, env: project.defaultEnv || project.environments[0]?.id || '', suite: project.defaultSuite || 'all', level: project.defaultLevel || 'all', report: ['json', 'html', 'allure'].includes(project.defaultReport) ? project.defaultReport as Filters['report'] : 'json' }
      const validEnvironment = (id: string): boolean => project.environments.some(item => item.id === id)
      if (!validEnvironment(filters.env)) filters.env = validEnvironment(project.defaultEnv) ? project.defaultEnv : project.environments[0]?.id || ''
      if (!(executionSuites as readonly string[]).includes(filters.suite)) filters.suite = 'all'
      if (!['all', ...executionLevels].includes(filters.level)) filters.level = 'all'
      const key = collectionKey(filters)
      const cachedCollection = this.cache.get(`collection:${key}`) as CollectionSnapshot | undefined
      this.patch({ project, filters, assets: this.cache.get(`assets:${projectId}`) as AssetView | undefined, collection: cachedCollection ? { ...cachedCollection, elapsedMs: 0, localCacheHit: true } : undefined, notice: changing ? '' : this.state.notice })
    } catch (error) {
      if (token === this.generation) {
        // 需求 4.1：切换失败保留原项目上下文并提示重试，不能把人留在半空的项目上下文里。
        const restorable = !!previous.projectId && !!this.state.workspace?.projects.some(project => project.id === previous.projectId)
        if (restorable) this.patch({ filters: previous, project: previousContext.project, assets: previousContext.assets, viewFilters: previousContext.viewFilters, task: previousContext.task, contextGeneration: this.state.contextGeneration + 1 })
        this.fail(error)
      }
    } finally { if (token === this.generation) this.loading('project', false) }
  }
  private contextCurrent(projectId: string, generation: number, workspace: string | undefined): boolean { return !this.disposed && generation === this.generation && projectId === this.state.filters.projectId && workspace === this.state.workspace?.workspaceRoot }
  private markFileCleanup(workspaceRoot: string, projectId: string, uploadId: string, cleaning: boolean, error?: string): void {
    this.patch({ pendingFileCleanups: this.state.pendingFileCleanups.map(item => item.workspaceRoot === workspaceRoot && item.projectId === projectId && item.uploadId === uploadId ? { ...item, cleaning, error: error ?? item.error } : item) })
  }
  queueFileCleanup(entry: Omit<PendingFileCleanup, 'cleaning'>): void {
    const pending = this.state.pendingFileCleanups.filter(item => item.workspaceRoot !== entry.workspaceRoot || item.projectId !== entry.projectId || item.uploadId !== entry.uploadId)
    this.patch({ pendingFileCleanups: [...pending, { ...entry, name: entry.name || this.state.pendingFileCleanups.find(item => item.uploadId === entry.uploadId)?.name || '', cleaning: false }] })
  }
  clearFileCleanup(workspaceRoot: string, projectId: string, uploadId: string): void {
    this.patch({ pendingFileCleanups: this.state.pendingFileCleanups.filter(item => item.workspaceRoot !== workspaceRoot || item.projectId !== projectId || item.uploadId !== uploadId) })
  }  async listFiles(force = false): Promise<FileView | undefined> {
    const { projectId } = this.state.filters; if (!projectId) return
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot; const token = ++this.filesGeneration
    this.loading('files', true)
    try {
      const files = await this.cached(`files:${projectId}`, () => value(this.api.files(projectId, workspace)), force)
      if (token !== this.filesGeneration || !this.contextCurrent(projectId, generation, workspace)) return
      this.patch({ files }); return files
    } catch (error) { if (token === this.filesGeneration && this.contextCurrent(projectId, generation, workspace)) this.fail(error) }
    finally { if (token === this.filesGeneration && this.contextCurrent(projectId, generation, workspace)) this.loading('files', false) }
  }
  private async fileRequest<T>(projectId: string, operation: () => Promise<T>, update = false): Promise<T> {
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
    if (!this.contextCurrent(projectId, generation, workspace)) throw new Error('项目已切换，请刷新文件列表。')
    const result = await operation()
    if (!this.contextCurrent(projectId, generation, workspace)) throw new Error('项目已切换，旧文件操作结果已忽略。')
    if (update) { this.cacheEpoch++; this.cache.delete(`files:${projectId}`); this.filesGeneration++; this.inflight.delete(`files:${projectId}`); this.patch({ files: result as FileView }) }
    return result
  }
  private fileWorkspace<T extends { workspaceRoot?: string }>(request: T): T { return { ...request, workspaceRoot: request.workspaceRoot ?? this.state.workspace?.workspaceRoot } }
  beginFileUpload(request: FileUploadBeginRequest): Promise<FileUploadSession> { const bound = this.fileWorkspace(request); return this.fileRequest(request.projectId, () => value(this.api.beginFileUpload(bound))) }
  uploadFileChunk(request: FileUploadChunkRequest): Promise<FileUploadSession> { const bound = this.fileWorkspace(request); return this.fileRequest(request.projectId, () => value(this.api.uploadFileChunk(bound))) }
  finishFileUpload(request: FileUploadRequest): Promise<FileView> { const bound = this.fileWorkspace(request); return this.fileRequest(request.projectId, () => value(this.api.finishFileUpload(bound)), true) }
  /** Failed cleanup stays at its origin: the captured workspace and upload id survive project switches. */
  cancelFileUpload(request: FileUploadRequest, name = ''): Promise<FileView> {
    const bound = this.fileWorkspace(request); const workspace = bound.workspaceRoot ?? ''
    const key = `${workspace}\u0000${bound.projectId}\u0000${bound.uploadId}`
    const existing = this.fileCleanups.get(key); if (existing) return existing
    const generation = this.generation; const current = this.contextCurrent(bound.projectId, generation, bound.workspaceRoot)
    this.markFileCleanup(workspace, bound.projectId, bound.uploadId, true)
    const run = (async (): Promise<FileView> => {
      try {
        const result = await value(this.api.cancelFileUpload(bound))
        if (current) { this.cacheEpoch++; this.cache.delete(`files:${bound.projectId}`); this.filesGeneration++; this.inflight.delete(`files:${bound.projectId}`); this.patch({ files: result }) }
        this.clearFileCleanup(workspace, bound.projectId, bound.uploadId)
        return result
      } catch (error) {
        this.queueFileCleanup({ workspaceRoot: workspace, projectId: bound.projectId, uploadId: bound.uploadId, name, error: errorText(error) })
        throw error
      } finally { this.fileCleanups.delete(key) }
    })()
    this.fileCleanups.set(key, run); return run
  }
  readFile(request: FileReadRequest): Promise<FileChunk> { const bound = this.fileWorkspace(request); return this.fileRequest(request.projectId, () => value(this.api.readFile(bound))) }
  deleteFile(request: FileDeleteRequest): Promise<FileView> { const bound = this.fileWorkspace(request); return this.fileRequest(request.projectId, () => value(this.api.deleteFile(bound)), true) }
  async loadEnvironments(force = false): Promise<EnvironmentView | undefined> {
    const { projectId } = this.state.filters; if (!projectId) return
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot; const token = ++this.environmentsGeneration
    this.beginRead('environments', `environments:${projectId}`, force)
    try {
      const environments = await this.cached(`environments:${projectId}`, () => value(this.api.environments(projectId, workspace)), force)
      if (token !== this.environmentsGeneration || !this.contextCurrent(projectId, generation, workspace)) return
      this.patch({ environments }); return environments
    } catch (error) { if (token === this.environmentsGeneration && this.contextCurrent(projectId, generation, workspace)) this.fail(error) }
    finally { if (token === this.environmentsGeneration && this.contextCurrent(projectId, generation, workspace)) this.loading('environments', false) }
  }
  async environmentDocument(projectId: string, id: string): Promise<EnvironmentDocument | undefined> {
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot; const token = ++this.environmentDocumentGeneration
    if (!this.contextCurrent(projectId, generation, workspace)) return
    try { const document = await value(this.api.environmentDocument(projectId, id, workspace)); if (token === this.environmentDocumentGeneration && this.contextCurrent(projectId, generation, workspace)) return document }
    catch (error) { if (token === this.environmentDocumentGeneration && this.contextCurrent(projectId, generation, workspace)) this.fail(error) }
  }
  async loadEnvironmentHealth(refresh = false): Promise<void> {
    const { projectId, env } = this.state.filters
    if (!projectId || !env) return
    const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot; const token = ++this.environmentHealthGeneration
    this.loading('environment-health', true)
    try {
      const health = await value(this.api.environmentHealth(projectId, env, refresh))
      if (token === this.environmentHealthGeneration && this.contextCurrent(projectId, generation, workspace) && this.state.filters.env === env) this.patch({ environmentHealth: health, environmentBlock: undefined })
    } catch (error) { if (token === this.environmentHealthGeneration && this.contextCurrent(projectId, generation, workspace)) this.fail(error) }
    finally { if (token === this.environmentHealthGeneration && this.contextCurrent(projectId, generation, workspace)) this.loading('environment-health', false) }
  }
  clearEnvironmentBlock(): void { if (this.state.environmentBlock) this.patch({ environmentBlock: undefined }) }
  async environmentOperation(request: EnvironmentWrite): Promise<EnvironmentView | undefined> {
    const { projectId } = request; const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
    if (!this.contextCurrent(projectId, generation, workspace) || this.state.loading.includes('environment-operation')) return
    const token = ++this.environmentMutationGeneration
    this.loading('environment-operation', true); this.patch({ error: '', notice: '' })
    try {
      const environments = await value(this.api.environmentOperation({ ...request, workspaceRoot: request.workspaceRoot ?? workspace }))
      if (workspace !== this.state.workspace?.workspaceRoot) return
      // Every mutation invalidates cached snapshots, even if the engineer switched projects while it was saving.
      this.cacheEpoch++; this.cache.clear(); this.inflight.clear(); if (this.state.workspace) this.cache.set('workspace', this.state.workspace)
      if (!this.contextCurrent(projectId, generation, workspace)) return
      this.generation++; this.requestGeneration++; this.filesGeneration++; this.environmentsGeneration++; this.environmentDocumentGeneration++
      const ids = environments.environments.map(env => env.id)
      const filters = { ...this.state.filters }
      if (!ids.includes(filters.env)) filters.env = ids.includes(environments.defaultEnv) ? environments.defaultEnv : ids[0] || ''
      this.drafts.set(projectId, filters)
      const project = this.state.project ? { ...this.state.project, environments: environments.environments, defaultEnv: environments.defaultEnv } : undefined
      if (project) this.cache.set(`project:${projectId}`, project)
      this.cache.set(`environments:${projectId}`, environments)
      this.patch({ environments, project, filters, collection: undefined, preview: undefined, probe: undefined, check: undefined, environmentHealth: undefined, environmentBlock: undefined, selected: [], selection: 'selected', rerun: '', notice: '环境配置已保存；请重新收集执行项。', loading: this.state.loading.filter(item => ['start', 'stop', 'workspace', 'environment-operation'].includes(item)) })
      return environments
    } catch (error) { if (this.contextCurrent(projectId, generation, workspace)) this.fail(error) }
    finally { if (token === this.environmentMutationGeneration && projectId === this.state.filters.projectId && workspace === this.state.workspace?.workspaceRoot) this.loading('environment-operation', false) }
  }
  async loadAssets(force = false, quiet = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    // 静默轮询不切 loading，因此必须自己防重入；否则慢请求会每 5 秒叠一层。
    if (quiet && this.quietAssetPoll) return
    if (quiet) this.quietAssetPoll = true
    // 项目代次防跨项目覆盖，资产代次防同项目旧请求（例如写后强刷之前的轮询）覆盖新快照。
    const projectToken = this.generation
    const token = ++this.assetsGeneration
    const current = () => token === this.assetsGeneration && projectToken === this.generation && projectId === this.state.filters.projectId
    if (!quiet) this.beginRead('assets', `assets:${projectId}`, force)
    try {
      const assets = await this.cached(`assets:${projectId}`, () => value(this.api.assets(projectId)), force, token)
      if (current()) {
        // 同一 Host 输入指纹表示资产投影未变；只刷新引用会让页面无意义重渲染。
        const unchanged = this.state.assets?.projectId === assets.projectId && !!assets.revision && this.state.assets?.revision === assets.revision
        if (!unchanged) this.patch({ assets })
      }
    }
    catch (error) { if (current()) this.fail(error) } finally { if (quiet) this.quietAssetPoll = false; if (current() && !quiet) this.loading('assets', false) }
  }
  async loadDocuments(force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation
    const request = ++this.documentsGeneration
    const current = () => token === this.generation && request === this.documentsGeneration
    this.beginRead('documents', `documents:${projectId}`, force)
    try { const documents = await this.cached(`documents:${projectId}`, () => value(this.api.documents(projectId)), force); if (current()) this.patch({ documents, documentsError: undefined }) }
    catch (error) { if (current()) this.patch({ documentsError: errorText(error) }) }
    finally { if (current()) this.loading('documents', false) }
  }
  /** 基线分支产品文档覆盖：只读投影，Git 失败时后端逐模块降级。 */
  async loadProductDocsBaseline(force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; this.beginRead('product-docs-baseline', `product-docs-baseline:${projectId}`, force)
    try { const productDocsBaseline = await this.cached(`product-docs-baseline:${projectId}`, () => value(this.api.productDocsBaseline(projectId)), force); if (token === this.generation) this.patch({ productDocsBaseline }) }
    catch (error) { if (token === this.generation) this.fail(error) } finally { if (token === this.generation) this.loading('product-docs-baseline', false) }
  }
  /** 读单篇文档：正文只在当前项目内有效，切换项目后旧结果直接丢弃。 */
  async readDocument(path: string): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; const documentToken = ++this.documentGeneration; this.loading('document', true)
    this.patch({ document: this.state.document?.path === path ? this.state.document : undefined })
    try {
      const document = await value(this.api.document(projectId, path))
      if (token === this.generation && documentToken === this.documentGeneration) this.patch({ document })
    } catch (error) { if (token === this.generation && documentToken === this.documentGeneration) this.fail(error) }
    finally { if (token === this.generation && documentToken === this.documentGeneration) this.loading('document', false) }
  }
  closeDocument(): void { this.documentGeneration++; this.patch({ document: undefined }) }
  /** 单篇文档的 Git 提交历史；只读，不切换分支、不读旧正文。 */
  async documentHistory(path: string, limit = 20): Promise<DocumentHistoryResult> {
    const { projectId } = this.state.filters
    if (!projectId) throw new Error('未选择项目')
    return value(this.api.documentHistory({ projectId, path, limit }))
  }

  /** 当前文档与基线分支版本的只读比较。 */
  async documentBaseline(path: string): Promise<DocumentBaselineResult> {
    const { projectId } = this.state.filters
    if (!projectId) throw new Error('未选择项目')
    return value(this.api.documentBaseline({ projectId, path }))
  }

  /** 读取某次提交中的文档正文；只读，不 checkout。 */
  async documentVersion(path: string, commit: string): Promise<DocumentVersionResult> {
    const { projectId } = this.state.filters
    if (!projectId) throw new Error('未选择项目')
    return value(this.api.documentVersion({ projectId, path, commit }))
  }
  /** 人工记录产品文档评审；成功后刷新文档与资产，让启用门槛立即读到 active。 */
  async reviewProductDocument(request: Omit<ProductDocReviewRequest, 'projectId'>): Promise<{ ok: boolean; error?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.productDocReview({ ...request, projectId }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || '产品文档评审未完成' }
      await this.loadDocuments(true)
      void this.loadAssets(true)
      this.notify('产品文档评审已记录。')
      return { ok: true }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** 把单篇产品文档提交到当前分支；只提交该路径，不 push。 */
  async commitProductDocument(request: Omit<ProductDocCommitRequest, 'projectId'>): Promise<{ ok: boolean; error?: string; short?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.productDocCommit({ ...request, projectId }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || '产品文档提交未完成' }
      await this.loadDocuments(true)
      void this.loadAssets(true)
      this.notify(`产品文档已提交到当前分支（未推送）${result.short ? `：${result.short}` : ''}`)
      return { ok: true, short: result.short }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** 推送资产仓库当前分支到 origin；不建 PR、不合并、不 force。 */
  async pushBranch(): Promise<{ ok: boolean; error?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.pushBranch({ projectId }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || '分支推送未完成' }
      this.notify(`分支 ${result.branch || ''} 已推送到远端（未建 PR）。`)
      void this.selectProject(projectId, true)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** 为当前分支创建 GitHub PR；不合并。 */
  async createPullRequest(title: string, body: string): Promise<{ ok: boolean; error?: string; url?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.createPr({ projectId, title, body }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || 'PR 创建未完成' }
      this.notify(`PR 已创建${result.url ? `：${result.url}` : ''}`)
      return { ok: true, url: result.url }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** 读取当前分支 PR 状态；只读，不合并。 */
  async pullRequestStatus(): Promise<PrStatusResult> {
    const { projectId } = this.state.filters
    if (!projectId) throw new Error('未选择项目')
    return value(this.api.prStatus({ projectId }))
  }

  /** 合并当前分支 PR；只允许无阻断项时人工确认。 */
  async mergePullRequest(): Promise<{ ok: boolean; error?: string; url?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.prMerge({ projectId }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || 'PR 合并未完成' }
      this.notify(`PR 已合并${result.url ? `：${result.url}` : ''}`)
      void this.selectProject(projectId, true)
      return { ok: true, url: result.url }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  /** 把本地基线分支快进到 origin；不切换当前工作分支。 */
  async syncBaseline(): Promise<{ ok: boolean; error?: string; baseline?: string }> {
    const { projectId } = this.state.filters
    if (!projectId) return { ok: false, error: '未选择项目' }
    try {
      const result = await value(this.api.syncBaseline({ projectId }))
      if (!result.ok) return { ok: false, error: result.errorMessage || result.errorCode || '基线同步未完成' }
      this.notify(`本地基线 ${result.baseline || ''} 已同步${result.already ? '（已是最新）' : ''}。`)
      void this.selectProject(projectId, true)
      return { ok: true, baseline: result.baseline }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }
  /** 任务账跨项目列出：刷新与执行任一项目都能看到本工作区最近任务。 */
  async loadTasks(force = true): Promise<void> {
    const token = ++this.tasksGeneration; this.beginRead('tasks', 'tasks', force)
    try { const tasks = await this.cached('tasks', () => value(this.api.tasks()), force); if (token === this.tasksGeneration) this.patch({ tasks }) }
    catch (error) { if (token === this.tasksGeneration) this.fail(error) } finally { if (token === this.tasksGeneration) this.loading('tasks', false) }
  }
  async loadHistory(offset = 0, force = false): Promise<void> {
    const { projectId } = this.state.filters; if (!projectId) return
    const token = this.generation; const pageToken = ++this.historyGeneration; this.beginRead('history', `history:${projectId}:${offset}`, force)
    try { const history = await this.cached(`history:${projectId}:${offset}`, () => value(this.api.historyPage({ projectId, offset, limit: 20 })), force); if (token === this.generation && pageToken === this.historyGeneration) this.patch({ history, historyError: undefined }) }
    catch (error) { if (token === this.generation && pageToken === this.historyGeneration) this.patch({ historyError: errorText(error) }) } finally { if (token === this.generation && pageToken === this.historyGeneration) this.loading('history', false) }
  }
  updateFilters(patch: Partial<Filters>): void {
    if (this.state.loading.includes('start')) return
    this.requestGeneration++
    if (patch.projectId && patch.projectId !== this.state.filters.projectId) { void this.selectProject(patch.projectId); return }
    const scopeChanged = ['env', 'suite', 'level', 'keyword'].some(key => key in patch)
    const filters = { ...this.state.filters, ...patch }
    this.drafts.set(filters.projectId, filters)
    this.patch({ filters, preview: undefined, ...(scopeChanged ? { selected: [], selection: 'selected' as const, rerun: '', runPlan: undefined } : {}), ...('env' in patch ? { probe: undefined, check: undefined, environmentHealth: undefined, environmentBlock: undefined } : {}) })
  }
  collectionCurrent(): boolean { return !!this.state.collection && this.state.collection.key === collectionKey(this.state.filters) }
  async collect(force = false): Promise<void> {
    const request: CollectRequest = { projectId: this.state.filters.projectId, env: this.state.filters.env, suite: this.state.filters.suite, level: this.state.filters.level, keyword: this.state.filters.keyword.trim() || undefined }
    if (!request.projectId || !request.env) { this.fail('请先选择项目和环境。'); return }
    const key = collectionKey(request); const token = this.generation; const localCacheHit = !force && this.cache.has(`collection:${key}`); this.loading('collect', true); const start = performance.now()
    try {
      // 收集会占用项目写锁；锁被上一次保存或运行占住时 busy 表示本次收集没有执行，等锁释放后重试即可。
      const snapshot = await this.cached(`collection:${key}`, async () => ({ key, request, value: await this.collectWithBusyRetry({ ...request, ...(force ? { refresh: true } : {}) }), elapsedMs: performance.now() - start }), force)
      if (snapshot.value.errors.length) this.cache.delete(`collection:${key}`)
      if (token === this.generation && collectionKey(this.state.filters) === key) this.patch({ collection: { ...snapshot, elapsedMs: performance.now() - start, localCacheHit }, selected: this.state.selected.filter(id => snapshot.value.items.some(item => item.nodeid === id)), error: '', preview: undefined })
    } catch (error) { if (token === this.generation && collectionKey(this.state.filters) === key) this.fail(error) } finally { if (token === this.generation) this.loading('collect', false) }
  }
  selectNode(nodeid: string, checked: boolean): void { if (this.state.loading.includes('start')) return; this.requestGeneration++; this.patch({ selected: checked ? [...new Set([...this.state.selected, nodeid])] : this.state.selected.filter(id => id !== nodeid), selection: 'selected', rerun: '', runPlan: undefined, preview: undefined }) }
  selectNodes(nodeids: string[]): void { if (this.state.loading.includes('start')) return; this.requestGeneration++; this.patch({ selected: [...new Set(nodeids)], selection: 'selected', rerun: '', preview: undefined }) }
  setSelection(selection: RunRequest['selection']): void { if (this.state.loading.includes('start')) return; this.requestGeneration++; this.patch({ selection, rerun: selection === 'rerun-failed' ? this.state.rerun : '', runPlan: undefined, preview: undefined }) }
  async selectCaseIds(caseIds: readonly string[], plan?: { id: string; name: string }): Promise<boolean> {
    if (!caseIds.length) { this.fail('该对象尚未关联自动化用例 ID。'); return false }
    this.updateFilters({ suite: 'all', level: 'all', keyword: '' })
    const token = this.generation; const requestToken = this.requestGeneration
    await this.collect()
    if (token !== this.generation || requestToken !== this.requestGeneration) return false
    if (!this.collectionCurrent() || this.state.collection?.value.errors.length) return false
    const items = this.state.collection!.value.items; const missing = caseIds.filter(id => !items.some(item => item.caseId === id))
    if (missing.length) { this.fail(`未收集到以下精确用例 ID：${missing.join('、')}。请先完成自动化实现或检查环境。`); return false }
    this.selectNodes(items.filter(item => caseIds.includes(item.caseId)).map(item => item.nodeid)); this.patch({ runPlan: plan }); return true
  }
  request(): RunRequest {
    if (this.state.selection !== 'rerun-failed' && !this.collectionCurrent()) throw new Error('收集范围已变化，请重新收集当前范围。')
    if (this.state.selection !== 'rerun-failed' && this.state.collection?.value.errors.length) throw new Error('收集存在错误，请修复后重新收集。')
    const request = runRequest(this.state.filters, this.state.selection, this.state.selected, this.state.collection?.value.items || [], this.state.rerun || undefined)
    return this.state.runPlan ? { ...request, planId: this.state.runPlan.id } : request
  }
  prepareRerun(run: RunView): void {
    if (!this.state.project?.environments.some(env => env.id === run.env)) { this.fail(`原环境已不存在：${run.env}。请重新创建环境后再重跑 ${run.runId}。`); return }
    this.updateFilters({ env: run.env, suite: run.suite, level: 'all', keyword: '', output: '' }); this.patch({ selection: 'rerun-failed', rerun: run.runId, notice: `已准备失败重跑 ${run.runId}；使用原失败项的精确身份。` })
  }
  async preview(): Promise<void> { const token = this.requestGeneration; await this.action('preview', () => value(this.api.preview(this.request())), preview => { if (token === this.requestGeneration) this.patch({ preview }) }) }
  async start(override?: EnvironmentOverride): Promise<void> {
    if (this.state.loading.includes('start') || this.state.loading.includes('environment-health')) return
    const { projectId, env } = this.state.filters
    if (!override && projectId && env) {
      const generation = this.generation; const workspace = this.state.workspace?.workspaceRoot
      const token = ++this.environmentHealthGeneration
      const requestToken = this.requestGeneration; const collection = this.state.collection
      this.loading('environment-health', true)
      try {
        const health = await value(this.api.environmentHealth(projectId, env, true))
        if (token !== this.environmentHealthGeneration || !this.contextCurrent(projectId, generation, workspace) || this.state.filters.env !== env) return
        this.patch({ environmentHealth: health })
        const collectionChanged = this.state.selection !== 'rerun-failed' && (this.state.collection !== collection || this.state.loading.includes('collect'))
        if (requestToken !== this.requestGeneration || collectionChanged) {
          this.patch({ environmentBlock: undefined, notice: '执行参数已变化，请确认当前范围后重新开始。' })
          return
        }
        if (!health.passed || health.stale) { this.patch({ environmentBlock: health }); return }
      } catch (error) { this.fail(error); return }
      finally { this.loading('environment-health', false) }
    }
    await this.action('start', () => value(this.api.start({ ...this.request(), ...(override ? { environmentOverride: override } : {}) })), task => {
      this.acceptTask(task)
      if (task.projectId === this.state.filters.projectId && task.workspaceRoot === this.state.workspace?.workspaceRoot) {
        this.patch({ preview: task.command, notice: '运行已启动；切换模块不会停止任务。', environmentBlock: undefined })
        void this.pollTask()
      }
    })
  }
  async stop(taskId = this.state.task?.taskId || this.state.hostTask?.taskId || ''): Promise<void> { if (!taskId) return; await this.action('stop', () => value(this.api.stop(taskId)), task => this.acceptTask(task)) }
  async check(probe: boolean): Promise<void> {
    const { projectId, env } = this.state.filters; const token = this.generation
    await this.action('check', () => value(this.api.check(projectId, env, probe)), result => { if (token === this.generation && this.state.filters.env === env) { const check = { title: probe ? '服务检查' : '配置检查', result, env, probe, at: new Date().toLocaleString() }; this.patch({ check, ...(probe ? { probe: check } : {}) }) } })
  }
  async audit(): Promise<void> { const { projectId, env } = this.state.filters; await this.action('audit', () => value(this.api.audit(projectId)), result => this.patch({ check: { title: '需求追踪审计', result, env, at: new Date().toLocaleString(), probe: false } })) }
  async openArtifact(runId: string, name = 'result.json'): Promise<void> {
    const { projectId } = this.state.filters; const workspaceRoot = this.state.workspace?.workspaceRoot || ''; const token = ++this.artifactGeneration; const generation = this.generation
    const current = (): boolean => token === this.artifactGeneration && generation === this.generation && workspaceRoot === this.state.workspace?.workspaceRoot && projectId === this.state.filters.projectId && this.state.artifact?.runId === runId && this.state.artifact.name === name
    this.patch({ artifact: { runId, name } })
    try {
      const data = await value(this.api.artifact(projectId, runId, name)); if (!current()) return
      this.patch({ ...(data.run ? this.applyInspection(projectId, data.run) : {}), artifact: { runId, name, data } })
    } catch (error) {
      if (!current()) return
      const message = errorText(error)
      if (['result.json', 'env-check.json', 'run-manifest.json'].includes(name)) {
        const task = this.taskSnapshots.get(this.taskKey(workspaceRoot, projectId))
        const prior = this.archiveInspections.get(this.archiveKey(workspaceRoot, projectId, runId)) || this.state.history?.items.find(item => item.runId === runId)
        const inspection: RunView = { ...(prior || { runId, projectId, env: task?.runId === runId ? task.env : '', suite: task?.runId === runId ? task.suite : '', outputDir: task?.runId === runId ? task.outputDir : '', state: task?.runId === runId ? task.status : 'unknown' }), archiveComplete: false, effectivePass: false, errors: [`当前基础证据无法核验：${message}`] }
        this.patch({ ...this.applyInspection(projectId, inspection), artifact: { runId, name, error: inspection.errors[0], inspection } })
      } else this.patch({ artifact: { runId, name, error: message } })
    }
  }
  private applyInspection(projectId: string, run: RunView): Pick<WorkbenchState, 'history' | 'task'> {
    const workspaceRoot = this.state.workspace?.workspaceRoot || ''
    this.archiveInspections.set(this.archiveKey(workspaceRoot, projectId, run.runId), run)
    const history = this.state.history ? { ...this.state.history, items: this.state.history.items.map(item => item.runId === run.runId ? run : item) } : undefined
    for (const [key, value] of this.cache.entries()) if (key.startsWith(`history:${projectId}:`)) { const page = value as HistoryPage; this.cache.set(key, { ...page, items: page.items.map(item => item.runId === run.runId ? run : item) }) }
    const identity = this.taskKey(workspaceRoot, projectId); const saved = this.taskSnapshots.get(identity)
    if (saved?.runId === run.runId) this.taskSnapshots.set(identity, this.withInspection(saved, run))
    const task = this.state.task?.runId === run.runId && this.state.task.workspaceRoot === workspaceRoot ? this.withInspection(this.state.task, run) : this.state.task
    return { history, task }
  }
  closeArtifact(): void { this.artifactGeneration++; this.patch({ artifact: undefined }) }
  async refresh(): Promise<void> {
    const { projectId } = this.state.filters
    await this.action('refresh', async () => {
      if (projectId) await value(this.api.refresh(projectId))
      this.cacheEpoch++; this.cache.clear(); this.inflight.clear()
      await this.loadWorkspace(true)
      if (this.state.error) return
      // A same-project refresh does not remount the modules, so their project-scoped
      // effects will not run again. Reload every view unconditionally rather than
      // leaving a previously unloaded or in-flight panel stale/blank.
      const reloads: Promise<void>[] = []
      if (this.state.filters.projectId && this.state.project) {
        reloads.push(this.loadAssets(true), this.loadAutomation(true), this.loadImpact(true), this.loadDocuments(true), this.loadReleases(true), this.loadProductDocsBaseline(true))
      }
      if (this.state.overviewProjectIds.length) reloads.push(this.loadOverview())
      // 驾驶舱是工作区级视图，刷新时与项目状态无关地重读一次。
      reloads.push(this.loadCockpit())
      await Promise.all(reloads)
    }, () => { if (!this.state.error) this.notify('资产快照已刷新；pytest 执行项按需重新收集。') })
  }
  /** 收集把项目写锁被占用的失败记进结果的 errors 里，而不是让 RPC 失败：这里按结果重试，等锁释放后重新收集。 */
  private async collectWithBusyRetry(request: CollectRequest): Promise<CollectionView> {
    const attempts = 8
    let retried = false
    for (let attempt = 1; ; attempt += 1) {
      try {
        const collection = await value(this.api.collect(request))
        if (attempt >= attempts || !busyErrors(collection.errors)) {
          // 重试成功后必须撤掉等待提示，否则页面上会留下过时的「项目正忙」。
          if (retried) this.patch({ notice: '' })
          return collection
        }
      } catch (error) {
        if (attempt >= attempts || !busyError(error)) {
          if (retried && !busyError(error)) this.patch({ notice: '' })
          throw error
        }
      }
      retried = true
      this.notify('项目正忙，正在等待上一次保存完成…')
      await new Promise(resolve => setTimeout(resolve, 1200))
    }
  }
  /** 项目级写锁被占用时自动等待重试：busy 表示操作没有被执行，重试不会重复落盘。 */
  private async withBusyRetry<T>(operation: () => Promise<T>): Promise<T> {
    const attempts = 8
    for (let attempt = 1; ; attempt += 1) {
      try { return await operation() }
      catch (error) {
        if (attempt >= attempts || !busyError(error)) throw error
        this.notify('项目正忙，正在等待上一次保存完成…')
        await new Promise(resolve => setTimeout(resolve, 1200))
      }
    }
  }
  private async action<T>(key: string, operation: () => Promise<T>, accept: (result: T) => void): Promise<void> {
    const generation = this.generation; this.loading(key, true); this.patch({ error: '', notice: '' })
    try { const result = await this.withBusyRetry(operation); if (generation === this.generation || ['start', 'stop', 'refresh'].includes(key)) accept(result) }
    catch (error) { if (generation === this.generation) this.fail(error) } finally { this.loading(key, false) }
  }
  private taskKey(workspaceRoot: string, projectId: string): string { return JSON.stringify([workspaceRoot, projectId]) }
  private archiveKey(workspaceRoot: string, projectId: string, runId: string): string { return JSON.stringify([workspaceRoot, projectId, runId]) }
  private withInspection(task: TaskView, inspected?: RunView): TaskView {
    return { ...task, archiveComplete: inspected?.archiveComplete ?? task.archiveComplete, effectivePass: (inspected?.effectivePass ?? task.effectivePass) && task.status === 'completed' && task.exitCode === 0 }
  }
  private acceptTask(task: TaskView): void {
    if (task.workspaceRoot === this.state.workspace?.workspaceRoot && !this.state.workspace.projects.some(project => project.id === task.projectId)) return
    const inspected = this.archiveInspections.get(this.archiveKey(task.workspaceRoot, task.projectId, task.runId))
    task = this.withInspection(task, inspected)
    const identity = this.taskKey(task.workspaceRoot, task.projectId)
    const previous = this.taskSnapshots.get(identity); this.taskSnapshots.set(identity, task)
    // 任务账列表是该 Map 的跨项目视图，任意任务状态变化都让下一次读取重新拉取。
    if (previous?.status !== task.status || previous?.finishedAt !== task.finishedAt) this.cache.delete('tasks')
    if (task.workspaceRoot === this.state.workspace?.workspaceRoot && previous && !terminal(previous.status) && terminal(task.status)) for (const key of this.cache.keys()) if (key.startsWith(`history:${task.projectId}:`) || key === `assets:${task.projectId}`) this.cache.delete(key)
    const local = task.projectId === this.state.filters.projectId && task.workspaceRoot === this.state.workspace?.workspaceRoot
    const hostTask = terminal(task.status) ? undefined : task
    const logs = local && this.state.logs.taskId !== task.taskId ? emptyLogs(task.taskId) : this.state.logs
    if (!sameTask(hostTask, this.state.hostTask) || (local && !sameTask(task, this.state.task)) || logs !== this.state.logs) this.patch({ hostTask, ...(local ? { task, logs } : {}) })
  }
  private async pollTask(): Promise<void> {
    if (this.disposed || this.polling) return; this.polling = true
    try {
      const response = await this.api.task('')
      if (this.disposed) return
      if (response.ok) {
        this.acceptTask(response.value)
        if (this.state.task?.taskId === response.value.taskId && !this.state.logs.done) {
          const logs = this.state.logs; const next = await value(this.api.logs(response.value.taskId, logs.cursor))
          this.patch({ logs: appendLogs(this.state.logs, logs.taskId, logs.cursor, next) })
        }
      } else if (response.error.code !== 'dev-workbench/task-not-found') this.fail(response.error.message)
    } catch (error) { this.fail(`读取运行状态失败：${errorText(error)}`) }
    finally { this.polling = false }
  }
  connect(): () => void {
    this.disposed = false
    void this.loadRuntimeStatus()
    void this.loadWorkspace().then(() => this.pollTask())
    let ticking = false
    const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden'
    const delay = (): number => hidden() ? 30_000 : this.state.hostTask ? 1200 : 8000
    const tick = async (): Promise<void> => {
      this.timer = undefined
      if (this.disposed || ticking) return
      ticking = true
      try { if (!hidden()) await this.pollTask() }
      finally { ticking = false; if (!this.disposed) this.timer = setTimeout(() => { void tick() }, delay()) }
    }
    const wake = (): void => {
      if (this.disposed || hidden()) return
      if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
      if (!ticking) void tick()
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake)
    this.timer = setTimeout(() => { void tick() }, 2000)
    return () => {
      this.disposed = true; this.generation++; this.workspaceGeneration++; this.runtimeGeneration++
      if (this.timer) clearTimeout(this.timer)
      if (this.runtimeTimer) clearTimeout(this.runtimeTimer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake)
      this.listeners.clear()
    }
  }
}
