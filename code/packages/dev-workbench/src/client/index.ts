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
import contribution from 'dsh-dev-workbench/remote'
import { Workbench } from './Workbench.js'
import { WorkbenchStore } from './store.js'
import { domains, domainDefinition, domainOf, firstSection, legacyPanels, legacyTarget, type DomainId, type SectionId } from './navigation.js'
import { Settings, type WorkbenchConfig } from './Settings.js'
import styles from './styles.css'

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
  ctx.effect(() => ctx.remote.$mount(contribution), 'dev-workbench: generated Remote contribution')
  ctx.inject(['remote', 'remote.testWorkbench', 'slots', 'configForms', 'layout', 'workspaces', 'sessions', 'uiWorkspace'], scoped => {
    const api = scoped.remote.testWorkbench
    const form = scoped.configForms.get<WorkbenchConfig>('dev-workbench')
    const store = new WorkbenchStore(api)
    scoped.effect(() => store.connect(), 'dev-workbench: shared module read model')
    type PanelKey = Parameters<typeof scoped.layout.selectPanel>[0]
    // 侧栏只有 6 个域入口（工作驾驶舱 + 五个工作领域）；域内子页切换只改 store，不新增侧栏项。
    const navigate = (target: SectionId | DomainId): void => {
      const legacy = legacyTarget(target)
      const isDomain = domains.some(item => item.id === target)
      const section = legacy ? legacy.section : isDomain ? firstSection(target as DomainId) : target as SectionId
      const domain = domainDefinition(legacy ? legacy.domain : isDomain ? target as DomainId : domainOf(section).id)
      store.setSection(section)
      scoped.layout.selectPanel(domain.key as PanelKey)
    }
    const agentServices = { workspaces: scoped.workspaces, sessions: scoped.sessions, uiWorkspace: scoped.uiWorkspace }
    // 需求文档 01 建议「工作驾驶舱」是左侧第一个入口；内置「插件」「自动化任务」分别占 order 0 与 10，
    // 因此驾驶舱用负 order 排到它们之前，其余工作台域仍排在平台入口之后。
    const sidebarOrder = (id: DomainId, index: number): number => (id === 'cockpit' ? -10 : 60 + index)
    domains.forEach((domain, index) => {
      scoped.slots.inject('sidebar.panellist', () => scoped.slots.register({ name: 'sidebar.panellist', id: domain.key, label: domain.label, order: sidebarOrder(domain.id, index) }, ({ size }: { size: number }) => React.createElement(domain.icon, { size, strokeWidth: 1.65 })))
      scoped.slots.inject('main', () => scoped.slots.register({ name: 'main', key: domain.key }, () => React.createElement(Workbench, { store, domain: domain.id, navigate, form, agentServices })))
    })
    // 旧 main key 仍可解析到对应域与子页，保存的链接不会失效；不新增侧栏入口。
    legacyPanels.forEach(legacy => {
      scoped.slots.inject('main', () => scoped.slots.register({ name: 'main', key: legacy.key }, () => React.createElement(Workbench, { store, domain: legacy.domain, section: legacy.section, navigate, form, agentServices })))
    })
    scoped.slots.inject('settings.section', () => scoped.slots.register({ name: 'settings.section', id: 'dev-workbench', label: '开发工作台', order: 60 }, () => React.createElement(Settings, { form, api })))
  })
}
