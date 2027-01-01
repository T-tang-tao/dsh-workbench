import React, { useSyncExternalStore } from 'react'
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots'
import { WorkConversation } from '../superagent/client/ImmersiveProgress.js'
import { ConversationSlotPanel } from '../superagent/client/ChatTab.js'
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
import contribution from 'dsh-dev-workbench/remote'
import { apply as applySuperagent } from '../superagent/client/index.js'
import { createWorkbenchMode } from './workbenchMode.js'
import { WorkbenchModeShell, workbenchModePanel } from './WorkbenchModeShell.js'
import { Workbench, LinkedWorkspaceRail } from './Workbench.js'
import { openAllWorks, openWorkDetail } from './modules/Home.js'
import { WorkbenchStore, canComposeProjectInitialization } from './store.js'
import { domains, domainDefinition, domainOf, firstSection, legacyTarget, registeredLegacyPanels, resolveSectionId, type DomainId, type SectionId } from './navigation.js'
import type { WorkbenchConfig } from './modules/ConnectionSettings.js'
import { InitHistoryList, InitPageHeading, ProjectInitPanel } from './modules/ProjectInitPanel.js'
import type { SuperagentProjectService, SuperagentTaskHandoff, SuperagentWorkControl } from './agent.js'
import type { AgentCenterService } from './agentCenter.js'
import { FeedbackWorkflowPanel } from './modules/FeedbackWorkflowPanel.js'
import { value } from './api.js'
import type { AgentContext } from './agent.js'
import styles from './styles.css'
import shellTreeStyles from './shell-tree.css'

/** The namespace is mounted before its own dependency scope can activate. */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'workbench.mode.init': { kind: 'single'; scope: 'root' }
    'workbench.mode.init.conversation': { kind: 'single'; scope: 'session' }
    'workbench.mode.init.history': { kind: 'single'; scope: 'session' }
  }
}

export const inject = ['remote', 'slots', 'configForms']
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    // 页面样式与「宿主侧栏工作区项目行」补丁合并进同一个 style：一个插件只挂一份样式，
    // 卸载时一并移除；补丁本身不遮蔽 slot、不动会话导航。
    style.textContent = `${styles}\n${shellTreeStyles}`
    document.head.append(style)
    return () => style.remove()
  })
  // $mount owns its asynchronous Cordis effect and disposer; apply stays synchronous.
  ctx.effect(() => ctx.remote.$mount(contribution), 'dev-workbench: generated Remote contribution')
  ctx.inject(['remote', 'remote.testWorkbench', 'slots', 'configForms', 'layout', 'workspaces', 'sessions', 'uiWorkspace'], scoped => {
    const api = scoped.remote.testWorkbench
    const form = scoped.configForms.get<WorkbenchConfig>('dev-workbench')
    const store = new WorkbenchStore(api)
    scoped.effect(() => store.connect(), 'dev-workbench: shared module read model')
    type PanelKey = Parameters<typeof scoped.layout.selectPanel>[0]
    // 四个业务域入口；域内子页切换只改 store，不新增侧栏项。
    const navigate = (target: SectionId | DomainId): void => {
      const legacy = legacyTarget(target)
      const isDomain = domains.some(item => item.id === target)
      const section = legacy ? legacy.section : isDomain ? firstSection(target as DomainId) : resolveSectionId(target)
      const domain = legacy ? legacy.domain : isDomain ? target as DomainId : domainOf(section).id
      store.setSection(section)
      if (mode.active()) mode.enter(domain)
      else scoped.layout.selectPanel(domainDefinition(domain).key as PanelKey)
    }
    let openFeedbackTab: ((sessionId: string) => void) | undefined
    let openProjectInitRightTab: ((sessionId: string) => void) | undefined
    const agentServices = {
      workspaces: scoped.workspaces,
      sessions: scoped.sessions,
      uiWorkspace: scoped.uiWorkspace,
      // SuperAgent is optional: the workbench reads its handoff service lazily and
      // falls back to a specialist session when the plugin is not installed.
      get superagentHandoff(): SuperagentTaskHandoff | undefined {
        try {
          const registry = scoped as unknown as { get(name: string, strict?: boolean): unknown }
          return registry.get('superagent.handoff', false) as SuperagentTaskHandoff | undefined
        } catch {
          return undefined
        }
      },
      // 项目·工作任务页只读列任务卡；服务缺失时页面显示降级提示，不阻塞工作入口。
      get superagentProject(): SuperagentProjectService | undefined {
        try {
          const registry = scoped as unknown as { get(name: string, strict?: boolean): unknown }
          return registry.get('superagent.project', false) as SuperagentProjectService | undefined
        } catch {
          return undefined
        }
      },
      // 工作任务的主控入口；服务缺失时任务详情只显示说明，不阻塞 Work 列表。
      get superagentWorkControl(): SuperagentWorkControl | undefined {
        try {
          const registry = scoped as unknown as { get(name: string, strict?: boolean): unknown }
          return registry.get('superagent.workControl', false) as SuperagentWorkControl | undefined
        } catch {
          return undefined
        }
      },
      // Agent 中心：Agent 团队、能力与工具、执行记录的数据与写入门面；服务缺失时两页降级为说明。
      get agentCenter(): AgentCenterService | undefined {
        try {
          const registry = scoped as unknown as { get(name: string, strict?: boolean): unknown }
          return registry.get('superagent.agentCenter', false) as AgentCenterService | undefined
        } catch {
          return undefined
        }
      },
      openSuperagent: async (projectId?: string) => {
        const target = projectId || store.getSnapshot().filters.projectId
        if (!target) { store.fail('请先选择项目，再打开 SuperAgent 主控。'); return }
        const registry = scoped as unknown as { get(name: string, strict?: boolean): unknown }
        const service = registry.get('superagent.handoff', false) as SuperagentTaskHandoff | undefined
        if (!service) { store.fail('智能任务模块未加载，暂时无法打开主控。'); return }
        await service.openTask({ projectId: target, title: '工作台主控', body: '请打开主控工作区，等待用户提供目标。' })
      },
      bindFeedbackWorkflow: async (context: AgentContext, sessionId: string) => {
        const requirementIds = [...new Set([...(context.requirementIds || []), ...(context.linkedRequirementIds || [])])]
        const requirementId = requirementIds.length === 1 ? requirementIds[0] : undefined
        const byFeedback = context.feedbackId ? await value(api.getFeedbackWorkflow({ workspaceRoot: context.workspaceRoot, projectId: context.projectId, feedbackId: context.feedbackId })) : null
        const byRequirement = requirementId ? await value(api.getFeedbackWorkflow({ workspaceRoot: context.workspaceRoot, projectId: context.projectId, requirementId })) : null
        if (byFeedback && byRequirement && byFeedback.workflowId !== byRequirement.workflowId) throw new Error('反馈与需求关联到不同流程，请先核对。')
        const existing = byFeedback || byRequirement
        await value(api.bindFeedbackWorkflow({ workspaceRoot: context.workspaceRoot, projectId: context.projectId, feedbackId: context.feedbackId, requirementId, sessionId, workflowId: existing?.workflowId, expectedRevision: existing?.revision }))
        openFeedbackTab?.(sessionId)
      },
    }
    const projectInitTabId = '@dev-dsh/workbench/project-init'
    const projectInitTabKind = 'dev-workbench-project-init'
    // 右栏是可选的会话增强；能力缺失或目标会话尚未 mint 时，主工作台和原生会话仍能继续。
    scoped.inject(['sidebarRight', 'sidebarRightTabs'], right => {
      type SessionTarget = Parameters<typeof right.sidebarRight.openTabIn>[0]
      let retry: number | undefined
      // 重试定时器随本层 effect 释放：插件停用或右栏能力卸载后不再触碰已释放的服务。
      right.effect(() => () => { if (retry !== undefined) window.clearTimeout(retry); retry = undefined })
      const openProjectInitTab = (sessionId: string): void => {
        const target = sessionId as SessionTarget
        const attempt = (remaining: number): void => {
          retry = undefined
          try {
            if (right.sidebarRight.tabsIn(target).some(tab => tab.kind === projectInitTabKind)) return
            right.sidebarRight.openTabIn(target, projectInitTabKind)
            return
          } catch (error) {
            // 会话 store 的 mint 晚于会话创建；有限重试后放弃，不阻塞主流程。
            console.debug('dev-workbench: right tab not ready', { sessionId, error })
          }
          if (remaining > 0) retry = window.setTimeout(() => attempt(remaining - 1), 200)
        }
        attempt(14)
      }
      const feedbackTabId = '@dev-dsh/workbench/feedback-workflow'
      const feedbackTabKind = 'dev-workbench-feedback-workflow'
      openFeedbackTab = sessionId => {
        const target = sessionId as SessionTarget
        const attempt = (remaining: number) => {
          try {
            if (right.sidebarRight.mounted.getSnapshot() === target) {
              right.sidebarRight.openTab(feedbackTabKind)
              if (right.sidebarRight.tabsIn(target).some(tab => tab.kind === feedbackTabKind)) return
            }
          } catch (error) {
            console.debug('dev-workbench: feedback tab not ready', { sessionId, error })
          }
          if (remaining > 0) window.setTimeout(() => attempt(remaining - 1), 200)
        }
        attempt(14)
      }
      right.effect(() => () => { openFeedbackTab = undefined })
      right.effect(() => right.sidebarRightTabs.register({ id: feedbackTabId, kind: feedbackTabKind, priority: 'extension', title: () => '推进看板' }), 'dev-workbench: feedback workflow tab')
      right.slots.inject('sidebar.right.pane.tab', () => right.slots.register({ name: 'sidebar.right.pane.tab', key: feedbackTabId, inject: sessionId => ({ sessionId: String(sessionId) }) }, ({ sessionId }) => React.createElement(FeedbackWorkflowPanel, { api, store, services: agentServices, sessionId })))
      openProjectInitRightTab = openProjectInitTab
      right.effect(() => () => { openProjectInitRightTab = undefined })
      right.effect(() => right.sidebarRightTabs.register({
        id: projectInitTabId,
        kind: projectInitTabKind,
        priority: 'extension',
        title: () => '初始化草稿',
      }), 'dev-workbench: project init tab type')
      // 会话作用域插槽通过注入面拿到当前 sessionId；右栏刷新后据此恢复同一份初始化草稿上下文。
      right.slots.inject('sidebar.right.pane.tab', () => right.slots.register({
        name: 'sidebar.right.pane.tab',
        key: projectInitTabId,
        inject: sessionId => ({ sessionId: String(sessionId) }),
      }, ({ sessionId }) => React.createElement(ProjectInitPanel, { store, services: agentServices, sessionId })))
    })
    // 需求文档 01：四个工作入口连续相邻；SuperAgent 主控由伴生插件独立注册并保持常驻。
    function ProgressInitializations() {
      useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      React.useEffect(() => {
        if (!store.getSnapshot().workspace) void store.loadWorkspace()
      }, [])
      const entries = store.savedProjectInitializations()
      if (!entries.length) return null
      return React.createElement(InitHistoryList, {
        entries, expanded: !store.getSnapshot().workspace?.projects.length,
        open: item => store.openProjectInitSession(item.sessionId),
      })
    }
    function ProjectInitPage({ SessionProvider, renderConversation, renderHistory }: {
      SessionProvider: SessionProviderComponent
      renderConversation: () => React.ReactNode
      renderHistory: () => React.ReactNode
    }) {
      const { projectInit } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
      const canCompose = !!projectInit && canComposeProjectInitialization(projectInit)
      return React.createElement('section', { className: 'twb-mode-init', 'aria-label': '项目初始化' },
        React.createElement(InitPageHeading, { session: projectInit, back: () => mode.enter('progress') }),
        projectInit && React.createElement('div', { className: 'twb-mode-init-columns', key: projectInit.sessionId },
          React.createElement('div', { className: 'twb-mode-init-chat sa-chat-tab' },
            !canCompose && React.createElement('div', { className: 'twb-init-history-note' },
              React.createElement('h2', null, '会话记录'), React.createElement('span', { role: 'status' }, '只读')),
            React.createElement(WorkConversation, { sessionId: projectInit.sessionId, sessions: scoped.sessions, SessionProvider, renderConversation: canCompose ? renderConversation : renderHistory })),
          React.createElement(ProjectInitPanel, { store, services: agentServices, sessionId: projectInit.sessionId, immersive: true })),
        !projectInit && React.createElement('p', { role: 'status' }, '没有正在准备的初始化草稿。'))
    }
    scoped.slots.inject('workbench.mode.init', () => scoped.slots.register({
      name: 'workbench.mode.init',
      children: { 'workbench.mode.init.conversation': { kind: 'single', scope: 'session' }, 'workbench.mode.init.history': { kind: 'single', scope: 'session' } },
    }, ({ SessionProvider, renderSlot }) => React.createElement(ProjectInitPage, {
      SessionProvider, renderConversation: () => renderSlot('workbench.mode.init.conversation', {}),
      renderHistory: () => renderSlot('workbench.mode.init.history', {}),
    })))
    scoped.slots.inject('workbench.mode.init.conversation', () => scoped.slots.register({
      name: 'workbench.mode.init.conversation', inject: sessionId => ({ sessionId: String(sessionId) }),
    }, ConversationSlotPanel))
    scoped.slots.inject('workbench.mode.init.history', () => scoped.slots.register({
      name: 'workbench.mode.init.history',
      inject: sessionId => ({ sessionId: String(sessionId), historyBinding: scoped.sessions.binding(sessionId as Parameters<typeof scoped.sessions.binding>[0]) }),
    }, props => React.createElement(ConversationSlotPanel, { ...props, readOnly: true })))
    let goalTarget: {root: string; projectId: string; workId: string} | undefined
    const mode = createWorkbenchMode(() => scoped.slots.register({
      name: 'root', priority: -15, children: { 'workbench.mode.progress': { kind: 'single', scope: 'root' }, 'workbench.mode.init': { kind: 'single', scope: 'root' } },
    }, ({ renderSlot }) => React.createElement(WorkbenchModeShell, {
      mode,
      exit: () => { goalTarget = undefined; scoped.layout.selectPanel(null); mode.exit() },
      renderWorkspaceRail: (rail, inProgress) => React.createElement(LinkedWorkspaceRail, { store, rail, inProgress, go: navigate }),
      renderDomain: (domain, rail) => React.createElement(Workbench, { key: domain, store, domain, navigate, form, agentServices, immersive: true, rail: {
        ...rail, openGoal: (projectId: string, workId: string) => {
          const state = store.getSnapshot()
          if (!state.workspace || state.filters.projectId !== projectId || !state.workspace.projects.some(row=>row.id===projectId)) return
          goalTarget = {root:state.workspace.workspaceRoot, projectId, workId}
          mode.enter('progress')
        },
      } }),
      renderProgress: () => {
        // The project transition belongs to the registered result, not a particular return button:
        // the sidebar and the header both open the same pending destination.
        const init = store.getSnapshot().projectInit
        const status = init?.status
        const target = init?.registeredDuringSession && status?.state === 'completed' && status.result?.registered ? status.result.projectId : undefined
        const snapshot = store.getSnapshot()
        const initialWorkId = !target && goalTarget && goalTarget.root===snapshot.workspace?.workspaceRoot && goalTarget.projectId===snapshot.filters.projectId ? goalTarget.workId : undefined
        return renderSlot('workbench.mode.progress', { initialWorkId, initialProjectId: target, workspaceProjectId: store.getSnapshot().filters.projectId, rememberWorkspaceProject: (id: string) => { if (store.getSnapshot().workspace?.projects.some(project => project.id === id) && store.getSnapshot().filters.projectId !== id) void store.selectProject(id) }, consumeInitialProject: (id: string) => store.consumeRegisteredProjectNavigation(init?.initId || '', id), manageWork: (workId?: string, projectId?: string) => { void (async () => {
        if (projectId) {
          if (!store.getSnapshot().workspace) await store.loadWorkspace()
          if (mode.route() !== 'progress' || !store.getSnapshot().workspace?.projects.some(project => project.id === projectId)) return
          if (store.getSnapshot().filters.projectId !== projectId) await store.selectProject(projectId)
          if (mode.route() !== 'progress' || store.getSnapshot().filters.projectId !== projectId) return
        }
        if (workId) openWorkDetail(store, navigate, workId)
        else openAllWorks(store, navigate)
      })() }, openProjects: () => navigate('projects'), openWorkEntry: (projectId: string) => { void (async () => {
        if (!store.getSnapshot().workspace) await store.loadWorkspace()
        if (mode.route() !== 'progress' || !store.getSnapshot().workspace?.projects.some(project => project.id === projectId)) return
        await store.selectProject(projectId)
        if (mode.route() === 'progress' && store.getSnapshot().filters.projectId === projectId) navigate('home')
      })() }, initializations: React.createElement(ProgressInitializations) })
      },
      renderProjectInit: () => renderSlot('workbench.mode.init', {}),
    })))
    // Keep programmatic initialization inside the Workbench; only legacy panels use the native shell.
    store.setProjectInitOpener(sessionId => {
      if (mode.active()) {
        mode.enter('project-init')
        return
      }
      scoped.uiWorkspace.openSession(sessionId as Parameters<typeof scoped.uiWorkspace.openSession>[0])
      openProjectInitRightTab?.(sessionId)
    })
    scoped.effect(() => mode.subscribe(() => { if (mode.route() !== 'progress') goalTarget = undefined }), 'dev-workbench: clear goal target')
    scoped.effect(() => () => mode.exit(), 'dev-workbench: immersive shell ownership')
    scoped.effect(() => scoped.provide('workbench.mode.openProgress', (projectId?: string) => {
      if (!mode.active()) return false
      if (projectId && store.getSnapshot().workspace?.projects.some(project => project.id === projectId) && store.getSnapshot().filters.projectId !== projectId) void store.selectProject(projectId)
      mode.enter('progress')
      return true
    }), 'dev-workbench: internal project progress routing')
    scoped.slots.inject('main', () => scoped.slots.register({ name: 'main', key: workbenchModePanel }, () => {
      React.useLayoutEffect(() => { mode.enter() }, [])
      return null
    }))
    scoped.slots.inject('sidebar.panellist', () => scoped.slots.register({ name: 'sidebar.panellist', id: workbenchModePanel, label: '开发工作台', order: -12 }, ({ size }: { size: number }) => React.createElement(domains[0].icon, { size, strokeWidth: 1.65 })))
    domains.forEach(domain => {
      scoped.slots.inject('main', () => scoped.slots.register({ name: 'main', key: domain.key }, () => React.createElement(Workbench, { store, domain: domain.id, navigate, form, agentServices })))
    })
    // 旧 main key 仍可解析到对应域与子页，保存的链接不会失效；域已占用的 key 不重复注册。
    registeredLegacyPanels.forEach(legacy => {
      scoped.slots.inject('main', () => scoped.slots.register({ name: 'main', key: legacy.key }, () => React.createElement(Workbench, { store, domain: legacy.domain, section: legacy.section, navigate, form, agentServices })))
    })
  })
  // 单插件内顺序执行两个客户端 apply：SuperAgent 的样式、Remote 挂载与侧栏注册全部保留。
  applySuperagent(ctx)
}
