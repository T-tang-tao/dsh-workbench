import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'

export interface SessionControllerPort {
  create(request: Record<string, unknown>): Promise<{ sessionId: string; agentPreset?: string }>
  resolveAgent(sessionId: string): Promise<{ agent?: AgentHandle; error?: { code: string } }>
  rename(request: Record<string, unknown>): Promise<unknown>
  cancel(request: Record<string, unknown>): Promise<unknown>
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
  ctx?: { systemPrompt?: PromptSectionPort }
}

export interface AgentsPort {
  get(sessionId: string): AgentHandle | undefined
}

export interface WorkspaceHandle {
  /** DSH `Workspace.id`; the registry does not expose a `workspaceId` field. */
  id: string
  attachSession(sessionId: string): Promise<void>
}

export interface WorkspaceRegistryPort {
  create(cwd: string): Promise<WorkspaceHandle>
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

export class Runtime {
  private readonly workspaces = new Map<string, WorkspaceHandle>()

  constructor(
    private readonly ctx: Context,
    private readonly services: RuntimeServices,
  ) {}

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

  async workspaceId(projectRoot: string): Promise<string> {
    return (await this.workspace(projectRoot)).id
  }

  /** Repair membership for a session that already exists (for example after a restart).
   *  失败原因交回调用方：是否记录、是否再试由启动修复统一决定，日志也不在这里重复刷。 */
  async attachExisting(projectRoot: string, sessionId: string): Promise<{ ok: boolean; reason: string }> {
    try {
      const workspace = await this.workspace(projectRoot)
      return { ok: await this.attach(workspace, sessionId), reason: '' }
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

  async resolve(sessionId: string): Promise<AgentHandle | undefined> {
    if (!this.services.sessionController) return undefined
    try {
      const result = await this.services.sessionController.resolveAgent(sessionId)
      return result.agent
    } catch {
      return undefined
    }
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
