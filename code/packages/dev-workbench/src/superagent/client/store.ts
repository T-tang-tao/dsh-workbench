import type { WorkScenarioDraft } from '../shared/api.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApprovalView, AttachContextInput, Autonomy, BoardView, CapabilityView, CreateTicketInput, ProjectPolicy, ProjectWorkflow, PromptStateView,
  ReviewTargetKind, SavePromptsInput, ScenarioReplanInput, ScenarioReplanPreview, ScenarioSourceKind, ScenarioSourceOption, ScenarioTicketPreview,
  MigrationCheckView, RunCenterView, SuperagentChange, SuperagentTeamView, SuperagentWorkspaceView, TicketDetailView, SessionToolAuditView, TicketView, WorkbenchContextItem, WorkControlView, WorkControlBindResult, VersionHandoffInput,
} from '../shared/api.ts'

export interface SuperagentApi {
  workspace(): Promise<RemoteResult<SuperagentWorkspaceView>>
  team(): Promise<RemoteResult<SuperagentTeamView>>
  board(projectId: string, summary?: boolean): Promise<RemoteResult<BoardView>>
  runCenter(projectId: string): Promise<RemoteResult<RunCenterView>>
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
  decideTicket(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string): Promise<RemoteResult<TicketView>>
  approvals(ticketId: string): Promise<RemoteResult<ApprovalView[]>>
  decideApproval(approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', decidedBy: string): Promise<RemoteResult<TicketDetailView>>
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
  if (!result.ok) throw new Error(result.error.message)
  return result.value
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
  /** 当前在途刷新。用对象身份比较而不是布尔值：切项目后旧刷新的清理不能清掉新刷新的标记。 */
  private refreshInFlight?: { projectId: string; epoch: number }

  constructor(private readonly api: SuperagentApi, options: SuperagentStoreOptions = {}) {
    this.isolated = Boolean(options.isolated)
  }

  /** 清理当前 store 拥有的定时器和在途响应；组件卸载时调用，不影响其他 store。 */
  dispose(): void {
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
        const previousProject = previous?.projects.find(project => project.id === current)
        const nextProject = workspace.projects.find(project => project.id === current)
        const rootChanged = !!previous && !!current && !!nextProject && previousProject?.projectRoot !== nextProject.projectRoot
        const projectId = !workspaceChanged && !rootChanged && current && nextProject ? current : ''
        if (workspaceChanged || rootChanged || (current && current !== projectId)) this.resetProject(projectId, workspace)
        this.update({ workspace, projectId, loading: false })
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
      this.update({ loading: false, ...(sameSelection() ? { error: errorText(error) } : {}) })
    }
  }

  async selectProject(projectId: string): Promise<void> {
    if (!projectId) {
      if (this.isolated && this.snapshotValue.projectId) this.resetProject('')
      return
    }
    if (this.isolated) {
      const request = ++this.selectProjectEpoch
      if (!this.snapshotValue.workspace) await this.connect()
      if (request !== this.selectProjectEpoch) return
      const workspace = this.snapshotValue.workspace
      if (!workspace || !workspace.projects.some(project => project.id === projectId)) {
        if (this.snapshotValue.projectId) this.resetProject('')
        return
      }
      if (this.snapshotValue.projectId !== projectId) this.resetProject(projectId)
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
    this.projectEpoch += 1
    this.selectEpoch += 1
    this.refreshInFlight = undefined
    if (this.refreshTimer !== undefined) { clearTimeout(this.refreshTimer); this.refreshTimer = undefined }
    if (this.noticeTimer !== undefined) { clearTimeout(this.noticeTimer); this.noticeTimer = undefined }
    this.update({
      ...(workspace ? { workspace } : {}),
      projectId, creating: false, detail: undefined, selectedTicketId: undefined, board: undefined, policy: undefined, runCenter: undefined,
      policyLoading: true, policyError: undefined,
      workflow: undefined, tickets: [], contextItems: undefined, error: undefined,
      contextLoading: false, contextError: undefined, notice: undefined,
    })
  }

  async refresh(): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    // 同一项目的并发轮询合并成一次；换了项目则允许新项目立刻刷新，不被旧请求挡住。
    if (this.refreshInFlight?.projectId === projectId) return
    const token = { projectId, epoch: this.projectEpoch }
    this.refreshInFlight = token
    if (!this.snapshotValue.policy && !this.snapshotValue.policyError) this.update({ policyLoading: true })
    const stillCurrent = (): boolean => this.projectEpoch === token.epoch && this.snapshotValue.projectId === projectId
    try {
      const workspace = this.snapshotValue.workspace ?? await unwrap(this.api.workspace())
      if (!stillCurrent()) return
      // 工作台侧切换项目会更新同一个记忆键；面板在下一轮刷新时跟随，避免两处项目各说各话。
      if (!this.isolated) {
        const followed = readWorkbenchProject(workspace.workspaceRoot)
        if (followed && followed !== projectId && workspace.projects.some(project => project.id === followed)) {
          this.update({ workspace })
          await this.selectProject(followed)
          return
        }
      }
      const [board, workflow, policyResult] = await Promise.all([
        unwrap(this.api.board(projectId, undefined)),
        unwrap(this.api.workflow(projectId, undefined)).catch(() => undefined),
        unwrap(this.api.projectPolicy(projectId))
          .then(value => ({ ok: true as const, value }))
          .catch(error => ({ ok: false as const, error: errorText(error) })),
      ])
      // 等待期间用户可能已经切项目：旧项目的看板不能覆盖新项目。
      if (!stillCurrent()) return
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
      if (selected && this.snapshotValue.selectedTicketId === selectedBefore) await this.select(selected, false)
    } catch (error) {
      if (stillCurrent()) this.update({ error: errorText(error) })
    } finally {
      if (this.refreshInFlight === token) this.refreshInFlight = undefined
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
    const projectRoot = workspace?.projects.find(project => project.id === projectId)?.projectRoot
    return ticket.projectId === projectId && (!projectRoot || ticket.projectRoot === projectRoot)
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

  async decide(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string): Promise<void> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.decideTicket(ticketId, decision, note))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
    }
  }

  async decideApproval(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket'): Promise<void> {
    const current = this.projectGuard()
    try {
      await unwrap(this.api.decideApproval(approvalId, approve, scope, 'ui'))
      await this.refreshSelection(ticketId, current)
    } catch (error) {
      if (current()) this.update({ error: errorText(error) })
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
