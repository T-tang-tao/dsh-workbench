import { readNativeToolAudit, type NativeAuditReader } from './tool-audit.ts'
import { createHash, randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { releasedExecutionCheckout } from './isolation.ts'
import { normalizeModelId, type RawModelSelection } from './model-distinct.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { IsolationRecord, StopObservation, StopObservationState } from './schema.ts'

export interface SessionControllerPort {
  create(request: Record<string, unknown>): Promise<{ sessionId: string; agentPreset?: string }>
  resolveAgent(sessionId: string): Promise<{ agent?: AgentHandle; error?: { code: string } }>
  rename(request: Record<string, unknown>): Promise<unknown>
  cancel(request: Record<string, unknown>): Promise<unknown>
  /** 可选的停止状态查询；缺失时退回 Agent 注册表观察。 */
  events?: NativeAuditReader
  inspect?(sessionId: string): Promise<{ state: StopObservationState; status?: string; epoch?: string }>
  projections?(request: { sessionId: string }): Promise<{
    values?: {
      modelSelection?: {
        lastUsed?: RawModelSelection | null
        pending?: RawModelSelection | null
      }
    }
  } | null>
}

export interface AgentInboxPort {
  followup(input: unknown): unknown
  steer(input: unknown): unknown
}

export interface PromptSectionPort {
  section(spec: Record<string, unknown>): unknown
}

export interface AgentHandle {
  id: string
  status?: string
  session?: unknown
  inbox?: AgentInboxPort
  model?: { current(): RawModelSelection | undefined }
  options?: RawModelSelection
  ctx?: { systemPrompt?: PromptSectionPort }
}

export interface AgentsPort {
  get(sessionId: string): AgentHandle | undefined
}

export interface WorkspaceHandle {
  /** DSH `Workspace.id`; the registry does not expose a `workspaceId` field. */
  id: string
  path?: string
  sessionIds?: readonly string[]
  attachSession(sessionId: string): Promise<void>
}

export interface WorkspaceRegistryPort {
  create(cwd: string): Promise<WorkspaceHandle>
  list?(): readonly WorkspaceHandle[]
  /** Registry membership only. This does not delete Session persistence or project files. */
  delete?(id: string): Promise<boolean>
}

export interface PermissionPresetsPort {
  set(session: unknown, name: string): void
}

/** 可读的失败原因：只留一行消息，不带堆栈，界面与事件都能直接展示。 */
function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.split('\n')[0]?.trim() || '未知原因'
}

export interface RuntimeServices {
  sessionController?: SessionControllerPort
  agents?: AgentsPort
  workspaceRegistry?: WorkspaceRegistryPort
  permissionPresets?: PermissionPresetsPort
}

export interface EnsureSessionOptions {
  sessionId: string
  projectRoot: string
  preset: string
  permission: string
  title: string
  roleText?: string
}

export interface WorkspaceCleanupResult { state: 'removed' | 'absent' | 'skipped' | 'pending' | 'unsupported'; reason?: string }

export interface RuntimeOptions {
  hostEpoch?: string
  stopTimeoutMs?: number
  stopPollMs?: number
  sessionsProcessScoped?: boolean
}

export interface StopOptions {
  timeoutMs?: number
  pollMs?: number
  reason?: string
  /** 派发时记录的 Host epoch。 */
  sessionEpoch?: string
  /** 台账恢复不得把没有派发 epoch 的历史执行当作当前宿主。 */
  requireKnownEpoch?: boolean
}

export type StopOutcome =
  | { kind: 'confirmed'; observation: StopObservation }
  | { kind: 'timeout'; observation?: StopObservation }
  | { kind: 'failed'; error: string; observation?: StopObservation }
  | { kind: 'unsupported'; reason: string }

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

export class Runtime {
  private readonly workspaces = new Map<string, WorkspaceHandle>()
  /** 每次 Host 启动一个新 epoch，用于判断 absent 是否能证明旧 Agent 已停止。 */
  readonly hostEpoch: string
  private readonly stopTimeoutMs: number
  private readonly stopPollMs: number
  private readonly sessionsProcessScoped: boolean

  constructor(
    private readonly ctx: Context,
    private readonly services: RuntimeServices,
    options: RuntimeOptions = {},
  ) {
    this.hostEpoch = options.hostEpoch ?? randomUUID()
    this.stopTimeoutMs = typeof options.stopTimeoutMs === 'number' && Number.isFinite(options.stopTimeoutMs)
      ? Math.max(0, options.stopTimeoutMs)
      : 15_000
    this.stopPollMs = typeof options.stopPollMs === 'number' && Number.isFinite(options.stopPollMs)
      ? Math.max(1, options.stopPollMs)
      : 250
    this.sessionsProcessScoped = options.sessionsProcessScoped ?? false
  }

  get available(): boolean {
    return Boolean(this.services.sessionController && this.services.agents && this.services.workspaceRegistry)
  }

  async workspace(projectRoot: string): Promise<WorkspaceHandle> {
    const cached = this.workspaces.get(projectRoot)
    if (cached) return cached
    if (!this.services.workspaceRegistry) throw new Error('宿主缺少 workspaceRegistry，无法创建执行工作区')
    const workspace = await this.services.workspaceRegistry.create(projectRoot)
    this.workspaces.set(projectRoot, workspace)
    return workspace
  }

  /** Remove only the native registry row of a proven released execution checkout. */
  async releaseExecutionWorkspace(record: IsolationRecord): Promise<WorkspaceCleanupResult> {
    let checkout: string | undefined
    try { checkout = releasedExecutionCheckout(record) } catch (error) { return { state: 'pending', reason: reasonOf(error) } }
    if (!checkout) return { state: 'skipped' }
    const registry = this.services.workspaceRegistry
    if (!registry?.list || !registry.delete) return { state: 'unsupported' }
    try {
      try { await lstat(checkout); return { state: 'pending', reason: 'Execution directory still exists' } }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      const workspaces = registry.list()
      if (workspaces.some(row => typeof row.path !== 'string')) return { state: 'pending', reason: 'Workspace registry path unavailable' }
      const matches = workspaces.filter(row => relative(checkout!,resolve(row.path!)) === '')
      if (!matches.length) return { state: 'absent' }
      if (matches.length !== 1) return { state: 'pending', reason: 'Ambiguous execution workspace path' }
      const workspace = matches[0]
      // A missing-directory candidate still exposes the stored Session membership on supported Hosts.
      // Never remove foreign or unowned membership, even when its path looks like a lease.
      if (!workspace.sessionIds || workspace.sessionIds.length !== 1 || workspace.sessionIds[0] !== record.sessionId) return { state: 'pending', reason: 'Workspace membership is not exactly the released Worker' }
      if (!await registry.delete(workspace.id)) return { state: 'pending', reason: 'Workspace registry deletion not confirmed' }
      for (const [path, cached] of this.workspaces) if (cached.id === workspace.id) this.workspaces.delete(path)
      return { state: 'removed' }
    } catch (error) { return { state: 'pending', reason: reasonOf(error) } }
  }

  async workspaceId(projectRoot: string): Promise<string> {
    return (await this.workspace(projectRoot)).id
  }

  /** Repair membership for a session that already exists (for example after a restart).
   *  失败原因交回调用方：是否记录、是否再试由启动修复统一决定，日志也不在这里重复刷。 */
  async attachExisting(projectRoot: string, sessionId: string): Promise<{ ok: boolean; reason: string }> {
    try {
      const workspace = await this.workspace(projectRoot)
      await workspace.attachSession(sessionId)
      return { ok: true, reason: '' }
    } catch (error) {
      return { ok: false, reason: reasonOf(error) }
    }
  }

  /** Membership is decided by the workspace's own header check; failing it must not abort dispatch. */
  private async attach(workspace: WorkspaceHandle, sessionId: string): Promise<boolean> {
    try {
      await workspace.attachSession(sessionId)
      return true
    } catch (error) {
      console.warn('superagent: session workspace attach failed', { sessionId, error: String(error) })
      return false
    }
  }

  toolAudit(sessionId: string, metricsCalls?: number) {
    const controller = this.services.sessionController
    return readNativeToolAudit(sessionId, metricsCalls, controller?.events?.bind(controller))
  }

  async resolve(sessionId: string): Promise<AgentHandle | undefined> {
    if (!this.services.sessionController) return undefined
    try {
      const result = await this.services.sessionController.resolveAgent(sessionId)
      return result.agent
    } catch {
      return undefined
    }
  }

  /**
   * Host-trusted model observation for a Session. Prefers the durable
   * `modelSelection.lastUsed` projection (recorded from the actual LLM request
   * header), then falls back to the live Agent handle's `model.current()` and
   * `options`. Never reads model claims from Agent tool arguments.
   */
  async resolveSessionModelId(sessionId: string): Promise<string | undefined> {
    const controller = this.services.sessionController
    if (controller?.projections) {
      try {
        const projection = await controller.projections({ sessionId })
        const lastUsed = normalizeModelId(projection?.values?.modelSelection?.lastUsed)
        if (lastUsed) return lastUsed
      } catch {
        // Older or mocked hosts may not expose projections; fall through safely.
      }
    }
    try {
      const agent = this.services.agents?.get(sessionId) ?? (await this.resolve(sessionId))
      const fromModel = normalizeModelId(agent?.model?.current?.())
      if (fromModel) return fromModel
      const fromOptions = normalizeModelId(agent?.options)
      if (fromOptions) return fromOptions
    } catch {
      // Unreachable live agent must never abort reporting or review.
    }
    return undefined
  }

  async ensureSession(options: EnsureSessionOptions): Promise<AgentHandle> {
    const controller = this.services.sessionController
    if (!controller) throw new Error('宿主缺少 sessionController，无法启动 Agent Session')
    const existing = await this.resolve(options.sessionId)
    const workspace = await this.workspace(options.projectRoot)
    if (existing) {
      // Client-created sessions are already listed in the workspace sidebar;
      // the host still owns their permission ceiling, title, and role prompt.
      this.services.permissionPresets?.set(existing.session, options.permission)
      await controller.rename({ sessionId: options.sessionId, title: options.title }).catch(() => undefined)
      if (options.roleText) this.section(existing, options.roleText)
      // Re-attach is idempotent and repairs sessions created before the host
      // passed a workspace id to `sessionController.create`.
      await this.attach(workspace, options.sessionId)
      return existing
    }

    const created = await controller.create({
      sessionId: options.sessionId,
      workspaceId: workspace.id,
      agentPreset: options.preset,
    })
    const agent = await this.resolve(created.sessionId)
    if (!agent) throw new Error(`Agent Session ${created.sessionId} 创建后无法解析`)
    this.services.permissionPresets?.set(agent.session, options.permission)
    await controller.rename({ sessionId: created.sessionId, title: options.title }).catch(() => undefined)
    if (options.roleText) this.section(agent, options.roleText)
    await this.attach(workspace, created.sessionId)
    return agent
  }

  section(agent: AgentHandle, text: string, name = 'dsh-workbench-superagent'): void {
    try {
      agent.ctx?.systemPrompt?.section({ name, order: 92, interpolate: false, text })
    } catch {
      // A missing prompt section must not abort dispatch: the assignment message carries the same contract.
    }
  }

  async send(agent: AgentHandle, text: string, meta: { ticketId: string; assignmentId?: string; form: 'assignment' | 'relay' | 'notice'; id: string }): Promise<void> {
    const followup = (agent as unknown as { followup?: (message: unknown) => void }).followup
    if (typeof followup !== 'function') throw new Error('Agent 不支持消息投递')
    followup.call(agent, {
      id: meta.id,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'plugin:dsh-workbench-superagent', form: 'relay' },
    })
  }

  async prompt(sessionId: string, text: string, meta: { ticketId: string; assignmentId?: string; form: 'assignment' | 'relay' | 'notice'; id: string }): Promise<void> {
    const agent = await this.resolve(sessionId)
    if (!agent) throw new Error(`Agent Session ${sessionId} 不存在`)
    await this.send(agent, text, meta)
  }

  agent(sessionId: string): AgentHandle | undefined {
    const agents = this.ctx.get('agents') as AgentsPort | undefined
    const found = this.services.agents?.get(sessionId) ?? agents?.get(sessionId)
    return found as AgentHandle | undefined
  }

  async cancel(sessionId: string, keepInbox = false): Promise<void> {
    try {
      await this.services.sessionController?.cancel({ sessionId, keepInbox })
    } catch {
      // Cancellation is best-effort; the ledger is marked interrupted regardless.
    }
  }

  /**
   * 请求停止并给出可判定的结果。
   *
   * `cancel()` 在方法体首个 await 之前同步发出，避免取消接口被后续轮询拖住；
   * 是否停止只认 inspect / Agent 状态白名单 / cancel 的显式 `{ stopped: true }`，
   * cancel 只是 resolve 不作为确认。
   */
  async stop(sessionId: string, options: StopOptions = {}): Promise<StopOutcome> {
    const controller = this.services.sessionController
    if (!controller) return { kind: 'unsupported', reason: '宿主缺少 sessionController，无法请求停止' }
    const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs)
      ? Math.max(0, options.timeoutMs)
      : this.stopTimeoutMs
    const pollMs = typeof options.pollMs === 'number' && Number.isFinite(options.pollMs)
      ? Math.max(1, options.pollMs)
      : this.stopPollMs
    let explicit: StopObservation | undefined
    let cancelSettled = false

    try {
      const cancelPromise = Promise.resolve(controller.cancel({ sessionId })).then(value => {
        cancelSettled = true
        if (value && typeof value === 'object' && (value as { stopped?: unknown }).stopped === true) {
          explicit = this.observeStop('stopped', 'cancel-ack')
        }
        return value
      }).catch(() => { cancelSettled = true })
      // 不等待 cancel：它可能挂在一个正在运行的回合上。
      void cancelPromise
    } catch {
      // cancel 同步抛错只是失败证据；后续观察仍可能给出确定结论。
      cancelSettled = true
    }

    const canInspect = typeof controller.inspect === 'function'
    const canObserveAgents = Boolean(this.services.agents && typeof this.services.agents.get === 'function')
    if (!canInspect && !canObserveAgents) {
      return { kind: 'unsupported', reason: 'Runtime 没有提供停止观察能力' }
    }

    const deadline = Date.now() + timeoutMs
    let last: StopObservation | undefined
    for (;;) {
      if (explicit) return { kind: 'confirmed', observation: explicit }

      let observed: StopObservation | undefined
      let agent: AgentHandle | undefined
      if (canInspect) {
        try {
          const info = await controller.inspect!(sessionId)
          observed = this.mapInspect(info, options.sessionEpoch, options.requireKnownEpoch)
        } catch (error) {
          return { kind: 'failed', error: reasonOf(error), ...(last ? { observation: last } : {}) }
        }
      }
      if (!observed || observed.state === 'unknown') {
        agent = this.services.agents?.get(sessionId)
        const byAgent = this.inspectAgent(agent, options.sessionEpoch, options.requireKnownEpoch)
        if (byAgent.state !== 'unknown' || !observed) observed = byAgent
      }
      if (observed) {
        last = observed
        if (observed.state === 'stopped') {
          return { kind: 'confirmed', observation: observed }
        }
      }
      // 无跨 epoch 观测器，cancel 已结束且当前进程没有该 Agent：
      // 继续轮询本地注册表无法证明旧执行停止。保持 unknown 和槽位隔离。
      if (!canInspect && cancelSettled && !agent && !this.sameEpoch(options.sessionEpoch, undefined, options.requireKnownEpoch)) {
        return { kind: 'timeout', ...(last ? { observation: last } : {}) }
      }
      if (Date.now() >= deadline) {
        return { kind: 'timeout', ...(last ? { observation: last } : {}) }
      }
      await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())))
    }
  }

  private mapInspect(
    info: { state: StopObservationState; status?: string; epoch?: string },
    sessionEpoch?: string,
    requireKnownEpoch = false,
  ): StopObservation {
    if (info.state === 'stopped') return this.observeStop('stopped', 'session-controller', info.status)
    if (info.state === 'absent') {
      return this.observeStop(this.sameEpoch(sessionEpoch, info.epoch, requireKnownEpoch) ? 'stopped' : 'unknown', 'session-controller', info.status)
    }
    if (info.state === 'running' || info.state === 'stopping') {
      return this.observeStop(info.state, 'session-controller', info.status)
    }
    return this.observeStop('unknown', 'session-controller', info.status)
  }

  private inspectAgent(agent: AgentHandle | undefined, sessionEpoch?: string, requireKnownEpoch = false): StopObservation {
    if (!agent) {
      return this.observeStop(this.sameEpoch(sessionEpoch, undefined, requireKnownEpoch) ? 'stopped' : 'unknown', 'agents')
    }
    const status = typeof agent.status === 'string' ? agent.status : undefined
    if (status && ['running', 'waiting', 'starting'].includes(status)) {
      return this.observeStop('running', 'agents', status)
    }
    if (status && ['idle', 'ended', 'stopped', 'failed', 'cancelled'].includes(status)) {
      // idle 被接受的前提是授权已经撤销：Agent 即使还在，也无法再产生写入。
      return this.observeStop(this.sameEpoch(sessionEpoch, undefined, requireKnownEpoch) ? 'stopped' : 'unknown', 'agents', status)
    }
    return this.observeStop('unknown', 'agents', status)
  }

  private sameEpoch(sessionEpoch?: string, observedEpoch?: string, requireKnownEpoch = false): boolean {
    if (this.sessionsProcessScoped) return true
    if (observedEpoch && observedEpoch !== this.hostEpoch) return false
    // 观测发生在新宿主不等于旧派发也属于新宿主。
    return sessionEpoch ? sessionEpoch === this.hostEpoch : !requireKnownEpoch
  }

  private observeStop(
    state: StopObservation['state'],
    source: StopObservation['source'],
    status?: string,
  ): StopObservation {
    return {
      state,
      source,
      ...(status ? { status } : {}),
      epoch: this.hostEpoch,
      at: new Date().toISOString(),
    }
  }

  static orchestratorSessionId(projectId: string, projectRoot: string): string {
    const hash = createHash('sha1').update(`${projectId}\n${projectRoot}`).digest('hex').slice(0, 10)
    return `sa-orchestrator-${hash}`
  }

  /** A Work-scoped main-control session is keyed only by Work ID, not by a Project. */
  static workSessionId(workId: string): string {
    return `sa-work-${workId.trim()}`
  }

  /** Extract the Work ID from a Work-scoped main-control session; invalid IDs are ignored. */
  static workIdFromSession(sessionId: string | undefined): string | undefined {
    const value = (sessionId ?? '').trim()
    const prefix = 'sa-work-'
    if (!value.startsWith(prefix)) return undefined
    const workId = value.slice(prefix.length)
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workId) ? workId : undefined
  }
}
