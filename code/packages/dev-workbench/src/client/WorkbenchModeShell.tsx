import React, { useSyncExternalStore } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { DomainId } from './navigation.js'
import type { createWorkbenchMode, WorkbenchModeRoute } from './workbenchMode.js'

export const workbenchModePanel = 'dev-workbench-mode'
const links = [
  ['workspace', '工作空间'], ['progress', '项目推进'], ['agents', 'Agent 中心'], ['settings', '工作台配置'],
] as const satisfies readonly (readonly [WorkbenchModeRoute, string])[]

export function WorkbenchModeShell({ mode, exit, renderDomain, renderProgress, renderProjectInit }: {
  mode: ReturnType<typeof createWorkbenchMode>
  exit: () => void
  renderDomain: (domain: DomainId) => React.ReactNode
  renderProgress: () => React.ReactNode
  renderProjectInit?: () => React.ReactNode
}) {
  const route = useSyncExternalStore(mode.subscribe, mode.route, mode.route)
  const activeNav = route === 'project-init' ? 'progress' : route
  return <div className="twb-mode" aria-label="开发工作台">
    <header className="twb-mode-head">
      <nav aria-label="工作台导航">{links.map(([key, label]) =>
        <button key={key} type="button" aria-current={key === activeNav ? 'page' : undefined} onClick={() => mode.enter(key)}>{label}</button>,
      )}</nav>
      <button className="twb-mode-return" type="button" onClick={exit}><ArrowLeft size={16} aria-hidden /> 返回原生界面</button>
    </header>
    <div className="twb-mode-body">
      {route === 'project-init' ? renderProjectInit?.() : route === 'progress' ? renderProgress() : renderDomain(route)}
    </div>
  </div>
}
