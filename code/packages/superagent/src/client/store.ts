import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ApprovalView, AttachContextInput, Autonomy, BoardView, CreateTicketInput, ProjectPolicy, ProjectWorkflow,
  SuperagentChange, SuperagentWorkspaceView, TicketDetailView, TicketView, WorkbenchContextItem,
} from '../shared/api.ts'

export interface SuperagentApi {
  workspace(): Promise<RemoteResult<SuperagentWorkspaceView>>
  board(projectId: string): Promise<RemoteResult<BoardView>>
  workflow(projectId: string, ticketId?: string): Promise<RemoteResult<ProjectWorkflow>>
  workbenchContext(projectId: string): Promise<RemoteResult<WorkbenchContextItem[]>>
  attachContext(input: AttachContextInput): Promise<RemoteResult<TicketDetailView>>
  refreshContext(ticketId: string): Promise<RemoteResult<TicketDetailView>>
  projectPolicy(projectId: string): Promise<RemoteResult<ProjectPolicy>>
  setProjectPolicy(projectId: string, patch: Partial<ProjectPolicy>): Promise<RemoteResult<BoardView>>
  projectAutonomy(projectId: string): Promise<RemoteResult<{ autonomy: Autonomy }>>
  setProjectAutonomy(projectId: string, autonomy: Autonomy): Promise<RemoteResult<BoardView>>
  setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<RemoteResult<TicketView>>
  tickets(projectId: string): Promise<RemoteResult<TicketView[]>>
  ticket(ticketId: string): Promise<RemoteResult<TicketDetailView>>
  orchestratorId(projectId: string): Promise<RemoteResult<{ sessionId: string }>>
  ensureOrchestrator(projectId: string, sessionId: string): Promise<RemoteResult<{ sessionId: string; created: boolean }>>
  createTicket(input: CreateTicketInput): Promise<RemoteResult<TicketView>>
  startTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  continueTicket(ticketId: string): Promise<RemoteResult<TicketView>>
  retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<RemoteResult<TicketView>>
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

export interface SuperagentSnapshot {
  workspace?: SuperagentWorkspaceView
  board?: BoardView
  policy?: ProjectPolicy
  workflow?: ProjectWorkflow
  contextItems?: WorkbenchContextItem[]
  contextLoading?: boolean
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

export class SuperagentStore {
  private snapshotValue: SuperagentSnapshot = {
    tickets: [], projectId: '', loading: false, creating: false, realtime: 'connecting',
  }
  private readonly listeners = new Set<() => void>()
  private refreshTimer?: ReturnType<typeof setTimeout>
  private noticeTimer?: ReturnType<typeof setTimeout>
  private refreshing = false

  constructor(private readonly api: SuperagentApi) {}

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
    return readWorkbenchProject(this.snapshotValue.workspace?.workspaceRoot)
  }

  async connect(): Promise<void> {
    if (this.snapshotValue.workspace) return
    this.update({ loading: true, error: undefined })
    try {
      const workspace = await unwrap(this.api.workspace())
      this.update({ workspace, projectId: preferredProject(workspace), loading: false })
    } catch (error) {
      this.update({ loading: false, error: errorText(error) })
    }
  }

  async selectProject(projectId: string): Promise<void> {
    // 面板里换项目等于工作台里换项目：写回同一个记忆键，刷新后两边都停在同一处。
    writeWorkbenchProject(this.snapshotValue.workspace?.workspaceRoot, projectId)
    this.update({
      projectId, detail: undefined, selectedTicketId: undefined, board: undefined, policy: undefined,
      workflow: undefined, tickets: [], contextItems: undefined,
    })
    await this.refresh()
  }

  async refresh(): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId || this.refreshing) return
    this.refreshing = true
    try {
      const workspace = this.snapshotValue.workspace ?? await unwrap(this.api.workspace())
      // 工作台侧切换项目会更新同一个记忆键；面板在下一轮刷新时跟随，避免两处项目各说各话。
      const followed = readWorkbenchProject(workspace.workspaceRoot)
      if (followed && followed !== projectId && workspace.projects.some(project => project.id === followed)) {
        this.refreshing = false
        this.update({ workspace })
        await this.selectProject(followed)
        return
      }
      const [board, workflow, policy] = await Promise.all([
        unwrap(this.api.board(projectId)),
        unwrap(this.api.workflow(projectId, undefined)).catch(() => undefined),
        unwrap(this.api.projectPolicy(projectId)).catch(() => undefined),
      ])
      const tickets = board.tickets.map(item => item.ticket)
      const selected = this.snapshotValue.selectedTicketId
        ?? tickets.find(ticket => ['IN_PROGRESS', 'ASSIGNED', 'REVIEW', 'BLOCKED'].includes(ticket.status))?.ticketId
      this.update({ workspace, board, workflow, policy, tickets, error: undefined })
      if (selected) await this.select(selected, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    } finally {
      this.refreshing = false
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
    this.update({ contextLoading: true })
    try {
      const contextItems = await unwrap(this.api.workbenchContext(projectId))
      this.update({ contextItems, contextLoading: false })
    } catch (error) {
      this.update({ contextLoading: false, error: errorText(error) })
    }
  }

  async attachContext(input: AttachContextInput): Promise<boolean> {
    try {
      const detail = await unwrap(this.api.attachContext(input))
      this.update({ detail, selectedTicketId: input.ticketId, error: undefined })
      await this.refresh()
      await this.select(input.ticketId, false)
      return true
    } catch (error) {
      this.update({ error: errorText(error) })
      return false
    }
  }

  async refreshContext(ticketId: string): Promise<boolean> {
    try {
      const detail = await unwrap(this.api.refreshContext(ticketId))
      this.update({ detail, selectedTicketId: ticketId, error: undefined })
      await this.refresh()
      await this.select(ticketId, false)
      return true
    } catch (error) {
      this.update({ error: errorText(error) })
      return false
    }
  }

  /** Picks the project that owns this orchestrator session; used by the board pane. */
  async attachSession(sessionId: string): Promise<void> {
    if (!this.snapshotValue.workspace) await this.connect()
    const workspace = this.snapshotValue.workspace
    if (!workspace) return
    const current = this.snapshotValue.projectId
    if (current) {
      try {
        const expected = await unwrap(this.api.orchestratorId(current))
        if (expected.sessionId === sessionId) return
      } catch { /* fall through to a full scan */ }
    }
    for (const project of workspace.projects) {
      try {
        const expected = await unwrap(this.api.orchestratorId(project.id))
        if (expected.sessionId === sessionId) {
          await this.selectProject(project.id)
          return
        }
      } catch { /* try the next project */ }
    }
    const fallback = workspace.projects[0]?.id
    if (fallback) await this.selectProject(fallback)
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
    if (notify) this.update({ selectedTicketId: ticketId })
    try {
      const detail = await unwrap(this.api.ticket(ticketId))
      this.update({ detail, selectedTicketId: ticketId })
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async loadPolicy(): Promise<ProjectPolicy | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    try {
      const policy = await unwrap(this.api.projectPolicy(projectId))
      this.update({ policy, error: undefined })
      return policy
    } catch (error) {
      this.update({ error: errorText(error) })
      return undefined
    }
  }

  async savePolicy(patch: Partial<ProjectPolicy>): Promise<boolean> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return false
    try {
      const board = await unwrap(this.api.setProjectPolicy(projectId, patch))
      const policy = await unwrap(this.api.projectPolicy(projectId)).catch(() => this.snapshotValue.policy)
      this.update({ board, policy, tickets: board.tickets.map(item => item.ticket), error: undefined })
      this.notify('项目策略已保存')
      if (this.snapshotValue.selectedTicketId) await this.select(this.snapshotValue.selectedTicketId, false)
      return true
    } catch (error) {
      this.update({ error: errorText(error) })
      return false
    }
  }

  async setAutonomy(autonomy: Autonomy): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    try {
      const board = await unwrap(this.api.setProjectAutonomy(projectId, autonomy))
      this.update({ board, tickets: board.tickets.map(item => item.ticket), error: undefined })
      if (this.snapshotValue.selectedTicketId) await this.select(this.snapshotValue.selectedTicketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async setTicketAutonomy(ticketId: string, autonomy: Autonomy): Promise<void> {
    try {
      await unwrap(this.api.setTicketAutonomy(ticketId, autonomy))
      await this.refresh()
      await this.select(ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async orchestratorId(): Promise<string | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    try {
      return (await unwrap(this.api.orchestratorId(projectId))).sessionId
    } catch (error) {
      this.update({ error: errorText(error) })
      return undefined
    }
  }

  async ensureOrchestrator(sessionId = ''): Promise<string | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
    try {
      const result = await unwrap(this.api.ensureOrchestrator(projectId, sessionId))
      return result.sessionId
    } catch (error) {
      this.update({ error: errorText(error) })
      return undefined
    }
  }

  async create(input: { title: string; goal: string; stages: TicketView['stages'][number]['name'][]; acceptance: string }): Promise<TicketView | undefined> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return undefined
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
      this.update({ creating: false })
      await this.refresh()
      await this.select(ticket.ticketId)
      return ticket
    } catch (error) {
      this.update({ creating: false, error: errorText(error) })
      return undefined
    }
  }

  /**
   * Creates a Ticket from an in-conversation draft. Unlike `create`, the draft
   * already carries project/kind/origin/agent, so this path does not depend on
   * the board being mounted or on the currently selected project.
   */
  async createFromDraft(input: CreateTicketInput): Promise<TicketView> {
    const ticket = await unwrap(this.api.createTicket(input))
    await this.refresh().catch(() => undefined)
    return ticket
  }

  /** Starts a Ticket created from a draft card; the card shows the id if this fails. */
  async startTicket(ticketId: string): Promise<TicketView> {
    const ticket = await unwrap(this.api.startTicket(ticketId))
    await this.refresh().catch(() => undefined)
    return ticket
  }

  async action(name: 'start' | 'continue' | 'pause' | 'resume' | 'cancel', ticketId: string): Promise<void> {
    try {
      const ticket = name === 'start' ? await unwrap(this.api.startTicket(ticketId))
        : name === 'continue' ? await unwrap(this.api.continueTicket(ticketId))
          : name === 'pause' ? await unwrap(this.api.pauseTicket(ticketId))
            : name === 'resume' ? await unwrap(this.api.resumeTicket(ticketId))
              : await unwrap(this.api.cancelTicket(ticketId))
      await this.refresh()
      await this.select(ticket.ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async retry(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<void> {
    try {
      await unwrap(this.api.retryTicket(ticketId, mode))
      await this.refresh()
      await this.select(ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async decide(ticketId: string, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string): Promise<void> {
    try {
      await unwrap(this.api.decideTicket(ticketId, decision, note))
      await this.refresh()
      await this.select(ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async decideApproval(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket'): Promise<void> {
    try {
      await unwrap(this.api.decideApproval(approvalId, approve, scope, 'ui'))
      await this.refresh()
      await this.select(ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }

  async fail(ticketId: string, reason: string): Promise<void> {
    try {
      await unwrap(this.api.failTicket(ticketId, reason))
      await this.refresh()
      await this.select(ticketId, false)
    } catch (error) {
      this.update({ error: errorText(error) })
    }
  }
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try { return JSON.stringify(error) } catch { return String(error) }
}
