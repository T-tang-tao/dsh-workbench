import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Bot, Check, Plus, RefreshCw, Settings2, X } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentContext, AgentServices } from './agent.js'
import type { WorkbenchStore } from './store.js'
import type { WorkbenchConfig } from './modules/ConnectionSettings.js'
import { domainDefinition, needsEnvironment, needsProject, sectionDefinition, type DomainId, type SectionId } from './navigation.js'
import { Projects } from './Projects.js'
import { AgentTask } from './modules/AgentTask.js'
import { AgentRecords } from './modules/AgentRecords.js'
import { Analysis } from './modules/Analysis.js'
import { Automation } from './modules/Automation.js'
import { Cases } from './modules/Cases.js'
import { Cockpit } from './modules/Cockpit.js'
import { Changes } from './modules/Changes.js'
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

/** 子页内容组件。 */
const sections: Record<Exclude<SectionId, 'config'>, (props: ModuleProps) => React.ReactElement> = {
  cockpit: props => <Cockpit {...props} />,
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
  // 外部导航带入的子页先固定一次，再同步到当前域。
  const [pinned, setPinned] = useState(section)
  const activeSection = pinned ?? state.sections[domain]
  const activeDomain = domainDefinition(domain)
  const definition = sectionDefinition(activeSection)
  const Icon = activeDomain.icon
  const [agent, setAgent] = useState<AgentContext>()
  const agentSequence = useRef(0)
  const [environmentOpen, setEnvironmentOpen] = useState(!!openEnvironment)
  // 将外部导航目标同步到当前域选中的子页。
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
    if (!state.workspace?.configured || !state.project) { store.fail('请先配置项目数据目录并选择项目，再准备 Agent 任务。'); return }
    agentSequence.current += 1
    setAgent({ workspaceRoot: state.workspace.workspaceRoot, projectId: state.filters.projectId, projectPath: state.project.project.path, projectRoot: state.project.project.projectRoot, env: needsEnvironment(activeSection) ? state.filters.env : '', ...context })
  }
  const props: ModuleProps = { store, state, navigate, onAgent, services: agentServices }
  const Module = sections[activeSection as Exclude<SectionId, 'config'>]
  const connected = !!state.workspace?.configured
  // 项目选择器跟随子页：驾驶舱、项目配置、Agent 执行记录没有单项目上下文。
  const showProject = needsProject(activeSection)
  // 单页域没有子导航时不渲染空导航条。
  const showNavigation = showProject || activeDomain.sections.length > 1
  // 工作驾驶舱是工作区级页面，切换总览范围会改当前项目，但它自身的视图状态（范围）不能被重建，故 key 不带项目与上下文代次。
  const panelKey = activeSection === 'cockpit' ? `cockpit:${state.workspace?.workspaceRoot}` : `${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`
  return <div className="twb-viewport"><main ref={pageScroll} className="twb twb-page"><div className="twb-shell">
    <header className="twb-header"><div className="twb-header-title"><div className="twb-logo-mark"><Icon size={21} /></div><div><h1>{definition.label}</h1><p>{definition.description}</p></div></div>{activeSection !== 'config' && <div className="twb-header-actions"><button disabled={state.loading.includes('refresh') || state.loading.includes('workspace') || state.loading.includes('project-mutation')} onClick={() => { void store.refresh() }}><RefreshCw size={14} className={state.loading.includes('refresh') ? 'twb-spin' : ''} />刷新</button></div>}<div className="twb-header-actions"><button aria-current={activeSection === 'agents' ? 'page' : undefined} onClick={() => navigate('agents')}><Bot size={14} />Agent 执行记录</button><button aria-current={activeSection === 'config' ? 'page' : undefined} onClick={() => navigate('config')}><Settings2 size={14} />项目配置</button></div></header>
    {showNavigation && <nav className="twb-content-nav" aria-label="项目与模块导航">
      {activeDomain.sections.length > 1 && <div className="twb-domain-tabs" role="tablist" aria-label={`${activeDomain.label}页面`}>{activeDomain.sections.map(item => <button key={item.id} role="tab" aria-selected={activeSection === item.id} aria-current={activeSection === item.id ? 'page' : undefined} onClick={() => { if (activeSection === item.id) { pageScroll.current?.scrollTo({ top: 0 }); return } store.setSection(item.id) }}>{item.label}</button>)}</div>}
      {(showProject || needsEnvironment(activeSection)) && <div className="twb-nav-context">
        {showProject && <Projects store={store} state={state} services={agentServices} navigate={navigate} />}
        {needsEnvironment(activeSection) && <label className="twb-environment-select"><span>当前环境</span><select aria-label="当前测试环境" value={state.filters.env} disabled={!state.project || state.loading.includes('start')} onChange={event => store.updateFilters({ env: event.target.value })}>
          {!state.project?.environments.length && <option value="">未配置环境</option>}{state.project?.environments.map(env => <option key={env.id} value={env.id}>{env.id}</option>)}
        </select></label>}
        {domain === 'testing' && <button className="twb-nav-end" disabled={!state.project} onClick={() => setEnvironmentOpen(true)}><Settings2 size={15} />环境管理</button>}
      </div>}
    </nav>}
    {state.error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{state.error}</span><button aria-label="关闭错误" onClick={() => store.clearError()}><X size={14} /></button></div>}
    {state.notice && <div className="twb-notice" role="status"><Check size={15} /><span>{state.notice}</span></div>}    {state.hostTask && (state.hostTask.projectId !== state.filters.projectId || state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot) && <div className="twb-notice twb-host-task"><span>另一个项目正在运行：{state.workspace?.projects.find(item => item.id === state.hostTask?.projectId)?.name || state.hostTask.projectId} · <Status value={state.hostTask.status} /></span><div><button disabled={state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot || !state.workspace?.projects.some(item => item.id === state.hostTask?.projectId)} onClick={() => { void store.selectProject(state.hostTask!.projectId).then(() => navigate('execution')) }}>查看运行</button><button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(state.hostTask!.taskId) }}>停止运行</button></div></div>}
    <ErrorBoundary key={panelKey} title={definition.label}>{!state.workspace && state.loading.includes('workspace') ? <Loading label="正在读取项目数据…" /> : activeSection === 'config' ? <ProjectConfig {...props} form={form} /> : !connected ? <section className="twb-card"><Empty title="尚未配置项目数据"><p>请先选择项目数据目录并检查 Python 解释器。</p><p>{state.workspace?.message}</p></Empty><div className="twb-empty-actions"><button className="twb-primary" onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : activeSection === 'cockpit' ? <Cockpit {...props} /> : state.loading.includes('project') ? <Loading label="正在读取项目…" /> : state.project ? <Module key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} {...props} /> : <section className="twb-card"><Empty title="当前还没有项目" action={<button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button>}><p>新建或接入项目后，即可开始管理文档、需求、测试和开发任务。</p></Empty></section>}</ErrorBoundary>
    {environmentOpen && state.project && <ErrorBoundary key={`environment:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} title="环境管理" onClose={() => setEnvironmentOpen(false)}><EnvironmentManager {...props} onClose={() => setEnvironmentOpen(false)} /></ErrorBoundary>}
    {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分数据无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!state.assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据读取提示 ({state.assets.warnings.length})</summary>{state.assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {agent && <ErrorBoundary key={`agent-task:${agentSequence.current}`} title="Agent 任务" onClose={() => setAgent(undefined)}><AgentTask context={agent} services={agentServices} onClose={() => setAgent(current => current === agent ? undefined : current)} onAccepted={() => { if (store.getSnapshot().contextGeneration === state.contextGeneration) store.notify('已交给 Agent。') }} /></ErrorBoundary>}
  </div></main></div>
}
