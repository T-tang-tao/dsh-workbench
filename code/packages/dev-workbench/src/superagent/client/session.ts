import type { SuperagentStore } from './store.ts'

export interface SessionPromptHooks {
  /** Called with the minted submission requestId right before invoking session.prompt. */
  beforeSend?: (requestId: string) => void | Promise<void>
  /** Called once when the Host accepts the prompt (via receipt or inbox echo). */
  onAccept?: () => void
}

export interface SuperagentServices {
  uiWorkspace: {
    openSession(sessionId: string): void
    openWorkspace(workspaceId: string, options?: { agentPreset?: string }): Promise<void>
  }
  workspaces: {
    create(input: { path: string }): Promise<{ workspaceId: string }>
    /** Host registry-global archive and pin sets, read from the live Workspace snapshot. */
    sessionState(): { archived: ReadonlySet<string>; pinned: ReadonlySet<string> }
    /** Restores an archived Session to the Workspace grouping surfaces. */
    unarchiveSession(sessionId: string): Promise<void>
    /** Surfaces one unarchived Session ahead of the unpinned ones. */
    pinSession(sessionId: string): Promise<void>
  }
  sessions: {
    create(input: { workspaceId: string; agentPreset: string; sessionId?: string }): Promise<string>
    refresh(): Promise<void>
    rename(sessionId: string, title: string): Promise<void>
    /** Sends a user message into an existing conversation, same path the composer uses. */
    prompt(sessionId: string, text: string, hooks?: SessionPromptHooks): Promise<void>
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
/** Restore the host policy registration before reopening the existing project session. */
export async function reopenOrchestrator(store: SuperagentStore, services: SuperagentServices, projectId: string, sessionId: string): Promise<void> {
  const sameSelection = store.projectGuard()
  const current = () => sameSelection() && store.snapshot().projectId === projectId
  if (current() && await store.orchestratorId() === sessionId && current() && await store.ensureOrchestrator(sessionId) === sessionId && current()) services.openConversation(sessionId)
}

export interface EnterProjectOptions {
  /** 页面交接是否同时打开主栏看板与右栏对话；默认 true。 */
  openBoard?: boolean
}

export async function enterProject(
  store: SuperagentStore,
  services: SuperagentServices,
  projectId: string,
  options: EnterProjectOptions = {},
): Promise<string> {
  return (await enterProjectBinding(store, services, projectId, options)).sessionId
}

async function enterProjectBinding(
  store: SuperagentStore,
  services: SuperagentServices,
  projectId: string,
  options: EnterProjectOptions,
): Promise<{ sessionId: string; current: () => boolean }> {
  // 项目列表是应用生命周期内缓存的快照：工作台新登记或改名的项目可能还不在里面。
  // 找不到时先强制重读一次工作区，仍然找不到才按未登记处理，不能把过期快照当成项目不存在。
  const initialSelection = store.selectionGuard()
  const checkInitialSelection = () => {
    if (!initialSelection()) throw new Error('项目已切换，本次主控操作已停止')
  }
  if (!store.snapshot().workspace) {
    await store.connect()
    checkInitialSelection()
  }
  let project = store.snapshot().workspace?.projects.find(item => item.id === projectId)
  if (!project) {
    await store.connect(true)
    checkInitialSelection()
    project = store.snapshot().workspace?.projects.find(item => item.id === projectId)
  }
  if (!project) {
    // connect 会先清空旧错误：此时仍有 error 说明这次重读失败，报真实原因而不是「未登记」。
    const snapshot = store.snapshot()
    if (!snapshot.workspace) throw new Error(snapshot.error ?? '无法读取工作区项目列表')
    throw new Error(snapshot.error ?? '项目不存在或未登记')
  }
  // 只有真实切换才更新代次；同项目刷新不破坏需求弹窗或当前提交。
  checkInitialSelection()
  const selecting = store.selectProject(projectId)
  const sameSelection = store.projectGuard()
  const current = () => sameSelection() && store.snapshot().projectId === projectId
  const checkProject = () => {
    if (!current()) throw new Error('项目已切换，本次主控操作已停止')
  }
  await selecting
  checkProject()
  const expected = await store.orchestratorId()
  checkProject()
  if (!expected) throw new Error('无法确定主控会话')
  const workspace = await services.workspaces.create({ path: project.projectRoot })
  checkProject()
  // 归档只影响宿主的会话目录，不动会话本身。主控会话是项目的固定入口：被归档后
  // 目录里过滤掉它，openSession 就落到一个看不见的会话上。进入项目时先把它从归档
  // 集合里摘出来，再走建会话与绑定，保证入口始终可见。
  if (services.workspaces.sessionState().archived.has(expected)) {
    await services.workspaces.unarchiveSession(expected).catch(() => undefined)
    await services.sessions.refresh().catch(() => undefined)
  }
  checkProject()
  await services.sessions.create({
    workspaceId: workspace.workspaceId,
    agentPreset: 'workbench-orchestrator',
    sessionId: expected,
  }).catch(() => undefined)
  checkProject()
  const sessionId = await store.ensureOrchestrator(expected)
  checkProject()
  if (!sessionId) throw new Error('主控会话创建失败')
  if (sessionId !== expected) throw new Error('项目主控会话不匹配，已停止打开')
  // The host-side rename does not reach the client catalogue; rename through the
  // retained binding so the workspace row shows a recognizable title.
  await services.sessions.rename(sessionId, '开发工作台主控 Agent').catch(() => undefined)
  checkProject()
  // 主控会话是项目的长期入口，置顶后不会随新会话沉到项目分组底部；已置顶时跳过，
  // 避免每次进入项目都把「最近置顶」顺序刷成同一条。
  if (!services.workspaces.sessionState().pinned.has(sessionId)) {
    await services.workspaces.pinSession(sessionId).catch(() => undefined)
  }
  await services.sessions.refresh().catch(() => undefined)
  // The bound session already belongs to the selected workspace. DSH 0.3 openWorkspace
  // creates or reuses a blank conversation: opening it first races the actual orchestrator.
  // Reveal the known session directly, without allocating a second conversation.
  checkProject()
  services.uiWorkspace.openSession(sessionId)
  if (options.openBoard !== false) services.openBoardTab(sessionId)
  return { sessionId, current }
}

/**
 * 看板头部切换项目：换项目等于换主控会话，必须走「进入项目」整条路径，
 * 只改 store 里的 projectId 会让面板停在没有主控会话的半截状态。
 * 切到当前项目或空 id 视为无操作。
 */
export async function switchProject(
  store: SuperagentStore,
  services: SuperagentServices,
  projectId: string,
): Promise<boolean> {
  if (!projectId || projectId === store.snapshot().projectId) return false
  await enterProject(store, services, projectId)
  return true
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
  options: EnterProjectOptions = {},
): Promise<string> {
  const { sessionId: target, current } = await enterProjectBinding(store, services, projectId, options)
  if (!current()) throw new Error('项目已切换，消息未发送')
  await services.sessions.prompt(target, message)
  // 宿主刚切换工作区时客户端会话目录还没就绪，进项目那一次 openSession 可能落空，
  // 主栏会停在新对话空页。消息入队后再打开一次会话并选中看板；
  // 这里只重复同一次打开（不是 Work 主控那种连续两次），不会多出第二个对话。
  if (options.openBoard !== false && current()) services.openConversation(target)
  return target
}
