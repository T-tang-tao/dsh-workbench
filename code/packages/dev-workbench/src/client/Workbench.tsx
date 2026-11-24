import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Check, FolderInput, Plus, RefreshCw, Settings2, TriangleAlert, X } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentContext, AgentServices } from './agent.js'
import type { WorkbenchStore } from './store.js'
import { FirstRunSetup, firstRunSetupSeen, type WorkbenchConfig } from './modules/ConnectionSettings.js'
import { domainDefinition, firstGroupSection, needsEnvironment, needsProject, projectGroups, sectionDefinition, type DomainId, type ProjectGroupId, type SectionId } from './navigation.js'
import { ProjectModal, Projects } from './Projects.js'
import { AgentTask } from './modules/AgentTask.js'
import { AgentRecords } from './modules/AgentRecords.js'
import { Analysis } from './modules/Analysis.js'
import { Automation } from './modules/Automation.js'
import { Cases } from './modules/Cases.js'
import { Cockpit, ProjectOverview } from './modules/Cockpit.js'
import { Changes } from './modules/Changes.js'
import { Defects } from './modules/Defects.js'
import { DevTasks } from './modules/DevTasks.js'
import { EnvironmentManager } from './modules/EnvironmentManager.js'
import { Execution } from './modules/Execution.js'
import { Feedback } from './modules/Feedback.js'
import { ProductDocs } from './modules/ProductDocs.js'
import { ProjectAssets } from './modules/ProjectAssets.js'
import { ProjectConfig } from './modules/ProjectConfig.js'
import { ProjectFiles } from './modules/ProjectFiles.js'
import { ProjectLifecycle } from './modules/ProjectLifecycle.js'
import { Home } from './modules/Home.js'
import { CapabilityCenter } from './modules/CapabilityCenter.js'
import { TeamPolicy } from './modules/TeamPolicy.js'
import { FleetBoard } from './modules/FleetBoard.js'
import { RunCenterPage } from './modules/RunCenterPage.js'
import { ProjectWork } from './modules/ProjectWork.js'
import { WorkCenter } from './WorkCenter.js'
import { ProjectWorks } from './modules/ProjectWorks.js'
import { Proposals } from './modules/Proposals.js'
import { Reports } from './modules/Reports.js'
import { Requirements } from './modules/Requirements.js'
import { UiDesignAssets } from './modules/UiDesignAssets.js'
import { Empty, ErrorBoundary, Hint, Loading, Status, type ModuleProps } from './ui.js'

/** 成功/警告提示自动收起：提示只是瞬时反馈，长期停留会挡住页面底部；用户也可手动关闭。 */
export const NOTICE_TIMEOUT_MS = 6000
function Toast({ text, tone, onDismiss }: { text: string; tone: 'success' | 'warning'; onDismiss: () => void }) {
  useEffect(() => { const timer = window.setTimeout(onDismiss, NOTICE_TIMEOUT_MS); return () => window.clearTimeout(timer) }, [text, tone, onDismiss])
  return <div className={tone === 'warning' ? 'twb-toast twb-toast-warning' : 'twb-toast'} role="status">
    {tone === 'warning' ? <TriangleAlert size={15} /> : <Check size={15} />}
    <span>{text}</span>
    <button type="button" className="twb-toast-close" aria-label="关闭提示" onClick={onDismiss}><X size={14} /></button>
  </div>
}

/** 子页内容组件。 */
const sections: Record<SectionId, (props: ModuleProps) => React.ReactElement> = {
  home: props => <Home {...props} />,
  cockpit: props => <Cockpit {...props} />,
  capabilities: props => <CapabilityCenter {...props} />,
  policy: props => <TeamPolicy {...props} />,
  'fleet-board': props => <FleetBoard {...props} />,
  'run-center': props => <RunCenterPage {...props} />,
  migration: () => <section className="twb-card"><h2>迁移与对账</h2><p className="twb-muted">迁移与对账页面正在接入；当前可用「工作台配置 → 项目配置」中的项目目录迁移与差异预览。</p></section>,
  preferences: () => <section className="twb-card"><h2>界面偏好</h2><p className="twb-muted">专业台偏好页面正在接入。</p></section>,
  config: () => <section className="twb-card"><h2>项目配置</h2><p className="twb-muted">请使用「工作台配置」入口打开项目配置。</p></section>,
  'work-center': props => <WorkCenter api={props.store.api} />, 
  projects: props => <ProjectOverview {...props} />,
  overview: props => <ProjectLifecycle {...props} />,
  assets: props => <ProjectAssets {...props} />,
  work: props => <ProjectWork {...props} />,
  'project-works': props => <ProjectWorks api={props.store.api} projectId={props.state.filters.projectId} />,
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
  'ui-design-assets': props => <UiDesignAssets {...props} />,
  changes: props => <Changes {...props} />,
  records: props => <AgentRecords {...props} />,
}
/** 页头「刷新」只服务带资产快照的页面；自带刷新动作的页面不再重复给同名按钮。 */
const refreshableSections = new Set<SectionId>(['overview', 'assets', 'work', 'project-works', 'requirements', 'docs', 'files', 'feedback', 'proposals', 'tasks', 'ui-design-assets', 'cases', 'automation', 'execution', 'analysis', 'defects', 'changes'])
export function Workbench({ store, domain, section, openEnvironment, navigate, form, agentServices }: { store: WorkbenchStore; domain: DomainId; section?: SectionId; openEnvironment?: boolean; navigate: (target: SectionId | DomainId) => void; form: ConfigForm<WorkbenchConfig>; agentServices: AgentServices }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const activeDomain = domainDefinition(domain)
  // 旧域名深链（cockpit/requirements/testing/delivery/agents/config）先映射到当前域的代表子页，
  // 否则 state.sections 只按当前域名取值，旧链接会落到 undefined 页面。
  const legacySection: Partial<Record<string, SectionId>> = { cockpit: 'cockpit', requirements: 'requirements', testing: 'cases', delivery: 'changes', agents: 'records', config: 'config', 'work-center': 'work-center', plan: 'proposals' }
  const [pinned, setPinned] = useState<SectionId | undefined>(section ?? legacySection[String(domain)])
  const activeSection = pinned ?? state.sections[activeDomain.id]
  const isProjectSpace = activeDomain.id === 'projects'
  const activeGroup: ProjectGroupId | undefined = isProjectSpace ? (sectionDefinition(activeSection).group || 'overview') : undefined
  const groupSections = isProjectSpace && activeGroup ? activeDomain.sections.filter(item => item.group === activeGroup && !item.hidden) : []
  const definition = sectionDefinition(activeSection)
  const Icon = activeDomain.icon
  const [agent, setAgent] = useState<AgentContext>()
  const agentSequence = useRef(0)
  const [environmentOpen, setEnvironmentOpen] = useState(!!openEnvironment)
  const [firstRunDone, setFirstRunDone] = useState(() => firstRunSetupSeen())
  // 将外部导航目标同步到当前域选中的子页。
  useLayoutEffect(() => {
    if (!pinned) return
    if (store.getSnapshot().sections[activeDomain.id] !== pinned) store.setSection(pinned)
    setPinned(undefined)
  }, [store, activeDomain.id, pinned])
  useLayoutEffect(() => { if (openEnvironment) setEnvironmentOpen(true) }, [openEnvironment])
  const pageScroll = useRef<HTMLElement>(null)
  useLayoutEffect(() => { if (pageScroll.current) pageScroll.current.scrollTop = 0 }, [activeDomain.id, activeSection])
  // 换域/换子页时清掉上一页留下的错误条：它属于上一个页面的动作，
  // 跟着用户一起换页会让人以为当前页也出错了。
  const routeKey = `${activeDomain.id}:${activeSection}`
  const lastRouteKey = useRef('')
  useLayoutEffect(() => {
    // 首帧同样清：跨域导航会重新挂载 Workbench，若首帧跳过清理，上一个页面的错误条会跟着用户进新页。
    if (lastRouteKey.current !== routeKey) store.clearError()
    lastRouteKey.current = routeKey
  }, [store, routeKey])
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
  const clearWorkOpenTarget = useCallback(() => store.setViewFilter('work-center', { query: '' }), [store])
  const dismissNotice = useCallback(() => store.dismissNotice(), [store])
  const props: ModuleProps = { store, state, navigate, onAgent, services: agentServices }
  const Module = sections[activeSection as Exclude<SectionId, 'config'>]
  const connected = !!state.workspace?.configured
  // 首次打开且工作区尚未配置时直接弹窗索取路径，不让用户先去空状态页找入口。
  const showFirstRun = !!state.workspace && !state.workspace.configured && !firstRunDone
  // 项目选择器跟随子页：驾驶舱、项目总览、项目配置、Agent 执行记录没有单项目上下文。
  const showProject = needsProject(activeSection)
  // Agent 在独立会话里写资产，页面收不到事件；可见时定期重读，避免落盘成功后仍显示 0 条。
  const projectId = state.project?.project.id
  useEffect(() => {
    if (!connected || !projectId) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (store.getSnapshot().loading.includes('assets')) return
      void store.loadAssets(true)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [store, connected, projectId])
  // 页签行只列可直达的入口：项目空间列分区，其他域列页面；单页域不渲染空页签行。
  const domainTabs = activeDomain.sections.filter(item => !item.hidden && (!isProjectSpace || !item.group))
  const archive = !!activeDomain.sections.find(item => item.id === activeSection)?.hidden
  // 停在档案页时页签仍高亮它所属的分区，否则整条页签会看起来没有选中项；旧域名深链没有页签时退回当前页。
  const activeTab = domainTabs.some(item => item.id === activeSection) ? activeSection : (domainTabs[0]?.id ?? activeSection)
  // 档案页不在页签里，必须能一键回到上一级；其余页面由侧栏与页签表达位置，不再需要返回按钮。
  const showBack = archive
  // 「刷新」是页级动作：只有带资产快照的页面需要它，自带刷新动作的页面不再重复。
  const showRefresh = refreshableSections.has(activeSection)
  // 工作驾驶舱是工作区级页面，切换总览范围会改当前项目，但它自身的视图状态（范围）不能被重建，故 key 不带项目与上下文代次。
  const panelKey = activeSection === 'cockpit' ? `cockpit:${state.workspace?.workspaceRoot}` : `${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`
  // FB-20261031-044：页头刷新的加载态不能只靠 disabled——要有 aria-busy 与文案变化，读屏才能知道正在刷新。
  const refreshing = state.loading.includes('refresh') || state.loading.includes('workspace') || state.loading.includes('project-mutation')
  // 一级页签：项目空间列分区，其他域列页面；单页域没有页签，标题已经说明当前位置。
  const primaryTabs: readonly { id: string; label: string }[] = isProjectSpace
    ? projectGroups.map(group => ({ id: group.id, label: group.label }))
    : domainTabs.map(item => ({ id: item.id, label: item.label }))
  const activePrimary = isProjectSpace ? (activeGroup || 'overview') : activeTab
  const showNavRow = primaryTabs.length > 1
  const sectionTabs = isProjectSpace ? groupSections : []
  const showSectionTabs = isProjectSpace && sectionTabs.length > 1
  const selectPrimary = (id: string): void => {
    if (isProjectSpace) {
      // 分区页签落到该分区第一个可见页；重复点击当前分区回到分区首页。
      if (id === activePrimary) { pageScroll.current?.scrollTo({ top: 0 }); return }
      const first = firstGroupSection(id as ProjectGroupId)
      if (first) store.setSection(first)
      return
    }
    if (id === activeSection) { pageScroll.current?.scrollTo({ top: 0 }); return }
    store.setSection(id as SectionId)
  }
  const focusPrimaryTab = (id: string): void => { window.requestAnimationFrame(() => { document.querySelector<HTMLElement>(`[data-twb-primary-tab="${id}"]`)?.focus() }) }
  const onPrimaryTabKey = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    const index = primaryTabs.findIndex(item => item.id === activePrimary)
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const target = offset ? primaryTabs[((Math.max(index, 0) + offset) + primaryTabs.length) % primaryTabs.length] : event.key === 'Home' ? primaryTabs[0] : event.key === 'End' ? primaryTabs[primaryTabs.length - 1] : undefined
    if (!target) return
    event.preventDefault()
    if (target.id !== activePrimary) selectPrimary(target.id)
    focusPrimaryTab(target.id)
  }
  const contextVisible = showProject || needsEnvironment(activeSection)
  // 二级页签条只在有内容时渲染：分区内多个页面、档案页页名，或项目/环境上下文。
  const showSectionBar = showSectionTabs || archive || contextVisible
  return <div className="twb-viewport"><main ref={pageScroll} className="twb twb-page"><div className="twb-shell">
    {/* 页头两簇：左簇只有标题与说明提示（说明不再内联），右簇只放就地动作。 */}
    <header className="twb-header">
      <div className="twb-header-lead">
        <div className="twb-header-title"><div className="twb-logo-mark"><Icon size={21} /></div><h1>{activeDomain.label}</h1><Hint text={activeDomain.description} /></div>
      </div>
      <div className="twb-header-actions">
        {showBack && <button aria-label="返回项目总览" onClick={() => navigate('projects')}><ArrowLeft size={14} />返回项目总览</button>}
        {showRefresh && <button aria-busy={refreshing || undefined} disabled={refreshing} onClick={() => { void store.refresh() }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />{refreshing ? '正在刷新…' : '刷新'}</button>}
      </div>
    </header>
    {showNavRow && <nav className="twb-primary-nav" aria-label="页面导航">
      <div className="twb-nav-scroll">
        <div className="twb-nav-tabs" role="tablist" aria-label={isProjectSpace ? '项目分区' : `${activeDomain.label}页面`}>
          {primaryTabs.map(item => <button key={item.id} type="button" role="tab" data-twb-primary-tab={item.id} tabIndex={activePrimary === item.id ? 0 : -1} aria-selected={activePrimary === item.id} aria-current={activePrimary === item.id ? 'page' : undefined} onKeyDown={onPrimaryTabKey} onClick={() => selectPrimary(item.id)}>{item.label}</button>)}
        </div>
      </div>
    </nav>}
    {showSectionBar && <div className="twb-section-bar">
      {showSectionTabs && <div className="twb-section-tabs" role="tablist" aria-label="当前项目分区页面">
        {sectionTabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={activeSection === item.id} onClick={() => store.setSection(item.id)}>{item.label}</button>)}
      </div>}
      {archive && <div className="twb-section-title"><span className="twb-section-label">{definition.label}</span><Hint text={definition.description} /></div>}
      {contextVisible && <div className="twb-section-meta">
        {showProject && <Projects store={store} state={state} services={agentServices} navigate={navigate} />}
        {needsEnvironment(activeSection) && <label className="twb-environment-select"><span>当前环境</span><select aria-label="当前测试环境" value={state.filters.env} disabled={!state.project || state.loading.includes('start')} onChange={event => store.updateFilters({ env: event.target.value })}>
          {!state.project?.environments.length && <option value="">未配置环境</option>}{state.project?.environments.map(env => <option key={env.id} value={env.id}>{env.id}</option>)}
        </select></label>}
        {isProjectSpace && activeGroup === 'testing' && <button className="twb-nav-end" disabled={!state.project} onClick={() => setEnvironmentOpen(true)}><Settings2 size={15} />环境管理</button>}
      </div>}
    </div>}
    {state.error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{state.error}</span><button aria-label="关闭错误" onClick={() => store.clearError()}><X size={14} /></button></div>}
    {state.notice && <Toast text={state.notice} tone={state.noticeTone} onDismiss={dismissNotice} />}{state.hostTask && (state.hostTask.projectId !== state.filters.projectId || state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot) && <div className="twb-notice twb-host-task"><span>另一个项目正在运行：{state.workspace?.projects.find(item => item.id === state.hostTask?.projectId)?.name || state.hostTask.projectId} · <Status value={state.hostTask.status} /></span><div><button disabled={state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot || !state.workspace?.projects.some(item => item.id === state.hostTask?.projectId)} onClick={() => { void store.selectProject(state.hostTask!.projectId).then(() => navigate('execution')) }}>查看运行</button><button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(state.hostTask!.taskId) }}>停止运行</button></div></div>}
    <ErrorBoundary key={panelKey} title={definition.label}>{activeSection === 'work-center' ? <WorkCenter api={store.api} projects={state.workspace?.projects ?? []} initialWorkId={store.viewFilter('work-center').query} onInitialWorkOpened={clearWorkOpenTarget} /> : state.loading.includes('workspace') ? <Loading label="正在读取项目数据…" /> : activeSection === 'config' ? <ProjectConfig {...props} form={form} /> : !state.workspace ? <section className="twb-card"><Empty title="工作区数据尚未读取" action={<button className="twb-primary" disabled={state.loading.includes('workspace')} onClick={() => { void store.loadWorkspace(true) }}><RefreshCw size={14} />重新读取</button>}><p>{state.error || '工作区配置尚未读取或读取失败；重新读取不会写入任何数据。若目录确实未配置，请到「工作台配置」选择项目数据目录。'}</p></Empty><div className="twb-empty-actions"><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : !connected ? <section className="twb-card"><Empty title="尚未配置项目数据"><p>请先选择项目数据目录并检查 Python 解释器。</p><p>{state.workspace?.message}</p></Empty><div className="twb-empty-actions"><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : activeSection === 'cockpit' ? <Cockpit {...props} /> : activeSection === 'capabilities' || activeSection === 'policy' || activeSection === 'fleet-board' ? <Module key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} {...props} /> : state.loading.includes('project') ? <Loading label="正在读取项目…" /> : state.project ? <Module key={`${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} {...props} /> : <section className="twb-card"><Empty title="当前还没有项目" action={<><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => store.openProjectAttach()}><FolderInput size={14} />接入已有项目</button></>}><p>新建或接入项目后，即可开始管理文档、需求、测试和开发任务。</p></Empty></section>}</ErrorBoundary>
    {state.projectDialog && <ProjectModal key={`project-dialog:${state.projectDialog.mode}`} store={store} state={state} services={agentServices} dialog={state.projectDialog} busy={state.loading.includes('project-mutation')} />}
    {showFirstRun && <FirstRunSetup form={form} resolvedRoot={state.workspace?.workspaceRoot} probe={command => store.probeExecutable(command)} onDone={saved => { setFirstRunDone(true); if (saved) void store.ensureWorkspaceManifest() }} />}
    {environmentOpen && state.project && <ErrorBoundary key={`environment:${state.workspace?.workspaceRoot}:${state.filters.projectId}`} title="环境管理" onClose={() => setEnvironmentOpen(false)}><EnvironmentManager {...props} onClose={() => setEnvironmentOpen(false)} /></ErrorBoundary>}
    {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分数据无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!state.assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据读取提示 ({state.assets.warnings.length})</summary>{state.assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {agent && <ErrorBoundary key={`agent-task:${agentSequence.current}`} title="Agent 任务" onClose={() => setAgent(undefined)}><AgentTask context={agent} services={agentServices} onClose={() => setAgent(current => current === agent ? undefined : current)} onAccepted={() => { if (store.getSnapshot().contextGeneration === state.contextGeneration) store.notify('已打开主控 Agent 会话。') }} /></ErrorBoundary>}
  </div></main></div>
}
