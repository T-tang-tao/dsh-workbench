import type { SuperagentStore } from './store.ts'

export interface SuperagentServices {
  uiWorkspace: {
    openSession(sessionId: string): void
    openWorkspace(workspaceId: string, options?: { agentPreset?: string }): Promise<void>
  }
  workspaces: { create(input: { path: string }): Promise<{ workspaceId: string }> }
  sessions: {
    create(input: { workspaceId: string; agentPreset: string; sessionId?: string }): Promise<string>
    refresh(): Promise<void>
    rename(sessionId: string, title: string): Promise<void>
    /** Sends a user message into an existing conversation, same path the composer uses. */
    prompt(sessionId: string, text: string): Promise<void>
  }
  openBoardTab(sessionId: string): void
  /** Opens a conversation and releases the right column for it. */
  openConversation(sessionId: string): void
}

/**
 * Opens the project's orchestrator conversation and attaches the board tab.
 * The client creates the session so the workspace catalogue lists it before the
 * host binds permissions and the system prompt.
 */
export interface EnterProjectOptions {
  /** Page handoffs open the conversation without stealing space for the board. */
  openBoard?: boolean
}

export interface SendToOrchestratorOptions extends EnterProjectOptions {
  /** Bring the orchestrator conversation to the front after the message is queued. */
  openConversation?: boolean
}

export async function enterProject(
  store: SuperagentStore,
  services: SuperagentServices,
  projectId: string,
  options: EnterProjectOptions = {},
): Promise<void> {
  await store.selectProject(projectId)
  const project = store.snapshot().workspace?.projects.find(item => item.id === projectId)
  if (!project) throw new Error('项目不存在或未登记')
  const expected = await store.orchestratorId()
  if (!expected) throw new Error('无法确定主控会话')
  const workspace = await services.workspaces.create({ path: project.projectRoot })
  await services.sessions.create({
    workspaceId: workspace.workspaceId,
    agentPreset: 'workbench-orchestrator',
    sessionId: expected,
  }).catch(() => undefined)
  const sessionId = await store.ensureOrchestrator(expected)
  if (!sessionId) throw new Error('主控会话创建失败')
  // The host-side rename does not reach the client catalogue; rename through the
  // retained binding so the workspace row shows a recognizable title.
  await services.sessions.rename(sessionId, '开发工作台主控 Agent').catch(() => undefined)
  await services.sessions.refresh().catch(() => undefined)
  // Select the project workspace first so the conversation appears inside its
  // workspace group, then open the bound session.
  await services.uiWorkspace.openWorkspace(workspace.workspaceId, { agentPreset: 'workbench-orchestrator' }).catch(() => undefined)
  services.uiWorkspace.openSession(sessionId)
  if (options.openBoard !== false) services.openBoardTab(sessionId)
}

/**
 * Opens the project's orchestrator and sends one user message through the same
 * session binding the composer uses. The host keeps ownership of the agent
 * loop; the board only supplies the structured request.
 */
export async function sendToOrchestrator(
  store: SuperagentStore,
  services: SuperagentServices,
  projectId: string,
  message: string,
  options: SendToOrchestratorOptions = {},
): Promise<string> {
  await enterProject(store, services, projectId, options)
  const target = store.snapshot().workflow?.orchestratorSessionId ?? await store.orchestratorId()
  if (!target) throw new Error('主控会话尚未就绪')
  await services.sessions.prompt(target, message)
  if (options.openConversation) services.openConversation(target)
  return target
}
