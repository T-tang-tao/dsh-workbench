import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Bot, Check, Plus, RefreshCw, Settings2, X } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentContext, AgentServices } from './agent.js'
import type { WorkbenchStore } from './store.js'
import type { WorkbenchConfig } from './modules/ConnectionSettings.js'
import { domainDefinition, isWorkspaceWide, needsEnvironment, sectionDefinition, type DomainId, type SectionId } from './navigation.js'
import { Projects } from './Projects.js'
import { AgentTask } from './modules/AgentTask.js'
import { AgentRecords } from './modules/AgentRecords.js'
import { Analysis } from './modules/Analysis.js'
import { Automation } from './modules/Automation.js'
import { Cases } from './modules/Cases.js'
import { Cockpit } from './modules/Cockpit.js'
import { Changes } from './modules/Changes.js'
import { Dashboard } from './modules/Dashboard.js'
import { Defects } from './modules/Defects.js'
import { DevTasks } from './modules/DevTasks.js'
import { EnvironmentManager } from './modules/EnvironmentManager.js'
import { Execution } from './modules/Execution.js'
import { Feedback } from './modules/Feedback.js'
import { ProductDocs } from './modules/ProductDocs.js'
import { ProjectConfig } from './modules/ProjectConfig.js'
import { ProjectFiles } from './modules/ProjectFiles.js'
import { Proposals } from './modules/Proposals.js'
import { Reports } from './modules/Reports.js'
import { Requirements } from './modules/Requirements.js'
import { Empty, ErrorBoundary, Loading, Status, type ModuleProps } from './ui.js'

/** 子页 → 内容组件。测试执行页把历史运行与报告证据放在下半区，不再单独占侧栏入口；项目配置需要 form，单独渲染。 */
const sections: Record<Exclude<SectionId, 'config'>, (props: ModuleProps) => React.ReactElement> = {
  cockpit: props => <Cockpit {...props} />,
  overview: props => <Dashboard {...props} />,
  docs: props => <ProductDocs {...props} />,
  requirements: props => <Requirements {...props} />,
  feedback: props => <Feedback {...props} />,
  files: props => <ProjectFiles {...props} />,
  analysis: props => <Analysis {...props} />,
  cases: props => <Cases {...props} />,
  automation: props => <Automation {...props} />,
  execution: props => <><Execution {...props} /><Reports {...props} /></>,
  defects: props => <Defects {...props} />,
  proposals: props => <Proposals {...props} />,
  tasks: props => <DevTasks {...props} />,
  changes: props => <Changes {...props} />,
  agents: props => <AgentRecords {...props} />,
}
export function Workbench({ store, domain, section, openEnvironment, navigate, form, agentServices }: { store: WorkbenchStore; domain: DomainId; section?: SectionId; openEnvironment?: boolean; navigate: (target: SectionId | DomainId) => void; form: ConfigForm<WorkbenchConfig>; agentServices: AgentServices }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  // 旧 main key 带进来的子页先钉住，等提交进 store 后回落到「每域记住最后子页」。
  const [pinned, setPinned] = useState(section)
  const activeSection = pinned ?? state.sections[domain]
  const activeDomain = domainDefinition(domain)
  const definition = sectionDefinition(activeSection)
  const Icon = activeDomain.icon
  const [agent, setAgent] = useState<AgentContext>()
  const agentSequence = useRef(0)
  const [environmentOpen, setEnvironmentOpen] = useState(!!openEnvironment)
  // 旧 main key 直接落到具体子页；侧栏切域只改 store.sections。
  useLayoutEffect(() => {
    if (!pinned) return
    if (store.getSnapshot().sections[domain] !== pinned) store.setSection(pinned)
    setPinned(undefined)
  }, [store, domain, pinned])
  useLayoutEffect(() => { if (openEnvironment) setEnvironmentOpen(true) }, [openEnvironment])
  const pageScroll = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (pageScroll.current) pageScroll.current.scrollTop = 0 }, [domain, activeSection])
  const generation = useRef(state.contextGeneration)
  useLayoutEffect(() => {
    setAgent(undefined)
    if (generation.current !== state.contextGeneration) setEnvironmentOpen(false)
    generation.current = state.contextGeneration
  }, [state.contextGeneration])
  const onAgent: ModuleProps['onAgent'] = context => {
    if (!state.workspace?.configured || !state.project) { store.fail('请先配置工作区并选择项目，再准备 Agent 任务。'); return }
    agentSequence.current += 1
    setAgent({ workspaceRoot: state.workspace.workspaceRoot, projectId: state.filters.projectId, projectPath: state.project.project.path, projectRoot: state.project.project.projectRoot, env: needsEnvironment(activeSection) ? state.filters.env : '', ...context })
  }
  const props: ModuleProps = { store, state, navigate, onAgent, services: agentServices }
  const Module = sections[activeSection as Exclude<SectionId, 'config'>]
  const connected = !!state.workspace?.configured
  // 项目配置是工作区级设置，Agent 执行记录跨项目汇总，两者都不挂项目选择器。
  const showProject = domain === 'project' || domain === 'testing' || domain === 'dev'
  // Agent 执行记录与项目配置是单页域，没有任何导航项：不渲染空导航条，把空间还给内容。
  const showNavigation = showProject || activeDomain.sections.length > 1
  return <div className="twb-viewport"><main ref={pageScroll} className="twb twb-page"><div className="twb-shell">
    <header className="twb-header"><div className="twb-header-title"><div className="twb-logo-mark"><Icon size={23} /></div><div><div className="twb-eyebrow">DEV WORKBENCH · {activeDomain.label}</div><h1>{definition.label}</h1><p>{definition.description}</p></div></div><div className="twb-header-actions">{domain !== 'config' && !isWorkspaceWide(activeSection) && <button disabled={!state.project} onClick={() => onAgent({ objective: `根据 ${definition.label} 当前项目状态推进测试工作`, expected: ['读取真实资产并明确本次目标和变更范围', '执行所需建设、测试或分析，将产物写回外部工作区', '给出证据、结论和待处理事项，未知保持未验证'] })}><Bot size={15} />准备 Agent 任务</button>}<button disabled={state.loading.includes('refresh') || state.loading.includes('workspace') || state.loading.includes('project-mutation')} onClick={() => { void store.refresh() }}><RefreshCw size={14} className={state.loading.includes('refresh') ? 'twb-spin' : ''} />刷新资产</button></div></header>
    {showNavigation && <nav className="twb-content-nav" aria-label="项目与模块导航">
      {activeDomain.sections.length > 1 && <div className="twb-domain-tabs" role="tablist" aria-label={`${activeDomain.label}工作区`}>{activeDomain.sections.map(item => <button key={item.id} role="tab" aria-selected={activeSection === item.id} aria-current={activeSection === item.id ? 'page' : undefined} onClick={() => { if (activeSection === item.id) { pageScroll.current?.scrollTo({ top: 0 }); return } store.setSection(item.id) }}>{item.label}</button>)}</div>}
      {(showProject || needsEnvironment(activeSection)) && <div className="twb-nav-context">
        {showProject && <Projects store={store} state={state} services={agentServices} navigate={navigate} />}
        {needsEnvironment(activeSection) && <label className="twb-environment-select"><span>当前环境</span><select aria-label="当前测试环境" value={state.filters.env} disabled={!state.project || state.loading.includes('start')} onChange={event => store.updateFilters({ env: event.target.value })}>
          {!state.project?.environments.length && <option value="">未配置环境</option>}{state.project?.environments.map(env => <option key={env.id} value={env.id}>{env.id}</option>)}
        </select></label>}
        {domain === 'testing' && <button className="twb-nav-end" disabled={!state.project} onClick={() => setEnvironmentOpen(true)}><Settings2 size={15} />环境管理</button>}
      </div>}
    </nav>}
    {state.error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{state.error}</span><button aria-label="关闭错误" onClick={() => store.clearError()}><X size={14} /></button></div>}
    {state.notice && <div className="twb-notice" role="status"><Check size={15} /><span>{state.notice}</span></div>}
    {state.hostTask && (state.hostTask.projectId !== state.filters.projectId || state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot) && <div className="twb-notice twb-host-task"><span>宿主正在运行 {state.hostTask.projectId} · <Status value={state.hostTask.status} /><small className="twb-source">工作区 · {state.hostTask.workspaceRoot}</small></span><div><button disabled={state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot || !state.workspace?.projects.some(item => item.id === state.hostTask?.projectId)} onClick={() => { void store.selectProject(state.hostTask!.projectId).then(() => navigate('execution')) }}>查看运行</button><button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(state.hostTask!.taskId) }}>停止运行</button></div></div>}
    <ErrorBoundary key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`} title={definition.label}>{!state.workspace && state.loading.includes('workspace') ? <Loading label="正在读取工作区与项目…" /> : activeSection === 'config' ? <ProjectConfig {...props} form={form} /> : !connected ? <section className="twb-card"><Empty title="工作空间尚未配置"><p>请先在「项目配置 → 连接设置」选择资产工作区并检查 Python 解释器；配置完成后再初始化或接入项目。</p><p>{state.workspace?.message}</p></Empty><div className="twb-empty-actions"><button className="twb-primary" onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : activeSection === 'cockpit' ? <Cockpit {...props} /> : activeSection === 'overview' ? <Dashboard {...props} /> : state.loading.includes('project') ? <Loading label="正在读取项目配置，尚未启动 pytest…" /> : state.project ? <Module key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} {...props} /> : <section className="twb-card"><Empty title="当前工作区尚无可用项目" action={<button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button>}><p>从上方「项目管理」选择「新建 / 接入项目」；首次使用也可直接点击「初始化第一个项目」。</p><p>先与 Agent 沟通目标和来源，确认初始化方案后 Host 才会写入文件并登记项目。</p></Empty></section>}</ErrorBoundary>
    {environmentOpen && state.project && <ErrorBoundary key={`environment:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} title="环境管理" onClose={() => setEnvironmentOpen(false)}><EnvironmentManager {...props} onClose={() => setEnvironmentOpen(false)} /></ErrorBoundary>}
    {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分资产无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!state.assets?.warnings.length && <details className="twb-asset-warnings"><summary>资产读取提示 ({state.assets.warnings.length})</summary>{state.assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    <footer className="twb-footer"><span>资产与证据保存在外部工作区</span></footer>
    {agent && <ErrorBoundary key={`agent-task:${agentSequence.current}`} title="Agent 任务" onClose={() => setAgent(undefined)}><AgentTask context={agent} services={agentServices} onClose={() => setAgent(current => current === agent ? undefined : current)} onAccepted={receipt => { if (store.getSnapshot().contextGeneration === state.contextGeneration) store.notify(`Agent 任务已接受（会话 ${receipt.sessionId}）。完成状态与实际产物请在原生对话查看；完成后刷新资产。`) }} /></ErrorBoundary>}
  </div></main></div>
}
