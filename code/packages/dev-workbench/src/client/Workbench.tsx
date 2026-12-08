import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Check, FolderInput, Plus, RefreshCw, Settings2, TriangleAlert, X } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentContext, AgentServices } from './agent.js'
import type { WorkbenchStore } from './store.js'
import { FirstRunSetup, firstRunSetupSeen, type WorkbenchConfig } from './modules/ConnectionSettings.js'
import { RuntimeSetup } from './modules/RuntimeSetup.js'
import { domainDefinition, firstGroupSection, needsEnvironment, needsProject, resolveSectionId, sectionDefinition, type DomainId, type SectionGroupId, type SectionId } from './navigation.js'
import { ProjectModal, Projects } from './Projects.js'
import { AgentTask } from './modules/AgentTask.js'
import { AgentRecords } from './modules/AgentRecords.js'
import { Analysis } from './modules/Analysis.js'
import { Automation } from './modules/Automation.js'
import { Cases } from './modules/Cases.js'
import { Cockpit, ProjectOverview } from './modules/Cockpit.js'
import { Changes } from './modules/Changes.js'
import { Releases } from './modules/Releases.js'
import { Defects } from './modules/Defects.js'
import { DevTasks } from './modules/DevTasks.js'
import { Environments } from './modules/Environments.js'
import { EnvironmentGateDialog } from './modules/EnvironmentHealth.js'
import { Execution } from './modules/Execution.js'
import { Feedback } from './modules/Feedback.js'
import { GitEnvironment } from './modules/GitEnvironment.js'
import { ProductDocs } from './modules/ProductDocs.js'
import { ProjectAssets } from './modules/ProjectAssets.js'
import { ProjectConfig } from './modules/ProjectConfig.js'
import { ProjectFiles } from './modules/ProjectFiles.js'
import { ProjectLifecycle } from './modules/ProjectLifecycle.js'
import { WorkEntry } from './modules/WorkEntry.js'
import { Extensions } from './modules/Extensions.js'
import { TeamPolicy } from './modules/TeamPolicy.js'
import { AgentCenterHome } from './modules/agentCenter/AgentCenterHome.js'
import { WorkCenter } from './WorkCenter.js'
import { ProjectWorks } from './modules/ProjectWorks.js'
import { Proposals } from './modules/Proposals.js'
import { Reports } from './modules/Reports.js'
import { Requirements } from './modules/Requirements.js'
import { UiDesignAssets } from './modules/UiDesignAssets.js'
import { Empty, ErrorBoundary, Hint, Loading, Status, type ModuleProps } from './ui.js'
import { scenarioRegistry } from '../scenarios/builtins.js'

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
const sections: Record<Exclude<SectionId, 'config'>, (props: ModuleProps) => React.ReactElement> = {
  home: props => <WorkEntry {...props} />,
  cockpit: props => <Cockpit {...props} />,
  'work-center': props => <WorkCenter api={props.store.api} services={props.services} />,
  'git-env': props => <GitEnvironment {...props} />,
  'agent-center': props => <AgentCenterHome {...props} />,
  projects: props => <ProjectOverview {...props} />,
  overview: props => <ProjectLifecycle {...props} />,
  assets: props => <ProjectAssets {...props} />,
  'project-works': props => <ProjectWorks api={props.store.api} projectId={props.state.filters.projectId} />,
  docs: props => <ProductDocs {...props} />,
  requirements: props => <Requirements {...props} />,
  feedback: props => <Feedback {...props} />,
  files: props => <ProjectFiles {...props} />,
  analysis: props => <Analysis {...props} />,
  cases: props => <Cases {...props} />,
  automation: props => <Automation {...props} />,
  environments: props => <Environments {...props} />,
  execution: props => <><Execution {...props} /><Reports {...props} /></>,
  defects: props => <Defects {...props} />,
  proposals: props => <Proposals {...props} />,
  tasks: props => <DevTasks {...props} />,
  'ui-design-assets': props => <UiDesignAssets {...props} />,
  changes: props => <Changes {...props} />,
  releases: props => <Releases {...props} />,
  capabilities: props => <Extensions {...props} />,
  policy: props => <TeamPolicy {...props} />,
  records: props => <AgentRecords {...props} />,
}
/** 页头「刷新」只服务带资产快照的页面；自带刷新动作的页面不再重复给同名按钮。 */
const refreshableSections = new Set<SectionId>(['overview', 'assets', 'project-works', 'requirements', 'docs', 'files', 'feedback', 'proposals', 'tasks', 'ui-design-assets', 'cases', 'automation', 'execution', 'analysis', 'defects', 'changes', 'releases'])
/** 只有这些页面读取资产快照；其余页面不因后台轮询去打 Host。 */
const assetPollingSections = new Set<SectionId>(['overview', 'assets', 'requirements', 'docs', 'feedback', 'defects', 'proposals', 'analysis', 'cases', 'tasks', 'policy'])
export function Workbench({ store, domain, section, openEnvironment, navigate, form, agentServices }: { store: WorkbenchStore; domain: DomainId; section?: SectionId; openEnvironment?: boolean; navigate: (target: SectionId | DomainId) => void; form: ConfigForm<WorkbenchConfig>; agentServices: AgentServices }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const activeDomain = domainDefinition(domain)
  const [pinned, setPinned] = useState<SectionId | undefined>(section ? resolveSectionId(section) : undefined)
  const activeSection = pinned ?? resolveSectionId(state.sections[activeDomain.id])
  // 工作空间这类带分组的域先按分区导航，分区内再列页面；其他域直接列页面。
  const [selectedScenario, setSelectedScenario] = useState('')
  const requestedScenario = activeDomain.id === 'workspace' ? scenarioRegistry.get(selectedScenario) : undefined
  // A legacy/deep link outside the selection stays reachable; it exits the scenario view.
  const scenario = requestedScenario?.pages.includes(activeSection) ? requestedScenario : undefined
  useEffect(() => { if (requestedScenario && !scenario) setSelectedScenario('') }, [requestedScenario, scenario])
  const visibleSections = scenario ? activeDomain.sections.filter(item => scenario.pages.includes(item.id)) : activeDomain.sections
  const groups = scenario ? activeDomain.groups?.filter(group => visibleSections.some(item => item.group === group.id && !item.hidden)) : activeDomain.groups
  const grouped = !!groups?.length
  const activeGroup: SectionGroupId | undefined = grouped ? (sectionDefinition(activeSection).group ?? groups![0].id) : undefined
  const groupSections = activeGroup ? visibleSections.filter(item => item.group === activeGroup && !item.hidden) : []
  const definition = sectionDefinition(activeSection)
  const Icon = activeDomain.icon
  const [agent, setAgent] = useState<AgentContext>()
  const agentSequence = useRef(0)
  const [firstRunDone, setFirstRunDone] = useState(() => firstRunSetupSeen())
  // 将外部导航目标同步到当前域选中的子页。
  useLayoutEffect(() => {
    if (!pinned) return
    if (store.getSnapshot().sections[activeDomain.id] !== pinned) store.setSection(pinned)
    setPinned(undefined)
  }, [store, activeDomain.id, pinned])
  useLayoutEffect(() => { if (openEnvironment) navigate('environments') }, [openEnvironment, navigate])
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
  // 首次打开且工作区尚未配置时直接弹窗索取路径；Git 管理就是给新机器自查用的，不能被首次配置弹窗挡住。
  const showFirstRun = activeSection !== 'git-env' && !!state.workspace && !state.workspace.configured && !firstRunDone
  // Runtime 未就绪时自动展示准备/失败面板；设置与 Git 环境不依赖 Python，仍可进入。
  const runtimeBlocked = !!state.runtime && state.runtime.state !== 'ready' && activeSection !== 'config' && activeSection !== 'git-env'
  // 项目选择器跟随子页：工作空间的项目分区、Agent 团队与项目专业页需要项目上下文；我的工作、执行记录不需要。
  const showProject = needsProject(activeSection)
  // 项目专业页才用“当前还没有项目”替代整页；`policy` 已是工作区级团队画布，项目选择器只出现在规则视图内。
  const requiresProject = needsProject(activeSection)
  // Agent 在独立会话里写资产，页面收不到事件；可见时定期重读，避免落盘成功后仍显示 0 条。
  // 只轮询读取资产快照的页面：文件、配置、执行记录等页面不需要后台重读。
  const projectId = state.project?.project.id
  const assetsProjectId = state.assets?.projectId
  const pollsAssets = assetPollingSections.has(activeSection)
  useEffect(() => {
    if (!connected || !projectId || assetsProjectId !== projectId || !pollsAssets) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (store.getSnapshot().loading.includes('assets')) return
      void store.loadAssets(true, true)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [store, connected, projectId, assetsProjectId, pollsAssets])
  // 页签行只列可直达的入口：带分组的域列分区，其他域列页面；单页域不渲染空页签行。
  const domainTabs = grouped ? [] : activeDomain.sections.filter(item => !item.hidden)
  const archive = !!activeDomain.sections.find(item => item.id === activeSection)?.hidden
  // 停在档案页时页签仍高亮它所属的分区，否则整条页签会看起来没有选中项；旧域名深链没有页签时退回当前页。
  const activeTab = domainTabs.some(item => item.id === activeSection) ? activeSection : (domainTabs[0]?.id ?? activeSection)
  // 档案页不在页签里，必须能一键回到上一级；其余页面由侧栏与页签表达位置，不再需要返回按钮。
  const showBack = archive
  // 「刷新」是页级动作：只有带资产快照的页面需要它，自带刷新动作的页面不再重复。
  const showRefresh = refreshableSections.has(activeSection)
  // 待我决定、Agent Center 与团队画布都是工作区级页面：切换当前项目不重建它们自身的视图状态，故 key 只随工作区变化。
  const workspaceOnlyPanel = activeSection === 'cockpit' || activeSection === 'agent-center' || activeSection === 'policy'
  const panelKey = workspaceOnlyPanel ? `${activeSection}:${state.workspace?.workspaceRoot}` : `${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`
  // FB-20261031-044：页头刷新的加载态不能只靠 disabled——要有 aria-busy 与文案变化，读屏才能知道正在刷新。
  const refreshing = state.loading.includes('refresh') || state.loading.includes('workspace') || state.loading.includes('project-mutation')
  // 一级页签：带分组的域列分区，其他域列页面；单页域没有页签，标题已经说明当前位置。
  const primaryTabs: readonly { id: string; label: string }[] = groups && grouped
    ? groups.map(group => ({ id: group.id, label: group.label }))
    : domainTabs.map(item => ({ id: item.id, label: item.label }))
  const activePrimary = grouped ? (activeGroup as string) : activeTab
  const showNavRow = primaryTabs.length > 1
  const sectionTabs = grouped ? groupSections : []
  const showSectionTabs = sectionTabs.length > 1
  const selectPrimary = (id: string): void => {
    if (grouped) {
      // 分区页签落到该分区第一个可见页；重复点击当前分区回到分区首页。
      if (id === activePrimary) { pageScroll.current?.scrollTo({ top: 0 }); return }
      const first = scenario ? visibleSections.find(item => item.group === id && !item.hidden)?.id : firstGroupSection(id)
      if (first) store.setSection(first)
      return
    }
    if (id === activeSection) { pageScroll.current?.scrollTo({ top: 0 }); return }
    store.setSection(resolveSectionId(id))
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
        {activeDomain.id === 'workspace' && <label className="twb-environment-select"><span>研发场景</span><select aria-label="研发场景" value={scenario?.id ?? ''} onChange={event => {
          const id = event.target.value
          setSelectedScenario(id)
          const next = scenarioRegistry.get(id)
          if (next) store.setSection(resolveSectionId(next.entry))
        }}><option value="">全部场景</option>{scenarioRegistry.list().map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
        {showBack && <button aria-label="返回项目总览" onClick={() => navigate('projects')}><ArrowLeft size={14} />返回项目总览</button>}
        {showRefresh && <button aria-busy={refreshing || undefined} disabled={refreshing} onClick={() => { void store.refresh() }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />{refreshing ? '正在刷新…' : '刷新'}</button>}
      </div>
    </header>
    {showNavRow && <nav className="twb-primary-nav" aria-label="页面导航">
      <div className="twb-nav-scroll">
        <div className="twb-nav-tabs" role="tablist" aria-label={grouped ? '工作空间分区' : `${activeDomain.label}页面`}>
          {primaryTabs.map(item => <button key={item.id} type="button" role="tab" data-twb-primary-tab={item.id} tabIndex={activePrimary === item.id ? 0 : -1} aria-selected={activePrimary === item.id} aria-current={activePrimary === item.id ? 'page' : undefined} onKeyDown={onPrimaryTabKey} onClick={() => selectPrimary(item.id)}>{item.label}</button>)}
        </div>
      </div>
    </nav>}
    {showSectionBar && <div className="twb-section-bar">
      {showSectionTabs && <div className="twb-section-tabs" role="tablist" aria-label="当前分区页面">
        {sectionTabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={activeSection === item.id} onClick={() => store.setSection(item.id)}>{item.label}</button>)}
      </div>}
      {archive && <div className="twb-section-title"><span className="twb-section-label">{definition.label}</span><Hint text={definition.description} /></div>}
      {contextVisible && <div className="twb-section-meta">
        {showProject && <Projects store={store} state={state} services={agentServices} navigate={navigate} />}
        {needsEnvironment(activeSection) && <label className="twb-environment-select"><span>当前环境</span><select aria-label="当前测试环境" value={state.filters.env} disabled={!state.project || state.loading.includes('start')} onChange={event => store.updateFilters({ env: event.target.value })}>
          {!state.project?.environments.length && <option value="">未配置环境</option>}{state.project?.environments.map(env => <option key={env.id} value={env.id}>{env.id}</option>)}
        </select></label>}
        {grouped && activeGroup === 'testing' && <button className="twb-nav-end" disabled={!state.project} onClick={() => navigate('environments')}><Settings2 size={15} />环境管理</button>}
      </div>}
    </div>}
    {state.error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{state.error}</span><button aria-label="关闭错误" onClick={() => store.clearError()}><X size={14} /></button></div>}
    <EnvironmentGateDialog store={store} state={state} navigate={navigate} />
    {state.notice && <Toast text={state.notice} tone={state.noticeTone} onDismiss={dismissNotice} />}{state.hostTask && (state.hostTask.projectId !== state.filters.projectId || state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot) && <div className="twb-notice twb-host-task"><span>另一个项目正在运行：{state.workspace?.projects.find(item => item.id === state.hostTask?.projectId)?.name || state.hostTask.projectId} · <Status value={state.hostTask.status} /></span><div><button disabled={state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot || !state.workspace?.projects.some(item => item.id === state.hostTask?.projectId)} onClick={() => { void store.selectProject(state.hostTask!.projectId).then(() => navigate('execution')) }}>查看运行</button><button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(state.hostTask!.taskId) }}>停止运行</button></div></div>}
    <ErrorBoundary key={panelKey} title={definition.label}>{runtimeBlocked ? <RuntimeSetup status={state.runtime} onRetry={() => store.retryRuntime()} /> : activeSection === 'work-center' ? <WorkCenter api={store.api} services={agentServices} projects={state.workspace?.projects ?? []} initialWorkId={store.viewFilter('work-center').query} onInitialWorkOpened={clearWorkOpenTarget} /> : activeSection === 'git-env' ? <GitEnvironment {...props} /> : state.loading.includes('workspace') ? <Loading label="正在读取项目数据…" /> : activeSection === 'config' ? <ProjectConfig {...props} form={form} /> : !state.workspace ? <section className="twb-card"><Empty title="工作区数据尚未读取" action={<button className="twb-primary" disabled={state.loading.includes('workspace')} onClick={() => { void store.loadWorkspace(true) }}><RefreshCw size={14} />重新读取</button>}><p>{state.error || '工作区配置尚未读取或读取失败；重新读取不会写入任何数据。若目录确实未配置，请到「工作台配置」选择项目数据目录。'}</p></Empty><div className="twb-empty-actions"><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : !connected ? <section className="twb-card"><Empty title="尚未配置项目数据"><p>请先选择项目数据目录，Python Runtime 会自动准备。</p><p>{state.workspace?.message}</p></Empty><div className="twb-empty-actions"><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : requiresProject && state.loading.includes('project') ? <Loading label="正在读取项目…" /> : requiresProject && !state.project ? <section className="twb-card"><Empty title="当前还没有项目" action={<><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => store.openProjectAttach()}><FolderInput size={14} />接入已有项目</button></>}><p>新建或接入项目后，即可开始管理文档、需求、测试和开发任务。</p></Empty></section> : <Module key={panelKey} {...props} />}</ErrorBoundary>
    {state.projectDialog && <ProjectModal key={`project-dialog:${state.projectDialog.mode}`} store={store} state={state} services={agentServices} dialog={state.projectDialog} busy={state.loading.includes('project-mutation')} />}
    {showFirstRun && <FirstRunSetup form={form} resolvedRoot={state.workspace?.workspaceRoot} probe={command => store.probeExecutable(command)} runtime={state.runtime} onRetryRuntime={() => { void store.retryRuntime() }} onDone={saved => { setFirstRunDone(true); if (saved) void store.ensureWorkspaceManifest() }} />}
    {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分数据无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!state.assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据读取提示 ({state.assets.warnings.length})</summary>{state.assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {agent && <ErrorBoundary key={`agent-task:${agentSequence.current}`} title="Agent 任务" onClose={() => setAgent(undefined)}><AgentTask context={agent} services={agentServices} onClose={() => setAgent(current => current === agent ? undefined : current)} onAccepted={() => { if (store.getSnapshot().contextGeneration === state.contextGeneration) store.notify('已打开主控 Agent 会话。') }} /></ErrorBoundary>}
  </div></main></div>
}
