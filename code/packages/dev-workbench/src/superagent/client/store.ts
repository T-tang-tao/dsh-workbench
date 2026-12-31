import { DecisionAccessDenied, checkDecisionAccess, decisionController, sendDecision } from './human-decision.ts'
import type { TicketDecisionInputV2, TicketDecisionResponse, WorkScenarioDraft } from '../shared/api.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApprovalView, AttachContextInput, Autonomy, BoardView, CapabilityView, CreateTicketInput, ProjectPolicy, ProjectWorkflow, PromptStateView,
  ReviewTargetKind, SavePromptsInput, ScenarioReplanInput, ScenarioReplanPreview, ScenarioSourceKind, ScenarioSourceOption, ScenarioTicketPreview,
  MigrationCheckView, RunCenterView, RetryStopInput, RetryStopResult, SuperagentChange, SuperagentTeamView, SuperagentWorkspaceView, TicketDetailView, SessionToolAuditView, TicketView, WorkbenchContextItem, WorkKickoffInput, WorkKickoffReceipt, WorkControlView, WorkControlBindResult, VersionHandoffInput,
} from '../shared/api.ts'

export interface SuperagentApi {
  workspace(): Promise<RemoteResult<SuperagentWorkspaceView>>
  team(): Promise<RemoteResult<SuperagentTeamView>>
  board(projectId: string, summary?: boolean): Promise<RemoteResult<BoardView>>
  runCenter(projectId: string): Promise<RemoteResult<RunCenterView>>
  retryStop?(input: RetryStopInput): Promise<RemoteResult<RetryStopResult>>
  migrationCheck(projectId: string): Promise<RemoteResult<MigrationCheckView>>
  workflow(projectId: string, ticketId?: string): Promise<RemoteResult<ProjectWorkflow>>
  workbenchContext(projectId: string): Promise<RemoteResult<WorkbenchContextItem[]>>
  attachContext(input: AttachContextInput): Promise<RemoteResult<TicketDetailView>>
  refreshContext(ticketId: string): Promise<RemoteResult<TicketDetailView>>
  projectPolicy(projectId: string): Promise<RemoteResult<ProjectPolicy>>
  setProjectPolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision?: number): Promise<RemoteResult<BoardView>>
  projectAutonomy(projectId: string): Promise<RemoteResult<{ autonomy: Autonomy }>>
  setProjectAutonomy(projectId: string, autonomy: Autonomy, expectedRevision?: number): Promise<RemoteResult<BoardView>>
  setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<RemoteResult<TicketView>>
  tickets(projectId: string): Promise<RemoteResult<TicketView[]>>
  ticket(ticketId: string): Promise<RemoteResult<TicketDetailView>>
  ticketToolAudit?(ticketId: string, sessionId: string): Promise<RemoteResult<SessionToolAuditView>>
  getCapabilityCatalog(): Promise<RemoteResult<CapabilityView[]>>
  /** 团队提示词版本账本：只读当前版本与历史（Host 侧 human-only）。 */
  promptVersions(): Promise<RemoteResult<PromptStateView>>
  /** 保存新版本；`baseRevision` 与 Host 不一致时直接拒绝，不覆盖他人版本。 */
  savePrompts(input: SavePromptsInput): Promise<RemoteResult<PromptStateView>>
  orchestratorId(projectId: string): Promise<RemoteResult<{ sessionId: string }>>
  ensureOrchestrator(projectId: string, sessionId: string): Promise<RemoteResult<{ sessionId: string; created: boolean }>>
  workScenarioDraft?(workId: string): Promise<RemoteResult<WorkScenarioDraft | null>>
  confirmWorkScenarioDraft?(workId: string, draftId: string): Promise<RemoteResult<TicketView>>
  recordWorkKickoff?(input: WorkKickoffInput): Promise<RemoteResult<WorkKickoffReceipt>>
  workControlContext(workId: string): Promise<RemoteResult<WorkControlView>>
  bindWorkControl(workId: string, sessionId: string): Promise<RemoteResult<WorkControlBindResult>>
  createTicket(input: CreateTicketInput): Promise<RemoteResult<TicketView>>
  previewTicketComposition?(input: CreateTicketInput): Promise<RemoteResult<ScenarioTicketPreview | null>>
  scenarioSources?(projectId: string, kind: ScenarioSourceKind): Promise<RemoteResult<ScenarioSourceOption[]>>
  previewScenarioReplan?(input: ScenarioReplanInput): Promise<RemoteResult<ScenarioReplanPreview>>
  confirmScenarioReplan?(input: ScenarioReplanInput & { confirmation: string }): Promise<RemoteResult<TicketView>>
  startTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  continueTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  recheckDirectoryStepReport?(ticketId: string, expectedEvalId: string): Promise<RemoteResult<TicketView>>
  retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<RemoteResult<TicketView>>
  confirmVersionHandoff?(input: VersionHandoffInput): Promise<RemoteResult<TicketView>>
  startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<RemoteResult<TicketDetailView>>
  pauseTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  resumeTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  cancelTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  failTicket(ticketId: string, reason: string): Promise<RemoteResult<TicketView>>
  decideTicketV2?(input: TicketDecisionInputV2): Promise<RemoteResult<TicketDecisionResponse>>
  decideTicket?(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string): Promise<RemoteResult<TicketView>>
  approvals(ticketId: string): Promise<RemoteResult<ApprovalView[]>>
  decideApprovalV2?(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', requestId: string): Promise<RemoteResult<TicketDetailView>>
  decideApproval?(approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', decidedBy: string): Promise<RemoteResult<TicketDetailView>>
  revokeMandate(mandateId: string): Promise<RemoteResult<unknown>>
}

/** 工作台用它记住当前项目（见 dev-workbench 的 client/store.ts）；面板直接读同一个键，不再维护第二份项目记忆。 */
const WORKBENCH_PROJECT_PREFIX = 'dsh.workbench.project:'

export function readWorkbenchProject(workspaceRoot?: string): string {
  if (!workspaceRoot) return ''
  try { return globalThis.localStorage?.getItem(`${WORKBENCH_PROJECT_PREFIX}${workspaceRoot}`)?.trim() ?? '' } catch { return '' }
}

export function writeWorkbenchProject(workspaceRoot: string | undefined, projectId: string): void {
  if (!workspaceRoot || !projectId) return
  try { globalThis.localStorage?.setItem(`${WORKBENCH_PROJECT_PREFIX}${workspaceRoot}`, projectId) } catch { /* private mode */ }
}

/** 跟随工作台当前项目：工作台记住的项目 > 工作区默认项目 > 列表首个。 */
export function preferredProject(workspace: SuperagentWorkspaceView): string {
  const known = (id: string): boolean => workspace.projects.some(project => project.id === id)
  const followed = readWorkbenchProject(workspace.workspaceRoot)
  if (followed && known(followed)) return followed
  if (workspace.selectedProjectId && known(workspace.selectedProjectId)) return workspace.selectedProjectId
  return workspace.projects[0]?.id ?? ''
}

async function unwrap<T>(call: Promise<RemoteResult<T>>): Promise<T> {
  const result = await call
  if (!result.ok) {
    checkDecisionAccess(result.error)
    throw new Error(result.error.message)
  }
  return result.value
}

interface IsolatedBinding {
  projectId: string
  workspaceRoot: string
  projectRoot: string
}

interface RefreshToken {
  projectId: string
  epoch: number
  pending: boolean
  done: Promise<void>
}

function canonicalId(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

function canonicalRoot(value: string | undefined): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  const unified = trimmed.replace(/\\/g, '/')
  if (/^\/+$/.test(unified)) return '/'
  if (/^[A-Za-z]:\/+$/.test(unified)) return `${unified.slice(0, 2)}/`
  return unified.replace(/\/+$/, '')
}

function resolveIsolatedBinding(workspace: SuperagentWorkspaceView, projectId: string): IsolatedBinding | undefined {
  const id = canonicalId(projectId)
  const workspaceRoot = canonicalRoot(workspace.workspaceRoot)
  if (!id || !workspaceRoot) return undefined
  const project = workspace.projects.find(item => canonicalId(item.id) === id)
  const projectRoot = canonicalRoot(project?.projectRoot)
  if (!project || !projectRoot) return undefined
  return { projectId: id, workspaceRoot, projectRoot }
}

function sameIsolatedBinding(a: IsolatedBinding | undefined, b: IsolatedBinding | undefined): boolean {
  if (!a || !b) return false
  return a.projectId === b.projectId
    && a.workspaceRoot === b.workspaceRoot
    && a.projectRoot === b.projectRoot
}

function isolatedMismatchError(
  bound: IsolatedBinding,
  workspace: SuperagentWorkspaceView,
  current: IsolatedBinding | undefined,
): string {
  const nextWorkspaceRoot = canonicalRoot(workspace.workspaceRoot)
  if (!nextWorkspaceRoot) return '权威工作区根目录缺失，已清空当前项目视图，请重新选择项目并重试'
  if (nextWorkspaceRoot !== bound.workspaceRoot) {
    return '工作区根目录已变化，已清空当前项目视图，请重新选择项目并重试'
  }
  const project = workspace.projects.find(item => canonicalId(item.id) === bound.projectId)
  if (!project) return `项目 ${bound.projectId} 已不在当前工作区，已清空视图，请重新选择项目`
  if (!current) return `项目 ${bound.projectId} 根目录缺失，已清空视图，请重新选择项目并重试`
  if (current.projectRoot !== bound.projectRoot) {
    return `项目 ${bound.projectId} 根目录已变化，已清空当前项目视图，请重新选择项目并重试`
  }
  return '当前项目绑定已失效，已清空视图，请重新选择项目并重试'
}

function projectWorkflowFromBoard(board: BoardView): ProjectWorkflow | undefined {
  if (!Array.isArray(board.tasks)) return undefined
  return {
    project: board.project,
    autonomy: board.autonomy,
    orchestratorSessionId: board.orchestratorSessionId,
    revision: board.revision,
    updatedAt: board.updatedAt,
    tasks: board.tasks,
  }
}

function rootMismatch(actual: string | undefined, expectedRoot: string, requireRoot: boolean): boolean {
  const actualRoot = canonicalRoot(actual)
  if (requireRoot) return !expectedRoot || actualRoot !== expectedRoot
  return Boolean(expectedRoot && actualRoot && actualRoot !== expectedRoot)
}

function validateTicketScope(
  ticket: TicketView | undefined,
  expectedId: string,
  expectedRoot: string,
  label: string,
  requireRoot: boolean,
): string | undefined {
  if (!ticket) return `${label}缺少任务信息，已拒绝发布，请重新选择项目并重试`
  if (canonicalId(ticket.projectId) !== expectedId) {
    return `${label}包含其他项目数据，已拒绝发布，请重新选择项目并重试`
  }
  if (rootMismatch(ticket.projectRoot, expectedRoot, requireRoot)) {
    return `${label}包含旧根目录或外部根目录数据，已拒绝发布，请重新选择项目并重试`
  }
  return undefined
}

function validateBoardResponse(
  board: BoardView,
  projectId: string,
  expectedRoot: string,
  requireRoot: boolean,
): string | undefined {
  const expectedId = canonicalId(projectId)
  if (!expectedId || canonicalId(board.project?.id) !== expectedId) {
    return '看板响应项目与当前绑定不一致，已拒绝发布，请重新选择项目并重试'
  }
  if (requireRoot && !expectedRoot) {
    return '当前项目根目录绑定无效，已拒绝发布，请重新选择项目并重试'
  }
  if (rootMismatch(board.project?.projectRoot, expectedRoot, requireRoot)) {
    return '看板响应项目根目录与当前绑定不一致，已拒绝发布，请重新选择项目并重试'
  }
  if (!Array.isArray(board.tickets)) {
    return '看板响应任务列表无效，已拒绝发布，请重新选择项目并重试'
  }
  for (const item of board.tickets) {
    const rowError = validateTicketScope(item?.ticket, expectedId, expectedRoot, '看板任务列表', requireRoot)
    if (rowError) return rowError
  }
  if (board.tasks !== undefined) {
    if (!Array.isArray(board.tasks)) {
      return '看板响应工作流投影无效，已拒绝发布，请重新选择项目并重试'
    }
    for (const task of board.tasks) {
      const rowError = validateTicketScope(task?.ticket, expectedId, expectedRoot, '看板工作流投影', requireRoot)
      if (rowError) return rowError
    }
  }
  return undefined
}

function validateWorkflowResponse(
  workflow: ProjectWorkflow,
  projectId: string,
  expectedRoot: string,
  requireRoot = false,
): string | undefined {
  const expectedId = canonicalId(projectId)
  if (!expectedId || canonicalId(workflow.project?.id) !== expectedId) {
    return '工作流响应项目与当前项目不一致，已拒绝发布'
  }
  if (rootMismatch(workflow.project?.projectRoot, expectedRoot, requireRoot)) {
    return '工作流响应项目根目录与当前项目不一致，已拒绝发布'
  }
  if (!Array.isArray(workflow.tasks)) {
    return '工作流响应任务列表无效，已拒绝发布'
  }
  for (const task of workflow.tasks) {
    const rowError = validateTicketScope(task?.ticket, expectedId, expectedRoot, '工作流任务列表', requireRoot)
    if (rowError) return rowError
  }
  return undefined
}

export type RealtimeState = 'connecting' | 'live' | 'polling'
export type PolicySaveResult = { ok: true; revision?: number } | { ok: false; error: string }

export interface SuperagentSnapshot {
  workspace?: SuperagentWorkspaceView
  board?: BoardView
  runCenter?: RunCenterView
  policy?: ProjectPolicy
  policyLoading?: boolean
  policyError?: string
  workflow?: ProjectWorkflow
  contextItems?: WorkbenchContextItem[]
  contextLoading?: boolean
  contextError?: string
  tickets: TicketView[]
  detail?: TicketDetailView
  selectedTicketId?: string
  projectId: string
  loading: boolean
  error?: string
  creating: boolean
  realtime: RealtimeState
  /** Transient success/status line; kept here so it survives board remounts. */
  notice?: string
}

export interface SuperagentStoreOptions {
  /**
   * 独立作用域模式：不读写工作台 localStorage 项目记忆、connect 不自动选默认项目、
   * 只接受当前工作区已知的精确项目，并在工作区/项目根变化时失败关闭不回退。
   */
  isolated?: boolean
}

export class SuperagentStore {
  private snapshotValue: SuperagentSnapshot = {
    tickets: [], projectId: '', loading: false, creating: false, realtime: 'connecting',
  }
  private readonly listeners = new Set<() => void>()
  private readonly isolated: boolean
  private isolatedBinding?: IsolatedBinding
  private refreshTimer?: ReturnType<typeof setTimeout>
  private noticeTimer?: ReturnType<typeof setTimeout>
  /** 选择代次：真实的工作区或项目身份变化才自增，同项目刷新不使当前操作失效。 */
  private projectEpoch = 0
  private connectEpoch = 0
  private selectProjectEpoch = 0
  private contextReadEpoch = 0
  private contextWriteEpoch = 0

  /** 首次读取工作区前捕获选择代次；首次连接自动选择默认项目并不是用户切换。 */
  selectionGeneration(): number { return this.projectEpoch }

  selectionGuard(): () => boolean {
    const epoch = this.projectEpoch
    return () => this.projectEpoch === epoch
  }

  /** 捕获工作区与项目身份；切走再切回也不能恢复过期操作。 */
  projectGuard(): () => boolean {
    const { projectId, workspace } = this.snapshotValue
    const sameSelection = this.selectionGuard()
    return () => sameSelection() && this.snapshotValue.projectId === projectId
      && this.snapshotValue.workspace?.workspaceRoot === workspace?.workspaceRoot
  }

  /** 任务选择代次：只有最后一次 select 的详情可以落地，避免乱序响应覆盖用户的新选择。 */
  private selectEpoch = 0
  /** 当前在途刷新。按项目与选择代次持有共享完成态及尾随补刷需求，避免切项目后旧清理抹掉新令牌。 */
  private refreshInFlight?: RefreshToken

  constructor(private readonly api: SuperagentApi, options: SuperagentStoreOptions = {}) {
    this.isolated = Boolean(options.isolated)
  }

  /** 清理当前 store 拥有的定时器和在途响应；组件卸载时调用，不影响其他 store。 */
  dispose(): void {
    this.isolatedBinding = undefined
    this.projectEpoch += 1
    this.connectEpoch += 1
    this.selectProjectEpoch += 1
    this.selectEpoch += 1
    this.contextReadEpoch += 1
    this.contextWriteEpoch += 1
    this.refreshInFlight = undefined
    if (this.refreshTimer !== undefined) { clearTimeout(this.refreshTimer); this.refreshTimer = undefined }
    if (this.noticeTimer !== undefined) { clearTimeout(this.noticeTimer); this.noticeTimer = undefined }
  }

  snapshot(): SuperagentSnapshot { return this.snapshotValue }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private update(patch: Partial<SuperagentSnapshot>): void {
    this.snapshotValue = { ...this.snapshotValue, ...patch }
    for (const listener of this.listeners) listener()
  }

  setRealtime(state: RealtimeState): void {
    if (state !== this.snapshotValue.realtime) this.update({ realtime: state })
  }

  /** Show a short-lived line above the board. Lives in the store so a remount cannot drop it. */
  notify(message: string): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer)
    this.update({ notice: message || undefined })
    if (!message) return
    this.noticeTimer = setTimeout(() => { this.update({ notice: undefined }) }, 7000)
  }

  lastProjectId(): string {
    if (this.isolated) return ''
    return readWorkbenchProject(this.snapshotValue.workspace?.workspaceRoot)
  }

  /**
   * 读取工作区与项目列表。默认只在首次连接时读；`force` 用于工作台刚登记/移除项目后
   * 刷新已过期的项目快照，避免把旧列表当成「项目不存在」。
   */
  async connect(force = false): Promise<void> {
    if (this.snapshotValue.workspace && !force) return
    const request = ++this.connectEpoch
    const sameSelection = this.selectionGuard()
    this.update({ loading: true, error: undefined })
    try {
      const workspace = await unwrap(this.api.workspace())
      if (request !== this.connectEpoch) return
      const previous = this.snapshotValue.workspace
      const current = this.snapshotValue.projectId
      const workspaceChanged = !!previous && previous.workspaceRoot !== workspace.workspaceRoot
      if (this.isolated) {
        if (current) {
          const nextBinding = resolveIsolatedBinding(workspace, current)
          if (!nextBinding || !sameIsolatedBinding(this.isolatedBinding, nextBinding)) {
            const reason = this.isolatedBinding
              ? isolatedMismatchError(this.isolatedBinding, workspace, nextBinding)
              : '当前项目绑定无效或已失效，已清空视图，请重新选择项目并重试'
            this.failClosedIsolated(reason, workspace)
            return
          }
        }
        this.update({ workspace, projectId: current, loading: false })
        return
      }
      const projectId = !workspaceChanged && current && workspace.projects.some(project => project.id === current)
        ? current : preferredProject(workspace)
      const rootChanged = !!previous && current === projectId && previous.projects.find(project => project.id === current)?.projectRoot
        !== workspace.projects.find(project => project.id === projectId)?.projectRoot
      if (workspaceChanged || rootChanged || (current && current !== projectId)) this.resetProject(projectId, workspace)
      this.update({ workspace, projectId, loading: false })
    } catch (error) {
      if (request !== this.connectEpoch) return
      if (this.isolated && this.snapshotValue.projectId) {
        this.failClosedIsolated(`读取权威工作区失败，已清空当前项目视图，请重新选择项目并重试（${errorText(error)}）`, undefined, true)
        return
      }
      this.update({ loading: false, ...(sameSelection() ? { error: errorText(error) } : {}) })
    }
  }

  async selectProject(projectId: string): Promise<void> {
    if (!projectId) {
      if (this.isolated && (this.snapshotValue.projectId || this.isolatedBinding)) this.resetProject('')
      return
    }
    if (this.isolated) {
      const request = ++this.selectProjectEpoch
      if (!this.snapshotValue.workspace) await this.connect()
      if (request !== this.selectProjectEpoch) return
      const workspace = this.snapshotValue.workspace
      const binding = workspace ? resolveIsolatedBinding(workspace, projectId) : undefined
      if (!workspace || !binding) {
        if (this.snapshotValue.projectId || this.isolatedBinding) {
          this.failClosedIsolated(
            workspace ? `项目 ${projectId} 不存在或根目录无效，已清空视图，请重新选择项目` : (this.snapshotValue.error ?? '读取工作区失败，请重新选择项目'),
            workspace,
          )
        } else if (workspace) {
          this.update({ error: `项目 ${projectId} 不存在或根目录无效，请重新选择项目` })
        }
        return
      }
      if (this.snapshotValue.projectId !== binding.projectId || !sameIsolatedBinding(this.isolatedBinding, binding)) {
        this.resetProject(binding.projectId)
      }
      this.isolatedBinding = binding
      await this.refresh()
      return
    }
    // 面板里换项目等于工作台里换项目：写回同一个记忆键，刷新后两边都停在同一处。
    writeWorkbenchProject(this.snapshotValue.workspace?.workspaceRoot, projectId)
    if (this.snapshotValue.projectId !== projectId) this.resetProject(projectId)
    await this.refresh()
  }

  private resetProject(projectId: string, workspace?: SuperagentWorkspaceView): void {
    // 新选择让此前所有在途读取失效：旧项目的 board/detail 与旧任务详情都不再属于当前上下文。
    this.isolatedBinding = undefined
    this.projectEpoch += 1
    this.selectEpoch += 1
    this.refreshInFlight = undefined
    if (this.refreshTimer !== undefined) { clearTimeout(this.refreshTimer); this.refreshTimer = undefined }
    if (this.noticeTimer !== undefined) { clearTimeout(this.noticeTimer); this.noticeTimer = undefined }
    this.update({
      ...(workspace ? { workspace } : {}),
      projectId, creating: false, detail: undefined, selectedTicketId: undefined, board: undefined, policy: undefined, runCenter: undefined,
      policyLoading: Boolean(projectId), policyError: undefined,
      workflow: undefined, tickets: [], contextItems: undefined, error: undefined,
      contextLoading: false, contextError: undefined, notice: undefined,
    })
  }

  private failClosedIsolated(error: string, workspace?: SuperagentWorkspaceView, clearWorkspace = false): void {
    this.isolatedBinding = undefined
    this.projectEpoch += 1
    this.selectEpoch += 1
    this.refreshInFlight = undefined
    if (this.refreshTimer !== undefined) { clearTimeout(this.refreshTimer); this.refreshTimer = undefined }
    if (this.noticeTimer !== undefined) { clearTimeout(this.noticeTimer); this.noticeTimer = undefined }
    this.update({
      ...(clearWorkspace ? { workspace: undefined } : workspace ? { workspace } : {}),
      projectId: '', loading: false, creating: false, detail: undefined, selectedTicketId: undefined,
      board: undefined, policy: undefined, runCenter: undefined,
      policyLoading: false, policyError: undefined,
      workflow: undefined, tickets: [], contextItems: undefined, error,
      contextLoading: false, contextError: undefined, notice: undefined,
    })
  }

  private clearInvalidNativeResponse(error: string, workspace?: SuperagentWorkspaceView): void {
    this.selectEpoch += 1
    this.contextWriteEpoch += 1
    if (this.noticeTimer !== undefined) { clearTimeout(this.noticeTimer); this.noticeTimer = undefined }
    this.update({
      ...(workspace ? { workspace } : {}),
      board: undefined,
      workflow: undefined,
      tickets: [],
      detail: undefined,
      selectedTicketId: undefined,
      policyLoading: false,
      notice: undefined,
      error,
    })
  }

  async refresh(): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    const epoch = this.projectEpoch
    // 同一项目与代次的并发刷新共享完成态并登记一次尾随补刷，保证读在途期间的新写入会被因果更晚地读到。
    const active = this.refreshInFlight
    if (active && active.projectId === projectId && active.epoch === epoch) {
      active.pending = true
      return active.done
    }
    let resolveDone!: () => void
    const done = new Promise<void>(resolve => { resolveDone = resolve })
    const token: RefreshToken = { projectId, epoch, pending: false, done }
    this.refreshInFlight = token
    const stillCurrent = (): boolean => this.projectEpoch === token.epoch && this.snapshotValue.projectId === projectId
    try {
      while (stillCurrent()) {
        token.pending = false
        await this.refreshOnce(projectId, stillCurrent)
        if (!token.pending || !stillCurrent()) break
      }
    } finally {
      if (this.refreshInFlight === token) this.refreshInFlight = undefined
      resolveDone()
    }
  }

  private async refreshOnce(projectId: string, stillCurrent: () => boolean): Promise<void> {
    if (!this.snapshotValue.policy && !this.snapshotValue.policyError) {
      this.update({ policyLoading: true })
      if (!stillCurrent()) return
    }
    let workspace: SuperagentWorkspaceView | undefined
    try {
      let expectedRoot = ''
      if (this.isolated) {
        const bound = this.isolatedBinding
        if (!bound || bound.projectId !== canonicalId(projectId) || !bound.workspaceRoot || !bound.projectRoot) {
          this.failClosedIsolated('当前项目绑定无效或已失效，已清空视图，请重新选择项目并重试')
          return
        }
        try {
          workspace = await unwrap(this.api.workspace())
        } catch (error) {
          if (!stillCurrent()) return
          this.failClosedIsolated(`读取权威工作区失败，已清空当前项目视图，请重新选择项目并重试（${errorText(error)}）`, undefined, true)
          return
        }
        if (!stillCurrent()) return
        const currentBinding = resolveIsolatedBinding(workspace, bound.projectId)
        if (!currentBinding || !sameIsolatedBinding(bound, currentBinding)) {
          this.failClosedIsolated(isolatedMismatchError(bound, workspace, currentBinding), workspace)
          return
        }
        expectedRoot = bound.projectRoot
      } else {
        workspace = this.snapshotValue.workspace ?? await unwrap(this.api.workspace())
        if (!stillCurrent()) return
        // 工作台侧切换项目会更新同一个记忆键；面板在下一轮刷新时跟随，避免两处项目各说各话。
        const followed = readWorkbenchProject(workspace.workspaceRoot)
        if (followed && followed !== projectId && workspace.projects.some(project => project.id === followed)) {
          this.update({ workspace })
          if (!stillCurrent()) return
          await this.selectProject(followed)
          return
        }
        expectedRoot = canonicalRoot(workspace.projects.find(project => canonicalId(project.id) === canonicalId(projectId))?.projectRoot)
      }
      const [board, policyResult] = await Promise.all([
        unwrap(this.api.board(projectId, undefined)),
        unwrap(this.api.projectPolicy(projectId))
          .then(value => ({ ok: true as const, value }))
          .catch(error => ({ ok: false as const, error: errorText(error) })),
      ])
      // 等待期间用户可能已经切项目：旧项目的看板不能覆盖新项目。
      if (!stillCurrent()) return
      const boardError = validateBoardResponse(board, projectId, expectedRoot, this.isolated)
      if (boardError) {
        if (this.isolated) {
          this.failClosedIsolated(boardError, workspace)
        } else {
          this.clearInvalidNativeResponse(boardError, workspace)
        }
        return
      }
      let workflow = projectWorkflowFromBoard(board)
      if (!workflow) {
        if (this.isolated) {
          this.failClosedIsolated('看板响应缺少完整工作流投影，已拒绝发布，请重新选择项目并重试', workspace)
          return
        }
        const fallbackWorkflow = await unwrap(this.api.workflow(projectId, undefined)).catch(() => undefined)
        if (!stillCurrent()) return
        if (fallbackWorkflow) {
          const workflowError = validateWorkflowResponse(fallbackWorkflow, projectId, expectedRoot)
          if (workflowError) {
            this.clearInvalidNativeResponse(workflowError, workspace)
            return
          }
          workflow = fallbackWorkflow
        }
      }
      const tickets = board.tickets.map(item => item.ticket)
      const selectedBefore = this.snapshotValue.selectedTicketId
      const selected = selectedBefore
        ?? tickets.find(ticket => ['IN_PROGRESS', 'ASSIGNED', 'REVIEW', 'BLOCKED'].includes(ticket.status))?.ticketId
      this.update({
        workspace, board, workflow, tickets, error: undefined,
        policy: policyResult.ok ? policyResult.value : this.snapshotValue.policy,
        policyLoading: false,
        policyError: policyResult.ok ? undefined : policyResult.error,
      })
      // 自动选择只在用户没有中途换任务时生效；用户点了别的任务就不该被这轮刷新改回去。
      if (stillCurrent() && selected && this.snapshotValue.selectedTicketId === selectedBefore) {
        await this.select(selected, false)
      }
    } catch (error) {
      if (!stillCurrent()) return
      if (this.isolated) {
        this.failClosedIsolated(errorText(error), workspace)
      } else {
        this.update({ error: errorText(error), policyLoading: false })
      }
    }
  }

  async loadRunCenter(): Promise<RunCenterView | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    const current = this.projectGuard()
    try {
      const view = await unwrap(this.api.runCenter(projectId))
      if (current()) this.update({ runCenter: view, error: undefined })
      return view
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
      return undefined
    }
  }

  /** Workflow node for the current selection; falls back to the board projection. */
  task(ticketId = this.snapshotValue.selectedTicketId): ProjectWorkflow['tasks'][number] | undefined {
    return this.snapshotValue.workflow?.tasks.find(task => task.ticket.ticketId === ticketId)
      ?? this.snapshotValue.board?.tasks?.find(task => task.ticket.ticketId === ticketId)
  }

  async loadContext(force = false): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    if (this.snapshotValue.contextItems && !force) return
    const sameProject = this.projectGuard()
    const epoch = ++this.contextReadEpoch
    const current = () => sameProject() && epoch === this.contextReadEpoch
    this.update({ contextLoading: true, contextItems: undefined, contextError: undefined })
    try {
      const contextItems = await unwrap(this.api.workbenchContext(projectId))
      if (current()) this.update({ contextItems, contextLoading: false })
    } catch (error) {
      if (current()) this.update({ contextLoading: false, contextError: errorText(error) })
    }
  }

  attachContext(input: AttachContextInput): Promise<boolean> {
    return this.commitContext(input.ticketId, () => this.api.attachContext(input))
  }

  refreshContext(ticketId: string): Promise<boolean> {
    return this.commitContext(ticketId, () => this.api.refreshContext(ticketId))
  }

  private async commitContext(ticketId: string, save: () => Promise<RemoteResult<TicketDetailView>>): Promise<boolean> {
    const { projectId, selectedTicketId } = this.snapshotValue
    if (!projectId || (selectedTicketId && selectedTicketId !== ticketId)) return false
    const sameProject = this.projectGuard()
    const epoch = ++this.contextWriteEpoch
    const current = () => sameProject() && epoch === this.contextWriteEpoch
      && (!this.snapshotValue.selectedTicketId || this.snapshotValue.selectedTicketId === ticketId)
    try {
      const detail = await unwrap(save())
      if (!current()) return false
      if (detail.ticket.ticketId !== ticketId || !this.ticketInCurrentProject(detail.ticket)) {
        throw new Error('上下文回执与当前任务不匹配，请刷新任务后核对')
      }
      this.update({ detail, selectedTicketId: ticketId, error: undefined })
      await this.refresh()
      if (!current()) return false
      await this.selectIfSelected(ticketId)
      return current()
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
      return false
    }
  }

  /** Picks the project that owns this orchestrator session; used by the board pane. */
  async attachSession(sessionId: string): Promise<void> {
    if (!this.snapshotValue.workspace) await this.connect()
    const workspace = this.snapshotValue.workspace
    if (!workspace) return
    // 扫描项目期间用户可能自己切了项目：一旦代次变化就停手，不能把面板拽回扫描结果。
    const epoch = this.projectEpoch
    const stale = (): boolean => this.projectEpoch !== epoch
    const current = this.snapshotValue.projectId
    if (current) {
      try {
        const expected = await unwrap(this.api.orchestratorId(current))
        if (stale()) return
        if (expected.sessionId === sessionId) return
      } catch { if (stale()) return /* 落回全量扫描 */ }
    }
    for (const project of workspace.projects) {
      try {
        const expected = await unwrap(this.api.orchestratorId(project.id))
        if (stale()) return
        if (expected.sessionId === sessionId) {
          await this.selectProject(project.id)
          return
        }
      } catch { if (stale()) return /* 试下一个项目 */ }
    }
    if (!this.isolated) {
      const fallback = workspace.projects[0]?.id
      if (fallback && !stale()) await this.selectProject(fallback)
    }
  }

  /** Coalesces host change notifications so one burst of writes results in one read. */
  applyChange(change: SuperagentChange): void {
    if (change.projectId !== this.snapshotValue.projectId) return
    if (this.refreshTimer !== undefined) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      void this.refresh()
    }, 120)
  }

  async select(ticketId: string, notify = true): Promise<void> {
    // 每次选择拿一个代次号：响应回来时只有仍是最后一次选择、且项目没换，才允许写入。
    const epoch = ++this.selectEpoch
    const sameProject = this.projectGuard()
    const current = (): boolean => epoch === this.selectEpoch && sameProject()
    const previousDetail = this.snapshotValue.detail
    const previousTicket = this.snapshotValue.selectedTicketId
    if (notify && this.snapshotValue.selectedTicketId !== ticketId) {
      ++this.contextWriteEpoch
      this.update({ selectedTicketId: ticketId, detail: undefined })
    }
    try {
      const detail = await unwrap(this.api.ticket(ticketId))
      if (!current()) return
      if (detail.ticket.ticketId !== ticketId || !this.ticketInCurrentProject(detail.ticket)) {
        const restore = previousDetail && previousDetail.ticket.ticketId === previousTicket && this.ticketInCurrentProject(previousDetail.ticket)
        this.update({ detail: restore ? previousDetail : undefined, selectedTicketId: restore ? previousTicket : undefined,
          error: '任务详情回执与当前项目或任务不匹配，请刷新后核对' })
        return
      }
      this.update({ detail, selectedTicketId: ticketId })
    } catch (error) {
      if (!current()) return
      this.update({ error: errorText(error) })
    }
  }

  private ticketInCurrentProject(ticket: TicketView): boolean {
    const { workspace, projectId } = this.snapshotValue
    const expectedId = canonicalId(projectId)
    if (!expectedId || canonicalId(ticket.projectId) !== expectedId) return false
    if (this.isolated) {
      const boundRoot = this.isolatedBinding?.projectId === expectedId ? this.isolatedBinding.projectRoot : ''
      return Boolean(boundRoot) && canonicalRoot(ticket.projectRoot) === boundRoot
    }
    const projectRoot = canonicalRoot(workspace?.projects.find(project => canonicalId(project.id) === expectedId)?.projectRoot)
    return !rootMismatch(ticket.projectRoot, projectRoot, false)
  }

  /** 动作结果只刷新当前已选择任务；无选中任务也不能被过期回执抢占。 */
  private async selectIfSelected(ticketId: string): Promise<void> {
    if (this.snapshotValue.selectedTicketId !== ticketId) return
    await this.select(ticketId, false)
  }

  private async refreshSelection(ticketId: string, current: () => boolean): Promise<void> {
    if (!current()) return
    await this.refresh()
    if (current()) await this.selectIfSelected(ticketId)
  }

  async loadPolicy(): Promise<ProjectPolicy | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    const current = this.projectGuard()
    this.update({ policyLoading: true, policyError: undefined })
    try {
      const policy = await unwrap(this.api.projectPolicy(projectId))
      if (!current()) return undefined
      this.update({ policy, policyLoading: false, error: undefined })
      return policy
    } catch (error) {
      if (!current()) return undefined
      const text = errorText(error)
      this.update({ policyLoading: false, policyError: text, error: text })
      return undefined
    }
  }

  async savePolicy(
    patch: Partial<ProjectPolicy>,
    expectedRevision = this.snapshotValue.policy?.revision,
  ): Promise<PolicySaveResult> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return { ok: false, error: '没有当前项目，无法保存策略' }
    const current = this.projectGuard()
    const changed = { ok: false as const, error: '项目已切换，请返回原项目核对策略' }
    const { revision: _readOnlyRevision, ...editablePatch } = patch
    if (Object.keys(editablePatch).length === 0) return { ok: false, error: '没有需要保存的策略修改' }
    try {
      const board = await unwrap(this.api.setProjectPolicy(projectId, editablePatch, expectedRevision))
      if (!current()) return changed
      const policy = await unwrap(this.api.projectPolicy(projectId)).catch(() => this.snapshotValue.policy)
      if (!current()) return changed
      this.update({ board, policy, tickets: board.tickets.map(item => item.ticket), error: undefined })
      this.notify('项目策略已保存')
      if (this.snapshotValue.selectedTicketId) await this.selectIfSelected(this.snapshotValue.selectedTicketId)
      return current() ? { ok: true, revision: policy?.revision } : changed
    } catch (error) {
      if (!current()) return changed
      const text = errorText(error)
      this.update({ error: text })
      return { ok: false, error: text }
    }
  }

  async setAutonomy(autonomy: Autonomy): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    const current = this.projectGuard()
    // 快捷开关也走 CAS：用当前快照里的策略 revision，避免静默覆盖弹窗/其他会话刚保存的策略。
    // policy 还没加载时不猜测 revision，先加载再保存，失败则把原因交回上层。
    const expectedRevision = this.snapshotValue.policy?.revision
    if (expectedRevision === undefined) {
      await this.loadPolicy()
      if (!current()) return
    }
    const revision = this.snapshotValue.policy?.revision
    if (revision === undefined) {
      this.update({ error: '项目策略尚未加载，不能切换自主级别；请重新读取策略后重试' })
      return
    }
    try {
      const board = await unwrap(this.api.setProjectAutonomy(projectId, autonomy, revision))
      if (!current()) return
      this.update({ board, tickets: board.tickets.map(item => item.ticket), error: undefined })
      if (this.snapshotValue.selectedTicketId) await this.selectIfSelected(this.snapshotValue.selectedTicketId)
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
    }
  }

  async setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<void> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.setTicketAutonomy(ticketId, autonomy))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
    }
  }

  async orchestratorId(): Promise<string | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    const current = this.projectGuard()
    try {
      const result = await unwrap(this.api.orchestratorId(projectId))
      return current() ? result.sessionId : undefined
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
      return undefined
    }
  }

  async ensureOrchestrator(sessionId = ''): Promise<string | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    const current = this.projectGuard()
    try {
      const result = await unwrap(this.api.ensureOrchestrator(projectId, sessionId))
      return current() ? result.sessionId : undefined
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
      return undefined
    }
  }

  async create(input: { title: string; goal: string; stages: TicketView['stages'][number]['name'][]; acceptance: string }): Promise<TicketView | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    const current = this.projectGuard()
    this.update({ creating: true, error: undefined })
    try {
      const ticket = await unwrap(this.api.createTicket({
        projectId,
        title: input.title,
        goal: input.goal,
        stages: input.stages,
        acceptance: input.acceptance.split('\n').map(text => text.trim()).filter(Boolean).map(text => ({ text })),
        plan: input.stages.map((stage, index) => ({
          id: `step-${index + 1}`,
          title: stage,
          stage,
          agentId: '',
          instruction: input.goal,
        })),
      }))
      if (!current()) return ticket
      this.update({ creating: false })
      await this.refresh()
      if (current() && this.ticketInCurrentProject(ticket)) await this.select(ticket.ticketId)
      return ticket
    } catch (error) {
      if (current()) this.update({ creating: false, error: errorText(error) })
      return undefined
    }
  }

  /**
   * Creates a Ticket from an in-conversation draft. Unlike `create`, the draft
   * already carries project/kind/origin/agent, so this path does not depend on
   * the board being mounted or on the currently selected project.
   */
  async createFromDraft(input: CreateTicketInput): Promise<TicketView> {
    const current = this.projectGuard()
    const ticket = await unwrap(this.api.createTicket(input))
    if (current() && this.ticketInCurrentProject(ticket)) await this.refresh().catch(() => undefined)
    return ticket
  }

  canCreateScenarioTicket(): boolean {
    return Boolean(this.api.previewTicketComposition && this.api.scenarioSources)
  }

  async previewScenarioTicket(input: CreateTicketInput): Promise<ScenarioTicketPreview> {
    if (!this.api.previewTicketComposition) throw new Error('当前宿主不支持场景任务预览')
    const preview = await unwrap(this.api.previewTicketComposition(input))
    if (!preview) throw new Error('请选择专业场景')
    return preview
  }

  async scenarioSources(projectId: string, kind: ScenarioSourceKind): Promise<ScenarioSourceOption[]> {
    if (!this.api.scenarioSources) throw new Error('当前宿主不支持场景来源选择')
    return unwrap(this.api.scenarioSources(projectId, kind))
  }

  /** Starts a Ticket created from a draft card; the card shows the id if this fails. */
  async startTicket(ticketId: string): Promise<TicketView> {
    const current = this.projectGuard()
    const ticket = await unwrap(this.api.startTicket(ticketId))
    if (current() && this.ticketInCurrentProject(ticket)) await this.refresh().catch(() => undefined)
    return ticket
  }

  canReconfirmScenario(): boolean {
    return Boolean(this.api.previewScenarioReplan && this.api.confirmScenarioReplan)
  }

  async previewScenarioReplan(input: ScenarioReplanInput): Promise<ScenarioReplanPreview> {
    if (!this.api.previewScenarioReplan) throw new Error('当前宿主不支持场景计划预览')
    return unwrap(this.api.previewScenarioReplan(input))
  }

  async confirmScenarioReplan(input: ScenarioReplanInput & { confirmation: string }): Promise<TicketView> {
    if (!this.api.confirmScenarioReplan) throw new Error('当前宿主不支持场景计划确认')
    const current = this.projectGuard()
    const ticket = await unwrap(this.api.confirmScenarioReplan(input))
    if (current() && this.ticketInCurrentProject(ticket)) await this.refreshSelection(ticket.ticketId, current).catch(() => undefined)
    return ticket
  }

  /**
   * 执行一个状态动作。返回 undefined 表示成功，返回文案表示失败：
   * 调用方（协作图卡片 / 操作条）要能在按钮附近显示原因并退出「处理中」，
   * 而不是只留一条页面级错误、按钮永远停在处理中。
   */
  async action(name: 'start' | 'continue' | 'pause' | 'resume' | 'cancel', ticketId: string): Promise<string | undefined> {
    const current = this.projectGuard()
    try {
      const ticket = name === 'start' ? await unwrap(this.api.startTicket(ticketId))
        : name === 'continue' ? await unwrap(this.api.continueTicket(ticketId))
          : name === 'pause' ? await unwrap(this.api.pauseTicket(ticketId))
            : name === 'resume' ? await unwrap(this.api.resumeTicket(ticketId))
              : await unwrap(this.api.cancelTicket(ticketId))
      await this.refreshSelection(ticket.ticketId, current)
      return undefined
    } catch (error) {
      const text = errorText(error)
      // 切换项目后旧任务的失败不该出现在新项目的看板上。
      if (current()) this.update({ error: text })
      return text
    }
  }

  async recheckDirectoryStepReport(ticketId: string, evalId: string): Promise<string | undefined> {
    if (!this.api.recheckDirectoryStepReport) return "当前工作台不支持复核已有报告"
    const current = this.projectGuard()
    try {
      await unwrap(this.api.recheckDirectoryStepReport(ticketId, evalId))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) return errorText(error)
    }
  }

  supportsStopRetry(): boolean { return typeof this.api.retryStop === 'function' }

  async retryStop(input: RetryStopInput): Promise<RetryStopResult> {
    if (!this.api.retryStop) throw Error('宿主未提供停止核验入口')
    const result=await unwrap(this.api.retryStop(input))
    await this.loadRunCenter()
    return result
  }

  async retry(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<string | undefined> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.retryTicket(ticketId, mode))
      await this.refreshSelection(ticketId, current)
      return undefined
    } catch (error) {
      const text = errorText(error)
      if (current()) this.update({ error: text })
      return text
    }
  }

  /** 人工启动独立审核；它只派发固定 Reviewer，不提交审核结论，也不代替最终验收。 */
  async startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<string | undefined> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.startReview(ticketId, targetKind))
      await this.refreshSelection(ticketId, current)
      return undefined
    } catch (error) {
      const text = errorText(error)
      if (current()) this.update({ error: text })
      return text
    }
  }

  pendingDecision(detail: TicketDetailView) {
    return decisionController(this.api).getPending(detail.ticket)
  }

  async decide(
    detail: TicketDetailView,
    decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE',
    note: string,
    replay = false,
    riskDecisions?: import('../shared/api.ts').RiskDecisionInput[],
  ): Promise<void> {
    const { ticketId } = detail.ticket
    if (this.snapshotValue.detail !== detail || this.snapshotValue.selectedTicketId !== ticketId) return
    const projectCurrent = this.projectGuard()
    const generation = this.selectEpoch
    const current = () => projectCurrent() && this.snapshotValue.selectedTicketId === ticketId && generation === this.selectEpoch
    try {
      await sendDecision(this.api, detail, decision, note, replay, riskDecisions)
      if (!current()) return
      this.update({ error: undefined })
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.decisionError(error)
    }
  }

  private decisionError(error: unknown): void {
    if (error instanceof DecisionAccessDenied) {
      this.selectEpoch++
      this.update({ detail: undefined, selectedTicketId: undefined, error: error.message })
    } else this.update({ error: errorText(error) })
  }

  async decideApproval(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket'): Promise<void> {
    const current = this.projectGuard()
    try {
      if (!this.api.decideApprovalV2) throw new Error('请升级工作台后重新审批。')
      const detail = this.snapshotValue.detail
      if (!detail || detail.ticket.ticketId !== ticketId || !this.ticketInCurrentProject(detail.ticket)) return
      const approval = detail.approvals.find(row => row.approvalId === approvalId)
      if (!approval) throw new Error('请刷新后重新核对审批事项。')
      await unwrap(this.api.decideApprovalV2(ticketId, approvalId, approve, scope, approval.decisionRequestId ?? crypto.randomUUID()))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.decisionError(error)
    }
  }

  async fail(ticketId: string, reason: string): Promise<void> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.failTicket(ticketId, reason))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
    }
  }
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try { return JSON.stringify(error) } catch { return String(error) }
}
