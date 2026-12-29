import { DecisionAccessDenied } from '../../../superagent/client/human-decision.ts'
import { errorText as messageOf } from '../../api.js'
import type { BoardView, ProjectOption, ProjectWorkflow, RunCenterView, RetryStopInput, RetryStopResult, TicketDetailView, VersionHandoffInput } from '../../../superagent/shared/api.ts'
import type { AgentCenterService } from '../../../superagent/client/agentCenter.ts'
import { mergeWorkspaceHealth, summarizeProject, tasksOf, type ProjectFleetSummary, type ProjectSummaryView, type WorkspaceHealthView } from './agentCenterView.ts'

/**
 * Agent Center 页面级缓存：以 projectId 为键、按项目代次丢弃旧响应。
 *
 * 与 SuperAgent 看板的 `SuperagentStore` 分开：这里不维护“当前主控会话”，也不改工作台项目记忆；
 * 只负责总览摘要、当前项目 workflow/board、选中 Ticket 详情、运行中心与动作后的重读。
 * 失败时保留最后一次成功快照并标 stale，绝不把失败写成零数据。
 */

function matchesBoardProject(board: BoardView, projectId: string): boolean {
  return board.project.id === projectId
    && board.tickets.every(row => row.ticket.projectId === projectId)
    && (!board.tasks || board.tasks.every(task => task.ticket.projectId === projectId))
}

export interface AgentCenterWorkspace {
  projects: ProjectOption[]
  maxConcurrentWorkers: number
}

export interface AgentCenterSnapshot {
  workspace?: AgentCenterWorkspace
  summaries: ProjectFleetSummary[]
  overviewLoading: boolean
  overviewError?: string
  overviewUpdatedAt?: string
  overviewStale: boolean
  projectId?: string
  board?: BoardView
  workflow?: ProjectWorkflow
  projectLoading: boolean
  projectError?: string
  projectStale: boolean
  projectUpdatedAt?: string
  detail?: TicketDetailView
  detailTicketId?: string
  detailLoading: boolean
  detailError?: string
  runCenter?: RunCenterView
  runCenterProjectId?: string
  runCenterLoading: boolean
  runCenterError?: string
  actionBusy?: string
  actionError?: string
  notice?: string
}

const NOTICE_MS = 6000

function nowIso(): string {
  return new Date().toISOString()
}

const DETAIL_READ_TIMEOUT_MS = 15_000

async function deadlineRead<T>(pending: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([pending, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}超时，请原位重试`)), DETAIL_READ_TIMEOUT_MS)
    })])
  } finally { if (timer !== undefined) clearTimeout(timer) }
}

export class AgentCenterStore {
  private snapshotValue: AgentCenterSnapshot = {
    summaries: [],
    overviewLoading: false,
    overviewStale: false,
    projectLoading: false,
    projectStale: false,
    detailLoading: false,
    runCenterLoading: false,
  }
  private readonly listeners = new Set<() => void>()
  private connecting?: Promise<void>
  private overviewInFlight?: Promise<void>
  private projectInFlight?: { projectId: string; epoch: number; promise: Promise<void> }
  private overviewEpoch = 0
  private projectEpoch = 0
  private detailEpoch = 0
  private runEpoch = 0
  private actionEpoch = 0
  private detailSelection = 0
  private noticeTimer?: ReturnType<typeof setTimeout>
  /** 总览投影缓存：轮询只改 loading/stale 等标志时，不重复计算整页项目卡与健康合计。 */
  private summariesMemo?: { rows: ProjectFleetSummary[]; views: ProjectSummaryView[] }
  private healthMemo?: { views: ProjectSummaryView[]; health: WorkspaceHealthView }

  constructor(private readonly service?: AgentCenterService) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  snapshot(): AgentCenterSnapshot { return this.snapshotValue }

  private update(patch: Partial<AgentCenterSnapshot>): void {
    this.snapshotValue = { ...this.snapshotValue, ...patch }
    for (const listener of this.listeners) listener()
  }

  notify(message: string, tone: 'success' | 'error' = 'success'): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer)
    this.update(tone === 'success' ? { notice: message || undefined } : { actionError: message || undefined })
    if (!message) return
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = undefined
      this.update(tone === 'success' ? { notice: undefined } : { actionError: undefined })
    }, NOTICE_MS)
  }

  clearActionError(): void { this.update({ actionError: undefined }) }

  serviceAvailable(): boolean { return Boolean(this.service) }

  /** 工作区 + 各项目摘要。重复调用合并为一次；服务缺失时给出可读错误而不是空数据。 */
  async connect(): Promise<void> {
    if (this.connecting) return this.connecting
    if (!this.service) {
      this.update({ overviewLoading: false, overviewError: 'SuperAgent 服务未加载，无法读取项目运行状态。' })
      return
    }
    this.connecting = this.loadOverview()
    try { await this.connecting } finally { this.connecting = undefined }
  }

  async loadOverview(): Promise<void> {
    if (!this.service) return
    if (this.overviewInFlight) return this.overviewInFlight
    const token = ++this.overviewEpoch
    this.update({ overviewLoading: true, overviewError: undefined })
    const inFlight = (async (): Promise<void> => {
      try {
        const rows = await this.service!.boards()
        if (token !== this.overviewEpoch) return
        // 单项目失败时保留它上一次成功快照；整页首屏不会因一个项目嗝屁清空。
        const previous = new Map(this.snapshotValue.summaries.map(row => [row.project.id, row] as const))
        const summaries = rows.map((row): ProjectFleetSummary => {
          const wrongScope = row.board && (!matchesBoardProject(row.board, row.project.id) || row.board.project.projectRoot !== row.project.projectRoot)
          if (row.board && !wrongScope) return row
          const error = wrongScope ? '返回的项目看板与当前项目不一致' : row.error
          const prior = previous.get(row.project.id)
          return prior?.board && prior.board.project.projectRoot === row.project.projectRoot
            ? { project: row.project, board: prior.board, ...(error ? { error } : {}), stale: true }
            : { project: row.project, ...(error ? { error } : {}) }
        })
        const projects = summaries.map(row => row.project)
        const maxWorkers = Math.max(
          ...summaries.map(row => row.board?.health?.maxWorkers ?? 0),
          this.snapshotValue.workspace?.maxConcurrentWorkers ?? 0,
        )
        this.update({
          workspace: { projects, maxConcurrentWorkers: maxWorkers },
          summaries,
          overviewLoading: false,
          overviewError: undefined,
          overviewUpdatedAt: nowIso(),
          overviewStale: false,
        })
      } catch (error) {
        if (token !== this.overviewEpoch) return
        this.update({
          overviewLoading: false,
          overviewStale: this.snapshotValue.summaries.length > 0,
          overviewError: messageOf(error),
        })
      }
    })()
    this.overviewInFlight = inFlight
    try { await inFlight } finally { if (this.overviewInFlight === inFlight) this.overviewInFlight = undefined }
  }

  summariesView(): ProjectSummaryView[] {
    const rows = this.snapshotValue.summaries
    if (this.summariesMemo?.rows === rows) return this.summariesMemo.views
    const views = rows.map(row => summarizeProject(row))
    this.summariesMemo = { rows, views }
    return views
  }

  workspaceHealth(): WorkspaceHealthView {
    const views = this.summariesView()
    if (this.healthMemo?.views === views) return this.healthMemo.health
    const health = mergeWorkspaceHealth(views)
    this.healthMemo = { views, health }
    return health
  }

  projectTasks(): ReturnType<typeof tasksOf> {
    return tasksOf(this.snapshotValue.workflow, this.snapshotValue.board)
  }

  /** 打开/切换项目：清空上一个项目的详情与运行中心，避免残留。 */
  async openProject(projectId: string): Promise<void> {
    if (!this.service || !projectId) return
    if (
      this.snapshotValue.projectId === projectId
      && this.snapshotValue.board
      && !this.snapshotValue.projectError
    ) return
    await this.loadProject(projectId, true)
  }

  /** 定时重读当前项目；保留详情与选中上下文。 */
  async refreshProject(force = false): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!projectId) return
    await this.loadProject(projectId, false, force)
  }

  private async loadProject(projectId: string, clearDetail: boolean, force = false): Promise<void> {
    if (!this.service) return
    if (!force && this.projectInFlight?.projectId === projectId) return this.projectInFlight.promise
    const switching = this.snapshotValue.projectId !== projectId
    if (clearDetail || switching) this.detailEpoch += 1
    if (switching) {
      this.runEpoch += 1; this.actionEpoch += 1
      if (this.noticeTimer) clearTimeout(this.noticeTimer)
      this.noticeTimer = undefined
    }
    const token = ++this.projectEpoch
    this.update({
      projectId,
      projectLoading: true,
      projectError: undefined,
      ...(clearDetail || switching ? { detail: undefined, detailTicketId: undefined, detailError: undefined, detailLoading: false } : {}),
      ...(switching
        ? {
            board: undefined, workflow: undefined, projectStale: false, projectUpdatedAt: undefined,
            runCenter: undefined, runCenterProjectId: undefined, runCenterError: undefined, runCenterLoading: false,
            actionBusy: undefined, actionError: undefined, notice: undefined,
          }
        : {}),
    })
    const promise = (async (): Promise<void> => {
      // 项目画布只需要一次完整 board：它同时提供 tasks/stats/health/orchestratorSessionId。
      // 不再并行拉 workflow，避免同一批 Ticket 节点数据被传输两遍。
      const boardResult = await Promise.allSettled([this.service!.board(projectId)])
      if (token !== this.projectEpoch || this.snapshotValue.projectId !== projectId) return
      const previousBoard = switching ? undefined : this.snapshotValue.board
      const returned = boardResult[0].status === 'fulfilled' ? boardResult[0].value : undefined
      const wrongScope = returned && !matchesBoardProject(returned, projectId)
      const board = returned && !wrongScope ? returned : previousBoard
      const failed = boardResult[0].status === 'rejected' ? boardResult[0].reason : wrongScope ? new Error('返回的项目看板与当前项目不一致') : undefined
      this.update({
        ...(board ? { board } : {}),
        projectLoading: false,
        projectStale: Boolean(failed && previousBoard),
        ...(failed ? { projectError: `项目看板读取失败：${messageOf(failed)}` } : { projectError: undefined }),
        projectUpdatedAt: board?.updatedAt,
      })
    })()
    this.projectInFlight = { projectId, epoch: token, promise }
    try { await promise } finally {
      if (this.projectInFlight?.promise === promise) this.projectInFlight = undefined
    }
  }

  closeProject(): void {
    this.projectEpoch += 1
    this.detailEpoch += 1
    this.runEpoch += 1
    this.actionEpoch += 1
    this.update({
      projectId: undefined, board: undefined, workflow: undefined, projectLoading: false, projectError: undefined,
      projectStale: false, projectUpdatedAt: undefined, detail: undefined, detailTicketId: undefined, detailError: undefined,
      detailLoading: false, runCenter: undefined, runCenterProjectId: undefined, runCenterError: undefined, runCenterLoading: false,
      actionBusy: undefined, actionError: undefined, notice: undefined,
    })
  }

  async selectTicket(ticketId: string): Promise<void> {
    if (!this.service || !ticketId) return
    const projectId = this.snapshotValue.projectId
    const token = ++this.detailEpoch
    const previous = this.snapshotValue.detail
    const switching = previous?.ticket.ticketId !== ticketId || (projectId && previous?.ticket.projectId !== projectId)
    if (this.snapshotValue.detailTicketId !== ticketId) this.detailSelection++
    this.update({
      detailLoading: true,
      detailError: undefined,
      detailTicketId: ticketId,
      ...(switching ? { detail: undefined } : {}),
    })
    try {
      const detail = await deadlineRead(this.service.ticket(ticketId), '任务详情读取')
      if (token !== this.detailEpoch || this.snapshotValue.projectId !== projectId) return
      if (detail.ticket.ticketId !== ticketId || (projectId && detail.ticket.projectId !== projectId)) throw new Error('返回的任务详情与当前任务或项目不一致')
      this.update({ detail, detailLoading: false, detailError: undefined })
    } catch (error) {
      if (token !== this.detailEpoch || this.snapshotValue.projectId !== projectId) return
      const keep = !switching && previous ? { detail: previous } : { detail: undefined }
      this.update({ ...keep, detailLoading: false, detailError: messageOf(error) })
    }
  }

  closeDetail(): void {
    this.detailSelection++
    this.detailEpoch += 1
    this.update({ detail: undefined, detailTicketId: undefined, detailError: undefined, detailLoading: false })
  }

  async loadRunCenter(): Promise<void> {
    const projectId = this.snapshotValue.projectId
    if (!this.service || !projectId) return
    const token = ++this.runEpoch
    const switching = this.snapshotValue.runCenterProjectId !== projectId
    this.update({
      runCenterLoading: true,
      runCenterError: undefined,
      runCenterProjectId: projectId,
      ...(switching ? { runCenter: undefined } : {}),
    })
    try {
      const runCenter = await this.service.runCenter(projectId)
      if (token !== this.runEpoch || this.snapshotValue.projectId !== projectId) return
      if (runCenter.project.id !== projectId || runCenter.runs.some(run => run.projectId !== projectId)) {
        throw new Error('返回的运行中心与当前项目不一致')
      }
      this.update({ runCenter, runCenterLoading: false, runCenterError: undefined })
    } catch (error) {
      if (token !== this.runEpoch || this.snapshotValue.projectId !== projectId) return
      const keep = this.snapshotValue.runCenterProjectId === projectId && this.snapshotValue.runCenter
        ? { runCenter: this.snapshotValue.runCenter }
        : { runCenter: undefined }
      this.update({ ...keep, runCenterLoading: false, runCenterError: messageOf(error) })
    }
  }

  private async reloadAfterAction(ticketId: string | undefined, current: () => boolean): Promise<void> {
    await this.refreshProject(true).catch(() => undefined)
    if (current() && ticketId && this.snapshotValue.detailTicketId === ticketId) {
      await this.selectTicket(ticketId).catch(() => undefined)
    }
  }

  private async runAction(key: string, action: () => Promise<void>, success: string, ticketId?: string, refreshOnError = false): Promise<void> {
    const projectId = this.snapshotValue.projectId
    const token = ++this.actionEpoch
    const origin = this.detailSelection
    const stillOwner = () => token === this.actionEpoch && this.snapshotValue.projectId === projectId
    const current = () => stillOwner() && (!ticketId || origin === this.detailSelection)
    this.update({ actionBusy: key, actionError: undefined })
    try {
      await action()
      if (!current()) return
      this.notify(success)
      await this.reloadAfterAction(ticketId, current)
    } catch (error) {
      if (current() && refreshOnError) await this.reloadAfterAction(ticketId, current)
      if (current()) {
        if (error instanceof DecisionAccessDenied) this.closeDetail()
        this.update({ actionError: messageOf(error) })
      }
    } finally {
      if (stillOwner()) this.update({ actionBusy: undefined })
    }
  }

  async action(ticketId: string, action: 'start' | 'continue' | 'pause' | 'resume' | 'cancel'): Promise<void> {
    if (!this.service) return
    const label = { start: '已启动', continue: '已继续', pause: '已暂停', resume: '已恢复', cancel: '已取消' }[action]
    await this.runAction(`${ticketId}:${action}`, () => this.service!.action(ticketId, action), `${label} ${ticketId}`, ticketId)
  }

  supportsStopRetry(): boolean { return typeof this.service?.retryStop === 'function' }

  async retryStop(input: RetryStopInput): Promise<RetryStopResult> {
    if (!this.service?.retryStop) throw Error('宿主未提供停止核验入口')
    const result=await this.service.retryStop(input)
    await this.loadRunCenter()
    return result
  }

  async retry(ticketId: string, mode: 'new-session' | 'reassign' | 'resume' = 'new-session'): Promise<void> {
    if (!this.service) return
    await this.runAction(`${ticketId}:retry`, () => this.service!.retry(ticketId, mode), `已重试 ${ticketId}`, ticketId)
  }

  async confirmVersionHandoff(input: VersionHandoffInput): Promise<void> {
    const detail=this.snapshotValue.detail?.ticket
    if (!this.service?.confirmVersionHandoff || !detail || detail.ticketId!==input.ticketId ||
      detail.revision!==input.expectedRevision || detail.projectId!==this.snapshotValue.projectId ||
      this.snapshotValue.detailLoading || this.snapshotValue.detailError || this.snapshotValue.projectStale) {
      this.update({actionError:'交接目标已变化或读取不完整，请重新打开当前任务'})
      return
    }
    await this.runAction(input.ticketId+':handoff',()=>this.service!.confirmVersionHandoff!(input),'交接检查点已确认，等待手动启动',input.ticketId,true)
  }

  async startReview(ticketId: string, targetKind: 'requirement' | 'code' | 'integration'): Promise<void> {
    if (!this.service) return
    await this.runAction(`${ticketId}:review`, () => this.service!.startReview(ticketId, targetKind), `已启动审核 ${ticketId}`, ticketId)
  }

  async decide(detail: TicketDetailView, decision: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'INCOMPLETE', note: string, replay = false): Promise<void> {
    const { ticketId } = detail.ticket
    if (!this.service || this.snapshotValue.detail !== detail || this.snapshotValue.detailTicketId !== ticketId) return
    await this.runAction(`${ticketId}:decide`, () => this.service!.decide(detail, decision, note, replay), '验收决策已提交', ticketId)
  }

  async approve(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket'): Promise<void> {
    if (!this.service) return
    const detail = this.snapshotValue.detail
    const approval = detail?.approvals.find(row => row.approvalId === approvalId)
    if (!approval || detail?.ticket.ticketId !== ticketId) return
    await this.runAction(
      `${ticketId}:approval:${approvalId}`,
      () => this.service!.approve(ticketId, approvalId, approve, scope, approval.decisionRequestId),
      approve ? '审批已通过' : '审批已拒绝',
      ticketId,
    )
  }

  /** 打开项目主控会话；不改变 Agent Center 的当前项目、不伪造主控状态。 */
  async openOrchestrator(projectId: string, request?: string): Promise<void> {
    if (!this.service) return
    this.update({ actionError: undefined })
    try {
      await this.service.openOrchestrator(projectId, request)
    } catch (error) {
      this.update({ actionError: messageOf(error) })
    }
  }

  dispose(): void {
    this.overviewEpoch += 1
    this.projectEpoch += 1
    this.detailEpoch += 1
    this.runEpoch += 1
    this.actionEpoch += 1
    if (this.noticeTimer) clearTimeout(this.noticeTimer)
    this.noticeTimer = undefined
    this.listeners.clear()
  }
}

export function createAgentCenterStore(service?: AgentCenterService): AgentCenterStore {
  return new AgentCenterStore(service)
}
