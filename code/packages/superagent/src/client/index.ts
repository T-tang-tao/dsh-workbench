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
import { Bot } from 'lucide-react'
import contribution from 'dsh-workbench-superagent/remote'
import type { SuperagentChange } from '../shared/events.js'
import { SuperagentBoard } from './BoardPanel.js'
import { SuperagentHome } from './Home.js'
import { SuperagentStore } from './store.js'
import { sendToOrchestrator, type SuperagentServices } from './session.js'
import { createProjectService, type SuperagentProjectService } from './project.js'
import { taskHandoffMessage } from './draft.js'
import { TaskDraftCard } from './TaskDraftCard.js'
import { TaskDraftDock } from './TaskDraftDock.js'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    testWorkbenchTask: unknown
  }
}
import styles from './styles.css'

const BOARD_TAB_ID = '@dev-dsh/workbench/superagent-board'
const BOARD_TAB_KIND = 'dev-workbench-superagent-board'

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
    // The generated `$on` forwards host events over the Remote event stream; if the
    // channel is unavailable the board keeps a 2s polling fallback.
    scoped.effect(() => {
      try {
        const off = scoped.remote.$on('superagent/changed', (change: SuperagentChange) => store.applyChange(change))
        store.setRealtime('live')
        return off
      } catch (error) {
        console.debug('superagent: realtime subscription unavailable', { error: String(error) })
        store.setRealtime('polling')
        return () => undefined
      }
    }, 'superagent: realtime change subscription')

    let boardOpener: ((sessionId: string) => void) | undefined
    let closeBoardFor: ((sessionId: string) => boolean) | undefined
    let suppressRevealUntil = 0
    // Opening a conversation from the board should hand the full width back to
    // the conversation. The tab and the column both have to go, otherwise the
    // board keeps squeezing the very session the user asked to open.
    const openConversation = (sessionId: string): void => {
      suppressRevealUntil = Date.now() + 1600
      scoped.uiWorkspace.openSession(sessionId as never)
      let attempts = 0
      const settle = (): void => {
        if (closeBoardFor?.(sessionId)) return
        if (attempts++ < 25) window.setTimeout(settle, 80)
      }
      window.setTimeout(settle, 0)
    }
    const openBoardTab = (sessionId: string): void => {
      let remaining = 14
      const attempt = (): void => {
        if (boardOpener) { boardOpener(sessionId); return }
        if (remaining-- > 0) window.setTimeout(attempt, 200)
      }
      attempt()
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
        prompt: async (sessionId: string, text: string): Promise<void> => {
          await scoped.sessions.using(sessionId as never, { source: 'testWorkbenchTask' }, async reference => {
            await reference.binding.session.prompt([{ type: 'text', text }], 'queue')
          })
        },
      },
      openConversation,
      openBoardTab,
    }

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
          openBoard: false,
          openConversation: true,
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

    // The right board is an optional enhancement: without it the orchestrator
    // conversation and the main panel still work.
    scoped.inject(['sidebarRight', 'sidebarRightTabs'], right => {
      type SessionTarget = Parameters<typeof right.sidebarRight.openTabIn>[0]
      let retry: number | undefined
      right.effect(() => () => { if (retry !== undefined) window.clearTimeout(retry); retry = undefined })
      closeBoardFor = (sessionId: string): boolean => {
        try {
          if (String(right.sidebarRight.mounted.getSnapshot() ?? '') !== sessionId) return false
          const board = right.sidebarRight.tabsIn(sessionId as SessionTarget).find(tab => tab.kind === BOARD_TAB_KIND)
          if (board) right.sidebarRight.close(board.id)
          if (right.sidebarRight.isExpanded()) right.sidebarRight.toggleExpanded()
          return true
        } catch (error) {
          console.debug('superagent: right board close skipped', { sessionId, error })
          return false
        }
      }
      boardOpener = (sessionId: string): void => {
        const target = sessionId as SessionTarget
        const attempt = (remaining: number): void => {
          retry = undefined
          try {
            const mounted = String(right.sidebarRight.mounted.getSnapshot() ?? '')
            const hasBoard = right.sidebarRight.tabsIn(target).some(tab => tab.kind === BOARD_TAB_KIND)
            if (mounted === sessionId) {
              // The on-screen path expands the column and focuses the tab. The
              // per-session path is a silent no-op until the seat adopts the
              // session store, which is why the board used to appear only sometimes.
              right.sidebarRight.openTab(BOARD_TAB_KIND)
              if (!right.sidebarRight.isExpanded()) right.sidebarRight.toggleExpanded()
              return
            }
            if (hasBoard) return
            right.sidebarRight.openTabIn(target, BOARD_TAB_KIND)
          } catch (error) {
            console.debug('superagent: right board not ready', { sessionId, error })
          }
          if (remaining > 0) retry = window.setTimeout(() => attempt(remaining - 1), 200)
        }
        attempt(25)
      }
      right.effect(() => right.sidebarRightTabs.register({
        id: BOARD_TAB_ID,
        kind: BOARD_TAB_KIND,
        priority: 'extension',
        title: () => '工作流',
      }), 'superagent: board tab type')
      // Selecting an orchestrator conversation from the native sidebar must reveal
      // its board just like the SuperAgent entry does; a mounted change is the only
      // signal that also covers sessions opened outside enterProject.
      right.effect(() => {
        const reveal = (): void => {
          if (Date.now() < suppressRevealUntil) return
          const sessionId = String(right.sidebarRight.mounted.getSnapshot() ?? '')
          if (!sessionId.startsWith('sa-orchestrator-')) return
          try {
            right.sidebarRight.openTab(BOARD_TAB_KIND)
            if (!right.sidebarRight.isExpanded()) right.sidebarRight.toggleExpanded()
          } catch (error) {
            console.debug('superagent: right board reveal skipped', { sessionId, error })
          }
        }
        const off = right.sidebarRight.mounted.subscribe(reveal)
        reveal()
        return off
      }, 'superagent: reveal board for orchestrator session')
      right.slots.inject('sidebar.right.pane.tab', () => right.slots.register({
        name: 'sidebar.right.pane.tab',
        key: BOARD_TAB_ID,
        inject: sessionId => ({ sessionId: String(sessionId) }),
      }, ({ sessionId }) => React.createElement(SuperagentBoard, { store, services, sessionId })))
    })

    // Draft cards live inside the conversation, so they must work even when the
    // right-hand board is closed. The dock is the single execution entry; the
    // tool-call position keeps a read-only receipt for history.
    scoped.slots.inject('conversation.input.dock', () => scoped.slots.register(
      { name: 'conversation.input.dock', id: 'superagent-draft', order: 30 },
      props => React.createElement(TaskDraftDock, { ...props, store, services } as never),
    ))
    scoped.slots.inject('tool.call.toolview', () => scoped.slots.register(
      { name: 'tool.call.toolview', key: 'dsh_superagent_draft' },
      props => React.createElement(TaskDraftCard, { ...props, store, services, variant: 'inline' } as never),
    ))

    scoped.slots.inject('main', () => scoped.slots.register(
      { name: 'main', key: 'superagent' },
      () => React.createElement(SuperagentHome, { store, services }),
    ))
    scoped.slots.inject('sidebar.panellist', () => scoped.slots.register(
      { name: 'sidebar.panellist', id: 'superagent', label: 'SuperAgent', order: -5 },
      ({ size }: { size: number }) => React.createElement(Bot, { size, strokeWidth: 1.65 }),
    ))
  })
}
