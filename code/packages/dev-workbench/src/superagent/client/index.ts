import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import contribution from 'dsh-dev-workbench/remote'
import { SuperagentBoard } from './BoardPanel.js'
import { ConversationSlotPanel, SuperagentChatTab } from './ChatTab.js'
import { value as workbenchValue } from '../../client/api.js'
import { ImmersiveProgress } from './ImmersiveProgress.js'
import { SuperagentHome } from './Home.js'
import { SuperagentStore, type SuperagentApi } from './store.js'
import { sendToOrchestrator, type SessionPromptHooks, type SuperagentServices } from './session.js'
import { createProjectService, type SuperagentProjectService } from './project.js'
import { createAgentCenterService, type AgentCenterService } from './agentCenter.ts'
import { taskHandoffMessage } from './draft.js'
import { createWorkControlKickoff } from './workControlKickoff.js'
import { controlBoardScope, resolveImmersiveConversationTarget, workProjectForSession } from './controlBoardScope.js'
import type { WorkerEvidenceSource, WorkSessionDirectorySource } from './readonlyEvidence.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    testWorkbenchTask: unknown
  }
}
import styles from './styles.css'

const BOARD_VIEW_ID = 'superagent-board'
const CHAT_TAB_ID = '@dev-dsh/workbench/superagent-chat'
const CHAT_TAB_KIND = 'dev-workbench-superagent-chat'

/** The namespace is mounted before its own dependency scope can activate. */
export const inject = ['remote', 'slots', 'configForms']
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = styles
    document.head.append(style)
    return () => style.remove()
  })
  // $mount owns its asynchronous Cordis effect and disposer; apply stays synchronous.
  ctx.effect(() => ctx.remote.$mount(contribution), 'superagent: generated Remote contribution')
  ctx.inject(['remote', 'remote.superagent', 'slots', 'configForms', 'layout', 'workspaces', 'sessions', 'uiWorkspace'], scoped => {
    const store = new SuperagentStore(scoped.remote.superagent)
    // DSH 的 forwarded Remote event 只转发宿主固定白名单（API_REMOTE_FORWARDED_EVENTS），
    // 插件声明的事件不会被转发，`$on` 收不到任何东西。不建立订阅：状态点直接标 polling，
    // 看板按页面可见性 2 秒轮询（code/docs/modules/superagent.md 11.1）。
    store.setRealtime('polling')

    let chatOpener: ((sessionId: string) => void) | undefined
    let boardViewSync: ((sessionId: string) => void) | undefined
    let chatWidthApplied = false
    /** 主控会话的持久化视图偏好：会话首次绑定/重新成为 current 时宿主按它恢复面板视图。 */
    const preferBoardView = (sessionId: string): void => {
      if (!controlBoardScope(sessionId)) return
      try {
        const key = `dsh.conversation.${sessionId}`
        const current = JSON.parse(localStorage.getItem(key) ?? '{}')
        localStorage.setItem(key, JSON.stringify({ ...(current && typeof current === 'object' ? current : {}), view: BOARD_VIEW_ID }))
      } catch { /* localStorage unavailable: the DOM fallback still selects the view */ }
    }
    /** 偏好只影响下一次绑定；当前已挂载的会话用一次视图页签点击兜底。 */
    const ensureBoardView = (sessionId: string): void => {
      if (!controlBoardScope(sessionId)) return
      preferBoardView(sessionId)
      if (typeof document === 'undefined') return
      let attempts = 0
      const attempt = (): void => {
        const panel = [...document.querySelectorAll('[data-slot="main.conversation"]')].find(container =>
          container.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') === sessionId)
        const headers = panel?.querySelectorAll('[data-slot="conversation.session.header"], [data-slot="conversation.header"]') ?? []
        const tab = [...headers].flatMap(header => [...header.querySelectorAll('button')]).find(button => button.textContent?.trim() === '面板')
        if (tab) { if (tab.getAttribute('aria-selected') !== 'true') tab.click(); return }
        if (attempts++ < 50) window.setTimeout(attempt, 200)
      }
      window.setTimeout(attempt, 0)
    }
    /** 对话列比看板/终端窄：首次进入主控会话时把共用的右栏宽度偏好调到 480px。 */
    const applyChatWidth = (): void => {
      if (chatWidthApplied) return
      chatWidthApplied = true
      try { (scoped.layout as unknown as { panels?: { setRightbar?: (px: number) => void } }).panels?.setRightbar?.(480) } catch { /* 宿主升级后接口变化时保持原宽度 */ }
    }
    const openChat = (sessionId: string): void => {
      let attempts = 0
      const attempt = (): void => {
        if (chatOpener) { chatOpener(sessionId); return }
        if (attempts++ < 30) window.setTimeout(attempt, 100)
      }
      attempt()
    }
    // 看板是主栏视图；打开会话/看板时保持看板居中，只把对话右栏打开或展开。
    // 必须先写视图偏好再打开会话/注册视图：宿主在会话绑定和 conversation.view
    // 槽变化时都会按偏好恢复视图，偏好写晚了那一次恢复只能读到旧的默认对话。
    const openConversation = (sessionId: string): void => {
      // Native Worker conversations already occupy the main pane; only control sessions pair the board with a right-hand chat.
      if (!controlBoardScope(sessionId)) { scoped.uiWorkspace.openSession(sessionId as never); return }
      preferBoardView(sessionId)
      scoped.uiWorkspace.openSession(sessionId as never)
      boardViewSync?.(sessionId)
      ensureBoardView(sessionId)
      openChat(sessionId)
    }
    const openBoardTab = (sessionId: string): void => {
      preferBoardView(sessionId)
      boardViewSync?.(sessionId)
      ensureBoardView(sessionId)
      openChat(sessionId)
    }

    const services: SuperagentServices = {
      uiWorkspace: {
        openSession: (sessionId: string): void => scoped.uiWorkspace.openSession(sessionId as never),
        openWorkspace: async (workspaceId: string, options?: { agentPreset?: string }): Promise<void> => {
          await scoped.uiWorkspace.openWorkspace(workspaceId as never, undefined, options)
        },
      },
      workspaces: {
        create: async (input: { path: string }): Promise<{ workspaceId: string }> => {
          const workspace = await scoped.workspaces.create({ path: input.path })
          return { workspaceId: workspace.workspaceId }
        },
        sessionState: (): { archived: ReadonlySet<string>; pinned: ReadonlySet<string> } => {
          const snapshot = scoped.workspaces.list.getSnapshot()
          return {
            archived: new Set<string>(snapshot.archivedSessionIds as readonly string[]),
            pinned: new Set<string>(snapshot.pinnedSessionIds as readonly string[]),
          }
        },
        unarchiveSession: async (sessionId: string): Promise<void> => {
          await scoped.workspaces.unarchiveSession(sessionId as never)
        },
        pinSession: async (sessionId: string): Promise<void> => {
          await scoped.workspaces.pinSession(sessionId as never)
        },
      },
      sessions: {
        create: async (input: { workspaceId: string; agentPreset: string; sessionId?: string }): Promise<string> =>
          scoped.sessions.create({ workspaceId: input.workspaceId as never, agentPreset: input.agentPreset, ...input.sessionId ? { sessionId: input.sessionId as never } : {} }),
        refresh: async (): Promise<void> => { await scoped.sessions.refresh() },
        rename: async (sessionId: string, title: string): Promise<void> => {
          await scoped.sessions.using(sessionId as never, { source: 'testWorkbenchTask' }, async reference => {
            await reference.binding.session.rename(title)
          })
        },
        prompt: async (sessionId: string, text: string, hooks?: SessionPromptHooks): Promise<void> => {
          let invoked = false
          let classified = false
          let accepted = false
          const markAccepted = (): void => {
            if (accepted) return
            accepted = true
            try {
              hooks?.onAccept?.()
            } catch {
              // Keep acceptance latched even if observer callback throws.
            }
          }
          const makeError = (message: string, outcome: 'refused' | 'unknown', cause?: unknown): Error => {
            const error = new Error(message) as Error & {
              kickoffOutcome?: 'refused' | 'unknown'
              cause?: unknown
            }
            error.kickoffOutcome = outcome
            if (cause !== undefined) error.cause = cause
            return error
          }
          try {
            await scoped.sessions.using(sessionId as never, { source: 'testWorkbenchTask' }, async reference => {
              const session = reference.binding.session
              const submission = session.beginSubmission({
                mode: 'queue',
                text,
                attachments: [],
                onAccept: markAccepted,
              })
              try {
                await hooks?.beforeSend?.(String(submission.requestId))
              } catch (error) {
                submission.abandon()
                throw error
              }
              invoked = true
              const result: unknown = await session.prompt(
                [{ type: 'text', text }],
                'queue',
                undefined,
                submission.requestId,
              )
              if (accepted) return
              if (result !== null && typeof result === 'object' && 'ok' in result) {
                const remote = result as {
                  ok?: unknown
                  value?: unknown
                  error?: unknown
                }
                if (remote.ok === true) {
                  if (
                    remote.value !== null
                    && typeof remote.value === 'object'
                    && (remote.value as { accepted?: unknown }).accepted === true
                  ) {
                    markAccepted()
                    return
                  }
                  classified = true
                  throw makeError(`session prompt returned unconfirmed result for ${sessionId}`, 'unknown')
                }
                if (remote.ok === false) {
                  const err = remote.error !== null && typeof remote.error === 'object'
                    ? remote.error as { code?: unknown; message?: unknown }
                    : undefined
                  const code = typeof err?.code === 'string' ? err.code : ''
                  const detail = typeof err?.message === 'string' && err.message.trim()
                    ? err.message.trim()
                    : 'session prompt failed'
                  const message = code ? `${code}: ${detail}` : detail
                  classified = true
                  throw makeError(message, code === 'gateway/bad-request' ? 'refused' : 'unknown')
                }
              }
              classified = true
              throw makeError(`session prompt returned malformed result for ${sessionId}`, 'unknown')
            })
          } catch (error) {
            if (accepted) return
            if (classified) throw error
            if (invoked) {
              throw makeError(error instanceof Error ? error.message : String(error), 'unknown', error)
            }
            throw error
          }
        },
      },
      openConversation,
      openBoardTab,
    }

    let preferredProject = ''
    let preferredWork = ''
    const kickoffWorkControl = createWorkControlKickoff(services.sessions.prompt, {
      async record(input) {
        const api = scoped.remote.superagent as unknown as SuperagentApi
        if (!api.recordWorkKickoff) throw new Error('请升级工作台后再启动规划。')
        const result = await api.recordWorkKickoff(input)
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      },
    })
    const workControl = {
      async scenarioDraft(workId: string) {
        const api = scoped.remote.superagent as unknown as SuperagentApi
        if (!api.workScenarioDraft) return null
        const result = await api.workScenarioDraft(workId)
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      },
      async confirmScenarioDraft(workId: string, draftId: string) {
        const api = scoped.remote.superagent as unknown as SuperagentApi
        if (!api.confirmWorkScenarioDraft) throw new Error('当前 Host 未提供草稿确认')
        const result = await api.confirmWorkScenarioDraft(workId, draftId)
        if (!result.ok) throw new Error(result.error.message)
        return { ticketId: result.value.ticketId }
      },
      async open(workId: string, options?: { kickoff?: boolean }): Promise<{ sessionId: string }> {
        const mismatchError = (message: string): Error => {
          const error = new Error(message) as Error & { kickoffOutcome?: 'unknown' }
          error.kickoffOutcome = 'unknown'
          return error
        }
        const api = scoped.remote.superagent as unknown as SuperagentApi
        const contextResult = await api.workControlContext(workId)
        if (!contextResult.ok) throw new Error(contextResult.error.message)
        const context = contextResult.value
        if (context.workId !== workId) {
          throw mismatchError('主控上下文与当前工作任务不匹配，已阻止启动或打开，请检查原工作任务状态。')
        }
        if (services.workspaces.sessionState().archived.has(context.sessionId)) {
          throw new Error('主控会话已归档，请先取消归档后再打开或启动。')
        }
        const bindResult = await api.bindWorkControl(workId, context.sessionId)
        if (!bindResult.ok) throw new Error(bindResult.error.message)
        const bound = bindResult.value
        if (bound.sessionId !== context.sessionId) {
          throw mismatchError('主控会话绑定结果与预期不匹配，已阻止启动或打开，请先检查原会话。')
        }
        let kickoffAccepted = false
        if (options?.kickoff) {
          await kickoffWorkControl(workId, bound.sessionId)
          kickoffAccepted = true
        }
        await services.sessions.refresh().catch(() => undefined)
        try {
          // WorkCenter can arrive here from the immersive mode's explicit handoff
          // button. Keep that action in the Workbench instead of changing native UI.
          const openImmersive = scoped.get('workbench.mode.openProgress', false)
          if (typeof openImmersive === 'function') {
            preferredProject = context.primaryProjectId ?? ''
            preferredWork = workId
            if (openImmersive(context.primaryProjectId) === true) return { sessionId: bound.sessionId }
          }
          // DSH 0.3 reveal the known session directly; no extra blank workspace conversation.
          openConversation(bound.sessionId)
        } catch (cause) {
          if (!kickoffAccepted) throw cause
          const error = new Error('规划请求已受理，但主控页面未能打开，请查看已创建工作。') as Error & {
            kickoffOutcome?: 'accepted'
            cause?: unknown
          }
          error.kickoffOutcome = 'accepted'
          error.cause = cause
          throw error
        }
        return { sessionId: bound.sessionId }
      },
    }
    scoped.effect(
      () => scoped.provide('superagent.workControl', workControl),
      'superagent: work control service',
    )

    type TaskHandoffInput = {
      projectId: string
      title: string
      body: string
      origin?: { kind: string; id: string; title: string }
      moduleId?: string
      acceptance?: string
      stages?: string[]
      kind?: string
    }
    // The workbench only sees an optional client service, so it stays usable
    // without SuperAgent installed. The main Agent owns the draft and Ticket.
    const handoff = {
      async openTask(input: TaskHandoffInput): Promise<{ sessionId: string }> {
        const sessionId = await sendToOrchestrator(store, services, input.projectId, taskHandoffMessage(input), {
          // 工作首页交给主控后直接进入 SuperAgent 布局：看板居中、对话在右栏。
          openBoard: true,
        })
        return { sessionId }
      },
    }
    scoped.effect(
      () => scoped.provide('superagent.handoff', handoff),
      'superagent: task handoff service',
    )

    // The workbench project page lists this project's tasks through a
    // read-only service. It is optional from the workbench's side: the page
    // falls back to an explanation when the plugin is not installed.
    const project: SuperagentProjectService = createProjectService(scoped.remote.superagent, store, services)
    scoped.effect(
      () => scoped.provide('superagent.project', project),
      'superagent: project task service',
    )

    // Agent 中心（Agent 团队 / 能力与工具 / 执行记录）的唯一数据门面：读写都走这里，
    // 写操作的 CAS 与 human-only 校验由 Host 负责，页面不再复制一份。
    const agentCenter: AgentCenterService = createAgentCenterService(scoped.remote.superagent, store, services)
    scoped.effect(
      () => scoped.provide('superagent.agentCenter', agentCenter),
      'superagent: agent center service',
    )

    const readWorkProject = (sessionId: string): Promise<string | undefined> =>
      workProjectForSession(async workId => {
        const api = scoped.remote.superagent as unknown as SuperagentApi
        const response = await api.workControlContext(workId)
        if (!response.ok) throw new Error(response.error.message)
        return response.value
      }, sessionId)
    const renderControlBoard = (sessionId: string): React.ReactNode => {
      const scope = controlBoardScope(sessionId)
      return scope ? React.createElement(SuperagentBoard, {
        key: sessionId, store, services, sessionId,
        ...(scope.kind === 'work' ? { workId: scope.workId, readWorkProject, workDraftService: workControl } : {}),
      }) : null
    }

    // 宿主在空白会话（hero）时让 conversation.view 整体返回 null：看板会随
    // 「还没有对话」一起消失。主控即使还没有对话也必须显示看板，因此在
    // conversation.hero.frame 上包一层，只把空白主控会话的 hero 内容换成看板；
    // 对话 composer 仍在右栏「对话」tab，发送消息后主栏继续显示看板。
    const SuperagentHeroFrame = (props: { hero?: boolean; children?: React.ReactNode }): React.ReactNode => {
      const host = React.useRef<HTMLDivElement | null>(null)
      const [state, setState] = React.useState<{ sessionId: string; active: boolean }>({ sessionId: '', active: false })
      React.useLayoutEffect(() => {
        if (!props.hero) {
          setState(current => current.active ? { sessionId: '', active: false } : current)
          return
        }
        const panel = host.current?.closest('[data-slot="main.conversation"]')
        const sessionId = panel?.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? ''
        const active = !!controlBoardScope(sessionId)
        setState(current => current.sessionId === sessionId && current.active === active ? current : { sessionId, active })
      }, [props.hero, props.children])
      if (!props.hero) return props.children
      return React.createElement(
        'div',
        { ref: host, className: 'sa-hero-frame', ...(state.active ? { 'data-sa-hero-frame': '' } : {}) },
        state.active
          ? React.createElement(
            'div',
            { className: 'sa-board-view', 'data-sa-board-view': '' },
            renderControlBoard(state.sessionId),
          )
          : null,
        React.createElement('div', { className: state.active ? 'sa-hero-original' : 'sa-hero-keep' }, props.children),
      )
    }
    scoped.slots.inject('conversation.hero.frame', () => scoped.slots.register({
      name: 'conversation.hero.frame',
      id: 'superagent-hero-board',
      order: -1,
    }, SuperagentHeroFrame))

    // 看板只注册在主控会话当前时：普通会话不出现「面板」视图页签。
    let disposeBoardView: (() => void) | undefined
    const syncBoardView = (sessionId: string): void => {
      const wanted = !!controlBoardScope(sessionId)
      if (wanted && disposeBoardView === undefined) {
        disposeBoardView = scoped.slots.inject('conversation.view', () => scoped.slots.register({
          name: 'conversation.view',
          id: BOARD_VIEW_ID,
          order: 5,
          label: () => '面板',
          inject: sessionId => ({ sessionId: String(sessionId) }),
        }, ({ sessionId }: { sessionId: string }) => React.createElement(
          'div',
          { className: 'sa-board-view', 'data-sa-board-view': '' },
          renderControlBoard(sessionId),
        ))) as unknown as () => void
      } else if (!wanted && disposeBoardView !== undefined) {
        disposeBoardView()
        disposeBoardView = undefined
      }
    }
    boardViewSync = syncBoardView
    scoped.effect(() => () => {
      disposeBoardView?.()
      disposeBoardView = undefined
      boardViewSync = undefined
    }, 'superagent: board view cleanup')

    // 右栏只放「对话」：tab body 已位于 SessionProvider 内，直接渲染 conversation.content 嵌入式对话。
    scoped.inject(['sidebarRight', 'sidebarRightTabs'], right => {
      let retry: number | undefined
      right.effect(() => () => { if (retry !== undefined) window.clearTimeout(retry); retry = undefined })
      // 原生侧栏切换到主控会话时也保持看板居中；对话栏由进入项目动作或用户打开。
      right.effect(() => {
        const sync = (): void => {
          const sessionId = String(right.sidebarRight.mounted.getSnapshot() ?? '')
          syncBoardView(sessionId)
          if (controlBoardScope(sessionId)) {
            ensureBoardView(sessionId)
            applyChatWidth()
          }
        }
        const off = right.sidebarRight.mounted.subscribe(sync)
        sync()
        return off
      }, 'superagent: keep board view for controller session')
      chatOpener = (sessionId: string): void => {
        const attempt = (remaining: number): void => {
          retry = undefined
          try {
            const mounted = String(right.sidebarRight.mounted.getSnapshot() ?? '')
            if (mounted !== sessionId) { if (remaining > 0) retry = window.setTimeout(() => attempt(remaining - 1), 200); return }
            right.sidebarRight.openTab(CHAT_TAB_KIND)
            if (!right.sidebarRight.isExpanded()) right.sidebarRight.toggleExpanded()
            applyChatWidth()
          } catch (error) {
            console.debug('superagent: right chat not ready', { sessionId, error })
            if (remaining > 0) retry = window.setTimeout(() => attempt(remaining - 1), 200)
          }
        }
        attempt(25)
      }
      right.effect(() => right.sidebarRightTabs.register({
        id: CHAT_TAB_ID,
        kind: CHAT_TAB_KIND,
        priority: 'extension',
        title: () => '对话',
      }), 'superagent: chat tab type')
      right.slots.inject('sidebar.right.pane.tab', () => right.slots.register({
        name: 'sidebar.right.pane.tab',
        key: CHAT_TAB_ID,
        children: { 'sa.chat.conversation': { kind: 'single', scope: 'session' } },
      }, SuperagentChatTab))
      right.slots.inject('sa.chat.conversation', () => right.slots.register({ name: 'sa.chat.conversation' }, ConversationSlotPanel))
    })


    scoped.inject(['remote.testWorkbench'], progress => {
      const readWorkspace = () => workbenchValue(progress.remote.superagent.workspace())
      const readTickets = (projectId: string) => workbenchValue(progress.remote.superagent.tickets(projectId))
      const bindController = async (workId: string, sessionId: string): Promise<string> => {
        const bound = await workbenchValue(progress.remote.superagent.bindWorkControl(workId, sessionId))
        return bound.sessionId
      }
      type ImmersiveWorkBoardProps = {
        sessionId: string
        workId: string
        open: (id: string, source?: WorkerEvidenceSource) => void
        onSelectTask?: (ticketId: string) => void
        inspect?: (source: WorkerEvidenceSource, acId: string) => void
        directory?: (source?: WorkSessionDirectorySource) => void
      }
      const ImmersiveWorkBoard = ({ sessionId, workId, open, onSelectTask, inspect, directory }: ImmersiveWorkBoardProps): React.ReactNode => {
        const [isolatedStore] = React.useState(() => {
          const created = new SuperagentStore(scoped.remote.superagent, { isolated: true })
          created.setRealtime('polling')
          return created
        })
        const activeRef = React.useRef(true)
        const selectedTicketRef = React.useRef<string | undefined>(undefined)
        const openRef = React.useRef(open)
        openRef.current = open
        const directoryRef = React.useRef(directory)
        directoryRef.current = directory
        const pendingDirectory = React.useRef<{ ticketId: string; sessionId: string } | undefined>(undefined)
        const onSelectTaskRef = React.useRef(onSelectTask)
        onSelectTaskRef.current = onSelectTask

        React.useLayoutEffect(() => {
          activeRef.current = true
          return () => {
            activeRef.current = false
            selectedTicketRef.current = undefined
            pendingDirectory.current = undefined
            isolatedStore.dispose()
          }
        }, [isolatedStore])

        const boardServices = React.useMemo<SuperagentServices>(() => ({
          ...services,
          openConversation: (target: string): void => {
            if (!activeRef.current) return
            pendingDirectory.current = undefined
            const allowed = resolveImmersiveConversationTarget({
              controllerSessionId: sessionId,
              targetSessionId: target,
              snapshot: isolatedStore.snapshot(),
              activeTicketId: selectedTicketRef.current,
            })
            if (!allowed) return
            if (allowed === sessionId) { openRef.current(allowed); return }
            const activeTicketId = selectedTicketRef.current ?? isolatedStore.snapshot().selectedTicketId
            if (!activeTicketId) return
            openRef.current(allowed, { activeTicketId, subscribe: isolatedStore.subscribe, snapshot: () => isolatedStore.snapshot() })
          },
          openBoardTab: (): void => {
            if (!activeRef.current) return
            openRef.current(sessionId)
          },
        }), [isolatedStore, sessionId])

        const openDirectoryEntry = React.useCallback((ticketId: string, target: string): void => {
          if (!activeRef.current || !ticketId || target === sessionId) return
          const snapshot = isolatedStore.snapshot()
          if (resolveImmersiveConversationTarget({ controllerSessionId: sessionId, targetSessionId: target, snapshot, activeTicketId: ticketId }) !== target) return
          if (snapshot.selectedTicketId === ticketId && (selectedTicketRef.current === undefined || selectedTicketRef.current === ticketId)) {
            openRef.current(target, { activeTicketId: ticketId, subscribe: isolatedStore.subscribe, snapshot: () => isolatedStore.snapshot() })
            return
          }
          const request = { ticketId, sessionId: target }
          pendingDirectory.current = request
          void isolatedStore.select(ticketId).then(() => {
            if (pendingDirectory.current === request && isolatedStore.snapshot().selectedTicketId !== ticketId) pendingDirectory.current = undefined
          }).catch(() => { if (pendingDirectory.current === request) pendingDirectory.current = undefined })
        }, [isolatedStore, sessionId])
        React.useLayoutEffect(() => {
          directoryRef.current?.({ subscribe: isolatedStore.subscribe, snapshot: () => isolatedStore.snapshot(), open: openDirectoryEntry })
          return () => directoryRef.current?.(undefined)
        }, [isolatedStore, openDirectoryEntry])

        const handleSelectTask = React.useCallback((ticketId: string): void => {
          if (!activeRef.current) return
          selectedTicketRef.current = ticketId
          onSelectTaskRef.current?.(ticketId)
          const pending = pendingDirectory.current
          pendingDirectory.current = undefined
          if (pending?.ticketId === ticketId) openDirectoryEntry(ticketId, pending.sessionId)
        }, [openDirectoryEntry])

        return React.createElement(SuperagentBoard, {
          store: isolatedStore,
          services: boardServices,
          sessionId,
          workId,
          readWorkProject,
          workDraftService: workControl,
          immersive: true,
          onSelectTask: handleSelectTask,
          onInspectAcceptance: (ticketId, acId) => {
            if (!activeRef.current || isolatedStore.snapshot().selectedTicketId !== ticketId ||
                (selectedTicketRef.current !== undefined && selectedTicketRef.current !== ticketId)) return
            inspect?.({ activeTicketId: ticketId, subscribe: isolatedStore.subscribe, snapshot: () => isolatedStore.snapshot() }, acId)
          },
        })
      }
      progress.slots.inject('workbench.mode.progress', () => progress.slots.register({
        name: 'workbench.mode.progress',
        children: { 'workbench.mode.session': { kind: 'single', scope: 'session' } },
      }, ({ SessionProvider, renderSlot, manageWork, openProjects, openWorkEntry, initializations, initialProjectId, initialWorkId, workspaceProjectId, rememberWorkspaceProject, consumeInitialProject }) => React.createElement(ImmersiveProgress, {
        api: progress.remote.testWorkbench, sessions: progress.sessions, SessionProvider, manageWork, openProjects, openWorkEntry, initializations, initialProjectId, initialWorkId, workspaceProjectId, rememberWorkspaceProject, consumeInitialProject,
        readWorkspace, readTickets, bindController,
        preferredProject: () => preferredProject, rememberProject: projectId => { preferredProject = projectId },
        preferredWork: () => preferredWork, rememberWork: workId => { preferredWork = workId },
        renderConversation: () => renderSlot('workbench.mode.session', {}),
        renderBoard: (sessionId, open, onSelectTask, inspect, directory) => {
          const scope = controlBoardScope(sessionId)
          if (!scope || scope.kind !== 'work') return null
          return React.createElement(ImmersiveWorkBoard, {
            key: sessionId,
            sessionId,
            workId: scope.workId,
            open,
            onSelectTask,
            inspect,
            directory,
          })
        },
      })))
      progress.slots.inject('workbench.mode.session', () => progress.slots.register({
        name: 'workbench.mode.session', inject: sessionId => ({ sessionId: String(sessionId) }),
      }, ConversationSlotPanel))
    })

    scoped.slots.inject('main', () => scoped.slots.register(
      { name: 'main', key: 'superagent' },
      () => React.createElement(SuperagentHome, { store, services, openWorkspace: configure => {
        scoped.layout.selectPanel((configure ? 'dev-workbench-settings' : 'dev-workbench-project-space') as Parameters<typeof scoped.layout.selectPanel>[0])
      } }),
    ))
  })
}
