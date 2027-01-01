import React, { useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Menu, X, PanelsTopLeft, Workflow, Bot, Settings2 } from 'lucide-react'
import type { DomainId } from './navigation.js'
import type { createWorkbenchMode, WorkbenchModeRoute } from './workbenchMode.js'

export const workbenchModePanel = 'dev-workbench-mode'
export type WorkbenchRail = { mount: HTMLDivElement | null; closeMenu: () => void; progress?: () => void; openGoal?: (projectId:string, workId:string) => void }
const icons = { workspace: PanelsTopLeft, progress: Workflow, agents: Bot, settings: Settings2 }
const links = [
  ['workspace', '工作空间'], ['progress', '项目推进'], ['agents', 'Agent 中心'], ['settings', '工作台配置'],
] as const satisfies readonly (readonly [WorkbenchModeRoute, string])[]

export function WorkbenchModeShell({ mode, exit, renderDomain, renderProgress, renderProjectInit, renderWorkspaceRail }: {
  mode: ReturnType<typeof createWorkbenchMode>
  exit: () => void
  renderDomain: (domain: DomainId, rail: WorkbenchRail) => React.ReactNode
  renderProgress: () => React.ReactNode
  renderProjectInit?: () => React.ReactNode
  renderWorkspaceRail?: (rail: WorkbenchRail, inProgress: boolean) => React.ReactNode
}) {
  const route = useSyncExternalStore(mode.subscribe, mode.route, mode.route)
  const activeNav = route === 'project-init' ? 'progress' : route
  const [workspaceMount, setWorkspaceMount] = useState<HTMLDivElement | null>(null)
  const [agentsMount, setAgentsMount] = useState<HTMLDivElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = () => setMenuOpen(false)
  const rail = { mount: route === 'workspace' ? workspaceMount : route === 'agents' ? agentsMount : null, closeMenu, progress: () => { mode.enter('progress'); closeMenu() } }
  return <div className="twb-mode twb-mode-prototype" aria-label="开发工作台" data-menu-open={menuOpen ? 'true' : 'false'}>
    <header className="twb-mode-mobile-head"><button className="twb-mode-menu-toggle" type="button" aria-label={menuOpen ? '关闭工作台导航' : '打开工作台导航'} aria-expanded={menuOpen} aria-controls="twb-mode-rail" onClick={() => setMenuOpen(open => !open)}>{menuOpen ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}<span>工作台</span></button><button type="button" className="twb-mode-mobile-return" onClick={exit}>返回原生界面</button></header>
    <div className="twb-mode-layout">
      <aside id="twb-mode-rail" className="twb-mode-rail" aria-label="工作台导航栏">
        <div className="twb-mode-brand"><span aria-hidden>D</span><strong>DSH Workbench</strong></div>
        <nav aria-label="工作台导航" className="twb-mode-links">
          {route !== 'workspace' && renderWorkspaceRail?.(rail,route==='progress')}
          {links.map(([key, label]) => {
          const Icon = icons[key]
          const expandable = key === 'workspace' || key === 'agents'
          const active = key === activeNav
          return <React.Fragment key={key}>{key === 'agents' && <span className="twb-mode-nav-caption">管理</span>}
            <button className="twb-mode-root-link" data-route={key} type="button" data-active={active ? 'true' : 'false'} aria-expanded={expandable ? active : undefined} aria-current={active && !expandable ? 'page' : undefined} onClick={() => { mode.enter(key); if (!expandable) closeMenu() }}><Icon size={16} aria-hidden />{label}</button>
            {key === 'workspace' && <div className="twb-mode-rail-slot" ref={setWorkspaceMount} hidden={!active} />}
            {key === 'agents' && <div className="twb-mode-rail-slot" ref={setAgentsMount} hidden={!active} />}
          </React.Fragment>
        })}</nav>
        <button className="twb-mode-return" type="button" onClick={exit}><ArrowLeft size={16} aria-hidden /> 返回原生界面</button>
      </aside>
      {menuOpen && <button type="button" className="twb-mode-menu-scrim" aria-label="关闭导航菜单" onClick={closeMenu} />}
      <div className="twb-mode-body">
        {route === 'project-init' ? renderProjectInit?.() : route === 'progress' ? renderProgress() : renderDomain(route,rail)}
      </div>
    </div>
  </div>
}
