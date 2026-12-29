import { checkDecisionAccess, decisionController, sendDecision, type PendingTicketDecision } from './human-decision.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BoardView, CapabilityView, CreateTicketInput, Decision, ScenarioTicketPreview, ProjectOption, ProjectPolicy, ProjectWorkflow, PromptStateView,
  RetryMode, ReviewTargetKind, RunCenterView, RetryStopInput, RetryStopResult, SavePromptsInput, SuperagentTeamView, TaskWorkflow, TicketDetailView, SessionToolAuditView, VersionHandoffInput,
} from '../shared/api.ts'
import type { SuperagentApi, SuperagentStore } from './store.ts'
import { enterProject, sendToOrchestrator, type SuperagentServices } from './session.ts'

/**
 * Agent 中心（工作台侧）读取与写入 SuperAgent 运行配置的唯一门面。
 *
 * 工作台只看到这个可选服务：插件未安装时两页降级为说明；服务存在时，能力目录、团队与规则、
 * 全局看板都通过这里拿数据，写操作（项目策略、团队提示词）也只走这一条路径——Host 对每个
 * Remote 做 `assertHumanRemote` 与 `expectedRevision`/`baseRevision` 校验，页面不复制 CAS 逻辑。
 *
 * REQ-029 起，本服务再承担 Agent Center 页面所需的只读快照与人工动作转发：
 * - 读：项目工作流、Ticket 详情、运行中心；
 * - 入口：打开项目真实 orchestratorSessionId（绝不打开 Worker 会话）；
 * - 写：启动/暂停/恢复/取消/重试/审核/验收/审批，全部包装既有 Remote，状态机仍由 Host 持有。
 */

export type AgentCenterTeam = SuperagentTeamView

/** 单个项目的看板投影；读取失败时只带原因，调用方显示「暂不可用」而不是 0。 */
export interface AgentCenterBoard {
  project: ProjectOption
  board?: BoardView
  tasks?: TaskWorkflow[]
  error?: string
}

export type AgentCenterTicketAction = 'start' | 'continue' | 'pause' | 'resume' | 'cancel'

export interface AgentCenterService {
  /** 工作区级能力目录（Agent + 工作台工具 + Python 测试引擎）。 */
  previewComposition?(input: CreateTicketInput): Promise<ScenarioTicketPreview | null>
  catalog(): Promise<CapabilityView[]>
  /** 团队运行摘要所需的一次性快照：agents / capabilities / maxConcurrentWorkers。 */
  team(): Promise<AgentCenterTeam>
  /** 全局看板：逐个项目读取看板，单项目失败不影响其它项目；并发受 BOARD_CONCURRENCY 限制。 */
  boards(): Promise<AgentCenterBoard[]>
  /** 当前项目看板；项目画布与总览共用同一份 BoardView 投影。summary 模式不返回 tasks。 */
  board(projectId: string, summary?: boolean): Promise<BoardView>
  /** 项目完整工作流；画布与详情共用同一份快照，不按 Ticket 重复请求。 */
  workflow(projectId: string): Promise<ProjectWorkflow>
  /** 单个 Ticket 的完整记录（Assignment/Session/审批/产物/事件）。 */
  ticket(ticketId: string): Promise<TicketDetailView>
  toolAudit?(ticketId: string, sessionId: string): Promise<SessionToolAuditView>
  /** 项目运行中心（诊断、资源、恢复动作）。 */
  runCenter(projectId: string): Promise<RunCenterView>
  retryStop?(input: RetryStopInput): Promise<RetryStopResult>
  /**
   * 打开项目主控入口。带 request 时把请求交给主控（用于「新建需求」），
   * 不带时只打开/恢复真实 orchestratorSessionId。两条路径都复用 enterProject。
   */
  openOrchestrator(projectId: string, request?: string): Promise<void>
  /** 执行 Ticket 状态动作；成功由调用方重读快照确认。 */
  action(ticketId: string, action: AgentCenterTicketAction): Promise<void>
  retry(ticketId: string, mode: RetryMode): Promise<void>
  confirmVersionHandoff?(input: VersionHandoffInput): Promise<void>
  startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<void>
  pendingDecision?(detail: TicketDetailView): PendingTicketDecision | undefined
  decide(detail: TicketDetailView, decision: Decision, note: string, replay?: boolean): Promise<void>
  /** 人工审批；decidedBy 固定 'ui'，与 SuperAgent 看板同一身份口径。 */
  approve(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', requestId?: string): Promise<void>
  policy(projectId: string): Promise<ProjectPolicy>
  /** 保存后重读策略，返回 Host 递增后的 revision；看板 store 停在同项目时同步它的快照。 */
  savePolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision: number): Promise<ProjectPolicy>
  prompts(): Promise<PromptStateView>
  savePrompts(input: SavePromptsInput): Promise<PromptStateView>
}

const BOARD_TIMEOUT_MS = 10_000
/** 总览首屏最多同时读取 3 个项目，避免项目数一多就打满 Host。 */
const BOARD_CONCURRENCY = 3

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function unwrap<T>(call: Promise<RemoteResult<T>>): Promise<T> {
  const result = await call
  if (!result.ok) {
    checkDecisionAccess(result.error)
    throw new Error(result.error.message)
  }
  return result.value
}

function withTimeout<T>(call: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`读取超时（${Math.round(ms / 1000)} 秒）`)), ms)
    call.then(
      value => { clearTimeout(timer); resolve(value) },
      error => { clearTimeout(timer); reject(error) },
    )
  })
}

/** 有界并发映射；返回顺序与输入一致。空数组不启动任何 worker。 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  if (items.length === 0) return results
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await task(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

export function createAgentCenterService(
  api: SuperagentApi,
  store: SuperagentStore,
  services: SuperagentServices,
): AgentCenterService {
  return {
    previewComposition: api.previewTicketComposition
      ? input => withTimeout(unwrap(api.previewTicketComposition!(input)), BOARD_TIMEOUT_MS)
      : undefined,
    async catalog(): Promise<CapabilityView[]> {
      return unwrap(api.getCapabilityCatalog())
    },
    async team(): Promise<AgentCenterTeam> {
      return unwrap(api.team())
    },
    async boards(): Promise<AgentCenterBoard[]> {
      const workspace = await unwrap(api.workspace())
      // 逐个项目独立读取：单个项目目录丢失只让该区块「暂不可用」，整页其余照常。
      return mapLimit(workspace.projects, BOARD_CONCURRENCY, async project => {
        try {
          const board = await withTimeout(unwrap(api.board(project.id, true)), BOARD_TIMEOUT_MS)
          return { project, board, tasks: board.tasks ?? [] }
        } catch (error) {
          return { project, error: messageOf(error) }
        }
      })
    },
    async board(projectId: string, summary?: boolean): Promise<BoardView> {
      return unwrap(api.board(projectId, summary))
    },
    async workflow(projectId: string): Promise<ProjectWorkflow> {
      return unwrap(api.workflow(projectId, undefined))
    },
    async ticket(ticketId: string): Promise<TicketDetailView> {
      return unwrap(api.ticket(ticketId))
    },
    toolAudit: api.ticketToolAudit ? (ticketId, sessionId) => unwrap(api.ticketToolAudit!(ticketId, sessionId)) : undefined,
    async runCenter(projectId: string): Promise<RunCenterView> {
      return unwrap(api.runCenter(projectId))
    },
    retryStop: api.retryStop ? input=>unwrap(api.retryStop!(input)) : undefined,
    async openOrchestrator(projectId: string, request?: string): Promise<void> {
      const text = (request ?? '').trim()
      if (text) {
        await sendToOrchestrator(store, services, projectId, text, { openBoard: true })
        return
      }
      await enterProject(store, services, projectId, { openBoard: true })
    },
    async action(ticketId: string, action: AgentCenterTicketAction): Promise<void> {
      if (action === 'start') await unwrap(api.startTicket(ticketId))
      else if (action === 'continue') await unwrap(api.continueTicket(ticketId))
      else if (action === 'pause') await unwrap(api.pauseTicket(ticketId))
      else if (action === 'resume') await unwrap(api.resumeTicket(ticketId))
      else await unwrap(api.cancelTicket(ticketId))
    },
    async retry(ticketId: string, mode: RetryMode): Promise<void> {
      await unwrap(api.retryTicket(ticketId, mode))
    },
    ...(api.confirmVersionHandoff ? { async confirmVersionHandoff(input: VersionHandoffInput): Promise<void> {
      await unwrap(api.confirmVersionHandoff!(input))
    } } : {}),
    async startReview(ticketId: string, targetKind: ReviewTargetKind): Promise<void> {
      await unwrap(api.startReview(ticketId, targetKind))
    },
    pendingDecision: detail => decisionController(api).getPending(detail.ticket),
    async decide(detail: TicketDetailView, decision: Decision, note: string, replay = false): Promise<void> {
      await sendDecision(api, detail, decision, note, replay)
    },
    async approve(ticketId: string, approvalId: string, approve: boolean, scope: 'once' | 'session' | 'ticket', requestId?: string): Promise<void> {
      if (!api.decideApprovalV2) throw new Error('请升级工作台后重新审批。')
      await unwrap(api.decideApprovalV2(ticketId, approvalId, approve, scope, requestId ?? crypto.randomUUID()))
    },
    async policy(projectId: string): Promise<ProjectPolicy> {
      return unwrap(api.projectPolicy(projectId))
    },
    async savePolicy(projectId: string, patch: Partial<ProjectPolicy>, expectedRevision: number): Promise<ProjectPolicy> {
      // revision 只由 Host 递增，不能出现在保存载荷里。
      const { revision: _readOnly, ...editable } = patch
      if (Object.keys(editable).length === 0) throw new Error('没有需要保存的策略修改')
      await unwrap(api.setProjectPolicy(projectId, editable, expectedRevision))
      const policy = await unwrap(api.projectPolicy(projectId))
      // 看板可能开着同一项目：同步它的策略快照，避免快捷开关拿旧 revision 触发假冲突。
      if (store.snapshot().projectId === projectId) {
        await store.loadPolicy().catch(() => undefined)
      }
      return policy
    },
    async prompts(): Promise<PromptStateView> {
      return unwrap(api.promptVersions())
    },
    async savePrompts(input: SavePromptsInput): Promise<PromptStateView> {
      return unwrap(api.savePrompts(input))
    },
  }
}
