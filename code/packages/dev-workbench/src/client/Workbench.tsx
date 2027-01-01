import { createPortal } from 'react-dom'
import type { WorkbenchRail } from './WorkbenchModeShell.js'
import { Workflow } from 'lucide-react'
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Check, ChevronDown, ChevronRight, FolderInput, Plus, RefreshCw, Settings2, TriangleAlert, X } from 'lucide-react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentContext, AgentServices } from './agent.js'
import type { WorkbenchStore } from './store.js'
import { FirstRunSetup, firstRunSetupSeen, type WorkbenchConfig } from './modules/ConnectionSettings.js'
import { RuntimeSetup } from './modules/RuntimeSetup.js'
import { domainDefinition, firstSection, needsEnvironment, needsProject, navigationTabTarget, resolveSectionId, scenarioNavigationView, primarySectionTarget, sectionDefinition, sectionIcons, type DomainId, type SectionId } from './navigation.js'
import { ProjectModal, Projects } from './Projects.js'
import { AgentTask } from './modules/AgentTask.js'
import { AgentRecords } from './modules/AgentRecords.js'
import { Cockpit, ProjectOverview } from './modules/Cockpit.js'
import { EnvironmentGateDialog } from './modules/EnvironmentHealth.js'
import { GitEnvironment } from './modules/GitEnvironment.js'
import { ProjectAssets } from './modules/ProjectAssets.js'
import { ProjectConfig } from './modules/ProjectConfig.js'
import { ProjectFiles } from './modules/ProjectFiles.js'
import { ProjectLifecycle } from './modules/ProjectLifecycle.js'
import { WorkEntry } from './modules/WorkEntry.js'
import { Extensions } from './modules/Extensions.js'
import { TeamPolicy } from './modules/TeamPolicy.js'
import { splitAssetErrors } from './asset-diagnostics.js'
import { TopWorkSearch } from './TopWorkSearch.js'
import { openWorkDetail } from './modules/Home.js'
import { AgentCenterHome } from './modules/agentCenter/AgentCenterHome.js'
import { WorkCenter } from './WorkCenter.js'
import { ProjectWorks } from './modules/ProjectWorks.js'
import { Empty, ErrorBoundary, Hint, Loading, Status, type ModuleProps } from './ui.js'
import { scenarioRegistry } from '../scenarios/builtins.js'
import { scenarioPage } from '../scenarios/client/index.js'
import { useScenarioPreferences } from '../scenarios/client/useScenarioPreferences.js'
import { ScenarioSelector, ScenarioVisibilityPreferences } from '../scenarios/client/controls.js'
import { ScenarioCompositionContext, useScenarioComposition } from '../scenarios/client/useScenarioComposition.js'
import { ScenarioLaunchPanel } from '../scenarios/client/launch.js'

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
const sections: Partial<Record<SectionId, (props: ModuleProps) => React.ReactElement>> = {
  cockpit: props => <Cockpit {...props} />,
  'work-center': props => <WorkCenter api={props.store.api} services={props.services} />,
  'git-env': props => <GitEnvironment {...props} />,
  'agent-center': props => <AgentCenterHome {...props} />,
  projects: props => <ProjectOverview {...props} />,
  overview: props => <ProjectLifecycle {...props} />,
  assets: props => <ProjectAssets {...props} />,
  'project-works': props => <ProjectWorks key={props.state.filters.projectId} services={props.services} api={props.store.api} projectId={props.state.filters.projectId} />,
  files: props => <ProjectFiles {...props} />,
  capabilities: props => <Extensions {...props} />,
  policy: props => <TeamPolicy {...props} />,
  records: props => <AgentRecords {...props} />,
}
/** 页头「刷新」只服务带资产快照的页面；自带刷新动作的页面不再重复给同名按钮。 */
const refreshableSections = new Set<SectionId>(['overview', 'assets', 'project-works', 'files'])
/** 只有这些页面读取资产快照；其余页面不因后台轮询去打 Host。 */
const assetPollingSections = new Set<SectionId>(['overview', 'assets', 'policy'])
export function Workbench({ store, domain, section, openEnvironment, navigate, form, agentServices, immersive, rail }: { immersive?: boolean; rail?: WorkbenchRail; store: WorkbenchStore; domain: DomainId; section?: SectionId; openEnvironment?: boolean; navigate: (target: SectionId | DomainId) => void; form: ConfigForm<WorkbenchConfig>; agentServices: AgentServices }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const activeDomain = domainDefinition(domain)
  const navId = useId()
  const [navigationCompact, setNavigationCompact] = useState(() => { try { return globalThis.localStorage?.getItem('dsh.workbench.navigation.compact.v1') === 'true' } catch { return false } })
  useEffect(() => { try { globalThis.localStorage?.setItem('dsh.workbench.navigation.compact.v1', String(navigationCompact)) } catch { /* optional preference */ } }, [navigationCompact])
  const [pinned, setPinned] = useState<SectionId | undefined>(section ? resolveSectionId(section) : undefined)
  const activeSection = pinned ?? resolveSectionId(state.sections[activeDomain.id])
  const assetReadErrors = activeSection === 'projects' ? splitAssetErrors(state.assets?.errors ?? []).readErrors : []
  // 工作空间这类带分组的域先按分区导航，分区内再列页面；其他域直接列页面。
  const workspaceRoot = state.workspace?.workspaceRoot ?? ''
  const scenarioProjectId = state.filters.projectId
  const selectedScenario = store.scenarioFocus(workspaceRoot, scenarioProjectId)
  const setSelectedScenario = (id: string): void => store.setScenarioFocus(workspaceRoot, scenarioProjectId, id)
  const openScenarioSettings = () => {
    store.setViewFilter('team-scene-settings', { query: 'open' })
    navigate('policy')
  }
  const composition = useScenarioComposition(store.api, workspaceRoot, scenarioProjectId,
    !!workspaceRoot && !!state.workspace?.configured && (!state.runtime || state.runtime.state === 'ready'))
  // Earlier Hosts expose the established pages without a composition endpoint.
  const personal = useScenarioPreferences(workspaceRoot, scenarioProjectId)
  const visibleIds = React.useMemo(() => (store.api.getScenarioComposition ? composition.view?.enabled ?? [] : scenarioRegistry.list().map(item => item.id)).filter(id => personal.preferences.enabled.includes(id)), [store.api, composition.view, personal.preferences.enabled])
  const navigationView = React.useMemo(() => scenarioNavigationView(activeDomain, activeSection, selectedScenario, visibleIds), [activeDomain, activeSection, selectedScenario, visibleIds])
  const { scenario, blockedScenario, visibleSections, groups, grouped, activeGroup, groupSections } = navigationView
  const loadingScenarioGate = !!blockedScenario && composition.available && !composition.view && !composition.error
  const personalRecoveryTarget = store.viewFilter('scenario-visibility-settings').query
  const openPersonalScenarioSettings = () => {
    if (!blockedScenario) return
    store.setViewFilter('scenario-visibility-settings', { query: blockedScenario.id })
    navigate('config')
  }
  const consumePersonalScenarioSettings = useCallback(() => store.setViewFilter('scenario-visibility-settings', { query: '' }), [store])
  const openProjectScenario = async (id: string, projectId: string) => {
    const definition = scenarioRegistry.get(id)
    if (!definition) return false
    if (projectId !== store.getSnapshot().filters.projectId) await store.selectProject(projectId)
    const current = store.getSnapshot()
    if (current.workspace?.workspaceRoot !== workspaceRoot || current.project?.project.id !== projectId) return false
    store.setScenarioFocus(workspaceRoot, projectId, id)
    store.setSection(resolveSectionId(definition.entry))
    return true
  }
  // Deep links exit the focused view; a hidden scenario has an explicit recovery screen.
  useEffect(() => {
    const visibilityReady = !store.api.getScenarioComposition || (!!composition.view && composition.phase === 'idle' && !composition.error)
    if (selectedScenario && visibilityReady && !scenario && activeDomain.id === 'workspace') store.setScenarioFocus(workspaceRoot, scenarioProjectId, '')
  }, [selectedScenario, scenario, activeDomain.id, workspaceRoot, scenarioProjectId, composition.view, composition.phase, composition.error, store])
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
    setAgent({ workspaceRoot: state.workspace.workspaceRoot, projectId: state.filters.projectId, projectPath: state.project.project.path, projectRoot: state.project.project.projectRoot, env: needsEnvironment(activeSection) ? state.filters.env : '', ...context, scenarioId: scenarioRegistry.ownerOf(activeSection)?.id })
  }
  const clearWorkOpenTarget = useCallback(() => store.setViewFilter('work-center', { query: '', module: '' }), [store])
  const dismissNotice = useCallback(() => store.dismissNotice(), [store])
  const props: ModuleProps = { store, state, navigate, onAgent, services: agentServices }
  const pageContribution = scenarioPage(activeSection)
  const Module = pageContribution?.render ?? sections[activeSection]
  const connected = !!state.workspace?.configured
  // 首次打开且工作区尚未配置时直接弹窗索取路径；Git 管理就是给新机器自查用的，不能被首次配置弹窗挡住。
  const showFirstRun = activeSection !== 'git-env' && !!state.workspace && !state.workspace.configured && !firstRunDone
  // Runtime 未就绪时自动展示准备/失败面板；设置与 Git 环境不依赖 Python，仍可进入。
  const runtimeBlocked = !!state.runtime && state.runtime.state !== 'ready' && activeSection !== 'config' && activeSection !== 'git-env'
  // 项目选择器跟随子页：工作空间的项目分区、Agent 团队与项目专业页需要项目上下文；我的工作、执行记录不需要。
  const showProject = needsProject(activeSection) && !!state.workspace?.projects.length
  // 项目专业页才用“当前还没有项目”替代整页；`policy` 已是工作区级团队画布，项目选择器只出现在规则视图内。
  const requiresProject = needsProject(activeSection)
  // Agent 在独立会话里写资产，页面收不到事件；可见时定期重读，避免落盘成功后仍显示 0 条。
  // 只轮询读取资产快照的页面：文件、配置、执行记录等页面不需要后台重读。
  const projectId = state.project?.project.id
  const assetsProjectId = state.assets?.projectId
  const pollsAssets = !blockedScenario && (pageContribution?.assetPolling ?? assetPollingSections.has(activeSection))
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
  const domainTabs = grouped ? [] : visibleSections.filter(item => !item.hidden)
  const archive = !!activeDomain.sections.find(item => item.id === activeSection)?.hidden
  // 停在档案页时页签仍高亮它所属的分区，否则整条页签会看起来没有选中项；旧域名深链没有页签时退回当前页。
  const activeTab = domainTabs.some(item => item.id === activeSection) ? activeSection : (domainTabs[0]?.id ?? activeSection)
  // 档案页不在页签里，必须能一键回到上一级；其余页面由侧栏与页签表达位置，不再需要返回按钮。
  const showBack = archive
  // 「刷新」是页级动作：只有带资产快照的页面需要它，自带刷新动作的页面不再重复。
  const showRefresh = !blockedScenario && (pageContribution?.refreshable ?? refreshableSections.has(activeSection))
  // 待我决定、Agent Center 与团队画布都是工作区级页面：切换当前项目不重建它们自身的视图状态，故 key 只随工作区变化。
  const workspaceOnlyPanel = activeSection === 'cockpit' || activeSection === 'agent-center' || activeSection === 'policy' || activeSection === 'work-center'
  const panelKey = workspaceOnlyPanel ? `${activeSection}:${state.workspace?.workspaceRoot}` : `${activeSection}:${state.workspace?.workspaceRoot}:${state.filters.projectId}:${state.contextGeneration}`
  // FB-20261031-044：页头刷新的加载态不能只靠 disabled——要有 aria-busy 与文案变化，读屏才能知道正在刷新。
  const refreshing = state.loading.includes('refresh') || state.loading.includes('workspace') || state.loading.includes('project-mutation')
  // 一级页签：带分组的域列分区，其他域列页面；单页域没有页签，标题已经说明当前位置。
  const primaryTabs: readonly { id: string; label: string }[] = groups && grouped
    ? groups.map(group => ({ id: group.id, label: group.label }))
    : domainTabs.map(item => ({ id: item.id, label: item.label }))
  const activePrimary = blockedScenario ? undefined : grouped ? activeGroup : activeTab
  const primaryTabStop = primaryTabs.find(item => item.id === activePrimary)?.id ?? primaryTabs[0]?.id
  const sectionTabs = grouped && !blockedScenario ? groupSections : []
  const canCompact = primaryTabs.length > 1 || sectionTabs.length > 1
  const showNavRow = primaryTabs.length > 1 || (navigationCompact && sectionTabs.length > 1)
  const showSectionTabs = sectionTabs.length > 1 && !navigationCompact
  const selectPrimary = (id: string): void => {
    const target = primarySectionTarget(navigationView, activeSection, id)
    if (target) store.setSection(target)
    else if (id === activePrimary) pageScroll.current?.scrollTo({ top: 0 })
  }
  const pendingTabFocus = useRef<{ label: string | null | undefined; id: string } | undefined>(undefined)
  const onNavigationTabKey = <T extends { readonly id: string },>(
    event: React.KeyboardEvent<HTMLButtonElement>,
    tabs: readonly T[],
    focusedId: string,
    select: (id: T['id']) => void,
  ): void => {
    const target = navigationTabTarget(tabs, focusedId, event.key)
    if (!target) return
    event.preventDefault()
    pendingTabFocus.current = { label: event.currentTarget.closest('[role="tablist"]')?.getAttribute('aria-label'), id: target.id }
    select(target.id)
  }
  useLayoutEffect(() => {
    const pending = pendingTabFocus.current
    if (!pending) return
    pendingTabFocus.current = undefined
    const list = Array.from(pageScroll.current?.querySelectorAll('[role="tablist"]') ?? []).find(node => node.getAttribute('aria-label') === pending.label)
    Array.from(list?.querySelectorAll<HTMLButtonElement>('button[role="tab"][aria-selected="true"]') ?? []).find(button => button.dataset.twbTab === pending.id)?.focus()
  }, [activeSection, activePrimary])
  useLayoutEffect(() => {
    const page = pageScroll.current
    if (!page || navigationCompact) return
    const reveal = () => {
      for (const strip of Array.from(page.querySelectorAll<HTMLElement>('.twb-nav-scroll, .twb-section-tabs'))) {
        const active = strip.querySelector<HTMLElement>('[data-twb-tab][aria-selected=true]')
        if (!active || strip.scrollWidth <= strip.clientWidth) continue
        const area = strip.getBoundingClientRect()
        const item = active.getBoundingClientRect()
        if (item.left < area.left) strip.scrollLeft -= area.left - item.left + 8
        else if (item.right > area.right) strip.scrollLeft += item.right - area.right + 8
      }
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(page)
    return () => observer.disconnect()
  }, [activeSection, activePrimary, navigationCompact, showNavRow, showSectionTabs])
  const sectionTabStop = sectionTabs.find(item => item.id === activeSection)?.id ?? sectionTabs[0]?.id
  const showTestEnvironment = !blockedScenario && !!state.project && needsEnvironment(activeSection)
  const railNavigation = Boolean(immersive && rail)
  const workspacePageHeading = immersive && domain === 'workspace'
  const inlineWorkspaceTabs = !railNavigation && workspacePageHeading && showNavRow && (activeSection === 'projects' || Boolean(scenario))
  const projectInHeader = workspacePageHeading && showProject && !rail?.progress
  const contextVisible = (showProject && !projectInHeader && !(workspacePageHeading && rail?.progress)) || showTestEnvironment
  // 二级页签条只在有内容时渲染：分区内多个页面、档案页页名，或项目/环境上下文。
  const showSectionBar = (!railNavigation && showSectionTabs) || (archive && !workspacePageHeading && !railNavigation) || contextVisible
  const group = groups?.find(item => item.id === activeGroup)
  const groupStart = groupSections[0]?.id
  const domainStart = firstSection(activeDomain.id)
  const breadcrumb = <nav className="twb-breadcrumb" aria-label="当前位置">
    <span>开发工作台</span><span aria-hidden> / </span>
    {domainStart === activeSection ? <span>{activeDomain.label}</span> : <button type="button" className="twb-link" onClick={() => navigate(domainStart)}>{activeDomain.label}</button>}
    {group && group.label !== definition.label && <><span aria-hidden> / </span>{groupStart && groupStart !== activeSection ? <button type="button" className="twb-link" onClick={() => store.setSection(groupStart)}>{group.label}</button> : <span>{group.label}</span>}</>}
    <span aria-hidden> / </span><strong aria-current={blockedScenario ? undefined : 'page'}>{definition.label}</strong>
    {canCompact && <button className="twb-nav-density" type="button" aria-expanded={!navigationCompact} aria-controls={navId} onClick={() => setNavigationCompact(value => !value)}>{navigationCompact ? '展开导航' : '收起导航'}</button>}
  </nav>
  const primaryNavigation = showNavRow && navigationCompact ? <nav id={navId} className="twb-primary-nav twb-nav-compact" aria-label="页面导航">
    {primaryTabs.length > 1 && <label><span>{grouped ? '分区' : '页面'}</span><select aria-label={grouped ? '选择分区' : '选择页面'} value={activePrimary ?? ''} onChange={event => selectPrimary(event.target.value)}>{!activePrimary && <option value="" disabled>选择可用分区</option>}{primaryTabs.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
    {sectionTabs.length > 1 && <label><span>页面</span><select aria-label="选择分区页面" value={activeSection} onChange={event => store.setSection(event.target.value as SectionId)}>{sectionTabs.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
  </nav> : showNavRow ? <nav id={navId} className="twb-primary-nav" aria-label="页面导航">
      <div className="twb-nav-scroll">
        <div className="twb-nav-tabs" role="tablist" aria-label={grouped ? '工作空间分区' : `${activeDomain.label}页面`}>
          {primaryTabs.map(item => <button key={item.id} type="button" role="tab" data-twb-primary-tab={item.id} data-twb-tab={item.id} tabIndex={primaryTabStop === item.id ? 0 : -1} aria-selected={activePrimary === item.id} aria-current={activePrimary === item.id ? 'page' : undefined} onKeyDown={event => onNavigationTabKey(event, primaryTabs, item.id, selectPrimary)} onClick={() => selectPrimary(item.id)}>{item.label}</button>)}
        </div>
      </div>
    </nav> : null
  const desktopWorkspace = !!(railNavigation && domain === 'workspace' && rail?.progress)
  const goToSection = useCallback((id:SectionId)=>store.setSection(id), [store])
  const prototypeRail = desktopWorkspace && rail?.mount ? createPortal(<WorkspaceRail store={store} state={state} rail={rail} visibleIds={visibleIds} activeSection={activeSection} go={goToSection}/>,rail.mount) : railNavigation && rail?.mount ? createPortal(<div className="twb-prototype-nav" aria-label={grouped ? '工作空间分区' : `${activeDomain.label}页面`}>
    {primaryTabs.map(item => {
      const pages = grouped ? visibleSections.filter(page => page.group === item.id && !page.hidden) : []
      const expanded = grouped && activePrimary === item.id && pages.length > 1
      const isActive = activePrimary === item.id
      const target = grouped ? pages[0]?.id : item.id as SectionId
      const ItemIcon = target ? sectionIcons[target] : undefined
      return <div className="twb-rail-group" key={item.id}>
        <button type="button" data-twb-primary-tab={item.id} data-twb-tab={item.id} data-active={isActive ? 'true' : 'false'} aria-expanded={pages.length > 1 ? expanded : undefined} aria-current={isActive && pages.length <= 1 ? 'page' : undefined} onClick={() => { selectPrimary(item.id); if (pages.length <= 1) rail.closeMenu() }}>{ItemIcon && <ItemIcon size={16} aria-hidden />}<span>{item.label}</span>{pages.length > 1 && (expanded ? <ChevronDown className="twb-rail-chevron" size={14} aria-hidden /> : <ChevronRight className="twb-rail-chevron" size={14} aria-hidden />)}</button>
        {expanded && <div className="twb-prototype-subnav" aria-label={`${item.label}页面`}>{pages.map(page => <button key={page.id} type="button" data-twb-rail-leaf={page.id} data-twb-tab={page.id} aria-current={activeSection === page.id ? 'page' : undefined} onClick={() => { store.setSection(page.id); rail.closeMenu() }}>{page.label}</button>)}</div>}
      </div>
    })}
  </div>, rail.mount) : null
  return <ScenarioCompositionContext.Provider value={{
    workspaceRoot,
    projectId: scenarioProjectId,
    enabled: composition.phase === 'idle' && !composition.error ? composition.view?.enabled ?? [] : [],
  }}><div className="twb-viewport"><main ref={pageScroll} data-twb-section={activeSection} className="twb twb-page"><div className="twb-shell">
    {prototypeRail}
    {!railNavigation && breadcrumb}
    {/* 页头两簇：左簇只有标题与说明提示（说明不再内联），右簇只放就地动作。 */}
    <header className={inlineWorkspaceTabs ? "twb-header twb-workspace-page-header twb-inline-workspace-tabs" : workspacePageHeading ? "twb-header twb-workspace-page-header" : "twb-header"}>
      {inlineWorkspaceTabs ? <><h1 className="twb-overview-sr-title">{definition.label}</h1>{primaryNavigation}</> : <div className="twb-header-lead">
        <div className="twb-header-title">{!railNavigation && <div className="twb-logo-mark"><Icon size={21} /></div>}<h1>{railNavigation || workspacePageHeading ? definition.label : scenario?.label ?? activeDomain.label}</h1><Hint text={railNavigation || workspacePageHeading ? definition.description : scenario?.description ?? activeDomain.description} /></div>
      </div>}
      <div className="twb-header-actions">
        {activeDomain.id !== 'settings' && <TopWorkSearch api={store.api} projects={state.workspace?.projects} projectId={state.workspace?.projects.some(row => row.id === scenarioProjectId) ? scenarioProjectId : ''} projectName={state.workspace?.projects.find(row => row.id === scenarioProjectId)?.name ?? ''} onOpenWork={id => openWorkDetail(store, navigate, id)} />}
        {projectInHeader && <div className="twb-page-project-context"><Projects store={store} state={state} services={agentServices} navigate={navigate} /></div>}
        {activeDomain.id === 'workspace' && <ScenarioSelector visibleIds={visibleIds} selected={scenario?.id ?? ''} onSelect={id => {
          setSelectedScenario(id)
          const next = scenarioRegistry.get(id)
          if (next && visibleIds.includes(id)) store.setSection(resolveSectionId(next.entry))
        }} />}
        {showBack && <button aria-label="返回项目总览" onClick={() => navigate('projects')}><ArrowLeft size={14} />返回项目总览</button>}
        {showRefresh && <button aria-busy={refreshing || undefined} disabled={refreshing} onClick={() => { void store.refresh() }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />{refreshing ? '正在刷新…' : '刷新'}</button>}
      </div>
    </header>
    {!railNavigation && !inlineWorkspaceTabs && primaryNavigation}
    {showSectionBar && <div className="twb-section-bar">
      {!railNavigation && showSectionTabs && <div className="twb-section-tabs" role="tablist" aria-label="当前分区页面">
        {sectionTabs.map(item => <button key={item.id} type="button" role="tab" data-twb-tab={item.id} tabIndex={sectionTabStop === item.id ? 0 : -1} aria-selected={activeSection === item.id} onKeyDown={event => onNavigationTabKey(event, sectionTabs, item.id, id => store.setSection(id))} onClick={() => store.setSection(item.id)}>{item.label}</button>)}
      </div>}
      {archive && !workspacePageHeading && <div className="twb-section-title"><span className="twb-section-label">{definition.label}</span><Hint text={definition.description} /></div>}
      {contextVisible && <div className="twb-section-meta">
        {showProject && !projectInHeader && <Projects store={store} state={state} services={agentServices} navigate={navigate} />}
        {showTestEnvironment && <label className="twb-environment-select"><span>当前环境</span><select aria-label="当前测试环境" value={state.filters.env} disabled={state.loading.includes('start')} onChange={event => store.updateFilters({ env: event.target.value })}>
          {!state.project?.environments.length && <option value="">未配置环境</option>}{state.project?.environments.map(env => <option key={env.id} value={env.id}>{env.id}</option>)}
        </select></label>}
        {grouped && activeGroup === 'testing' && <button className="twb-nav-end" disabled={!state.project} onClick={() => navigate('environments')}><Settings2 size={15} />环境管理</button>}
      </div>}
    </div>}
    {state.error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{state.error}</span><button aria-label="关闭错误" onClick={() => store.clearError()}><X size={14} /></button></div>}
    <EnvironmentGateDialog key={JSON.stringify([state.filters.projectId, state.environmentBlock?.env, state.environmentBlock?.envRevision, state.environmentBlock?.checkedAt])} store={store} state={state} navigate={navigate} />
    {state.notice && <Toast text={state.notice} tone={state.noticeTone} onDismiss={dismissNotice} />}{state.hostTask && (state.hostTask.projectId !== state.filters.projectId || state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot) && <div className="twb-notice twb-host-task"><span>另一个项目正在运行：{state.workspace?.projects.find(item => item.id === state.hostTask?.projectId)?.name || state.hostTask.projectId} · <Status value={state.hostTask.status} /></span><div><button disabled={state.hostTask.workspaceRoot !== state.workspace?.workspaceRoot || !state.workspace?.projects.some(item => item.id === state.hostTask?.projectId)} onClick={() => { void store.selectProject(state.hostTask!.projectId).then(() => navigate('execution')) }}>查看运行</button><button className="twb-danger" disabled={state.loading.includes('stop')} onClick={() => { void store.stop(state.hostTask!.taskId) }}>停止运行</button></div></div>}
    {scenario && !blockedScenario && composition.view && !composition.error && composition.phase === 'idle' && !runtimeBlocked && connected && state.project && !state.loading.includes('project') && <ErrorBoundary key={'scenario-launch:' + scenario.id + ':' + workspaceRoot + ':' + state.contextGeneration} title={scenario.label}><ScenarioLaunchPanel scenario={scenario} {...props} /></ErrorBoundary>}
    <ErrorBoundary key={panelKey} title={definition.label}>{loadingScenarioGate && connected && !runtimeBlocked ? <Loading label="正在读取项目场景组合…" /> : blockedScenario && connected && !runtimeBlocked && state.project ? <section className="twb-card"><Empty title={`${blockedScenario.label}场景暂不可用`} action={<><button onClick={openScenarioSettings}>配置场景组合</button><button onClick={openPersonalScenarioSettings}>个人显示偏好</button><button onClick={() => navigate('projects')}>返回项目总览</button></>}><p>{composition.error || (!composition.view ? '请先读取项目的场景组合。' : composition.view.enabled.includes(blockedScenario.id) ? '个人显示偏好隐藏了此场景，可在工作台配置恢复显示。' : '当前场景组合未启用此场景。')}</p></Empty></section> : runtimeBlocked ? <RuntimeSetup status={state.runtime} onRetry={() => store.retryRuntime()} /> : activeSection === 'work-center' ? <WorkCenter workspaceRoot={workspaceRoot} api={store.api} services={agentServices} projects={state.workspace?.projects ?? []} initialWorkId={store.viewFilter('work-center').query} initialPlanTarget={store.viewFilter('work-center').module} onInitialWorkOpened={clearWorkOpenTarget} /> : activeSection === 'git-env' ? <GitEnvironment {...props} /> : state.loading.includes('workspace') ? <Loading label="正在读取项目数据…" /> : activeSection === 'config' ? <ProjectConfig {...props} form={form} scenarioSettings={<><ScenarioVisibilityPreferences {...personal} revealScenario={personalRecoveryTarget} onRevealHandled={consumePersonalScenarioSettings} /><section className="twb-card"><div className="twb-section-head"><h2>场景组合</h2><button type="button" onClick={openScenarioSettings}>配置场景组合</button></div></section></>} /> : !state.workspace ? <section className="twb-card"><Empty title="工作区数据尚未读取" action={<button className="twb-primary" disabled={state.loading.includes('workspace')} onClick={() => { void store.loadWorkspace(true) }}><RefreshCw size={14} />重新读取</button>}><p>{state.error || '工作区配置尚未读取或读取失败；重新读取不会写入任何数据。若目录确实未配置，请到「工作台配置」选择项目数据目录。'}</p></Empty><div className="twb-empty-actions"><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : !connected ? <section className="twb-card"><Empty title="尚未配置项目数据"><p>请先选择项目数据目录，Python Runtime 会自动准备。</p><p>{state.workspace?.message}</p></Empty><div className="twb-empty-actions"><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => navigate('config')}><Settings2 size={14} />去配置</button></div></section> : requiresProject && state.loading.includes('project') ? <Loading label="正在读取项目…" /> : requiresProject && !state.project ? <section className="twb-card"><Empty title="当前还没有项目" action={<><button className="twb-primary" onClick={() => store.openProjectInit()}><Plus size={14} />初始化第一个项目</button><button onClick={() => store.openProjectAttach()}><FolderInput size={14} />接入已有项目</button></>}><p>新建或接入项目后，即可开始管理文档、需求、测试和开发任务。</p></Empty></section> : activeSection === 'home' ? <WorkEntry key={panelKey} {...props} composition={composition} onOpenScenario={openProjectScenario} /> : immersive && activeSection === 'projects' ? <ProjectOverview key={panelKey} {...props} singleProject releaseEnabled={visibleIds.includes('release')} openGoal={rail?.openGoal} testing={visibleIds.includes('testing')} /> : Module ? <Module key={panelKey} {...props} /> : <Empty title="页面暂不可用" />}</ErrorBoundary>
    {state.projectDialog && <ProjectModal key={`project-dialog:${state.projectDialog.mode}`} store={store} state={state} services={agentServices} dialog={state.projectDialog} busy={state.loading.includes('project-mutation')} />}
    {showFirstRun && <FirstRunSetup form={form} resolvedRoot={state.workspace?.workspaceRoot} probe={command => store.probeExecutable(command)} runtime={state.runtime} onRetryRuntime={() => { void store.retryRuntime() }} onDone={saved => { setFirstRunDone(true); if (saved) void store.ensureWorkspaceManifest() }} />}
    {!!assetReadErrors.length && <div className="twb-alert" role="alert"><strong>部分项目资产无法读取</strong>{assetReadErrors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {activeSection === 'projects' && !!state.assets?.warnings.length && !state.cockpit?.projects.some(project => project.id === state.filters.projectId) && <details className="twb-asset-warnings"><summary>当前项目数据提示 ({state.assets.warnings.length})</summary>{state.assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    {agent && <ErrorBoundary key={`agent-task:${agentSequence.current}`} title="Agent 任务" onClose={() => setAgent(undefined)}><AgentTask context={agent} services={agentServices} onClose={() => setAgent(current => current === agent ? undefined : current)} onAccepted={() => { if (store.getSnapshot().contextGeneration === state.contextGeneration) store.notify('已打开主控 Agent 会话。') }} /></ErrorBoundary>}
  </div></main></div></ScenarioCompositionContext.Provider>
}


type WorkspaceRailProps = Pick<ModuleProps, 'store'|'state'> & {
  rail: WorkbenchRail
  visibleIds: readonly string[]
  activeSection?: SectionId
  inProgress?: boolean
  go: (id:SectionId)=>void
}
const WorkspaceRail = React.memo(function WorkspaceRail({store,state,rail,visibleIds,activeSection,inProgress,go}:WorkspaceRailProps) {
  const projectScope = state.viewFilters?.['project-scope']?.query
  const openWorkspacePage = (section: SectionId, all=false) => {
    store.setViewFilter('project-scope',{query:all?'all':''})
    store.setScenarioFocus(state.workspace?.workspaceRoot ?? '',state.filters.projectId,'')
    go(section)
    rail?.closeMenu()
  }
  const workspaceRail = () => {
    const available = scenarioNavigationView(domainDefinition('workspace'),activeSection ?? 'projects','',visibleIds).visibleSections
    const professional = [
      ['testing','测试专项'], ['version','版本计划'], ['requirements','需求与问题'],
      ['development','研发与交付'], ['documents','文档与资料'], ['git','Git 环境'],
    ] as const
    const link = (id:SectionId,label:string,active=activeSection===id,tab:string=id) => {
      const Glyph = sectionIcons[id]
      return <button key={id} type="button" data-active={active} data-twb-rail-leaf={['cockpit','work-center','home'].includes(id)?id:undefined} data-twb-primary-tab={tab} data-twb-tab={tab}
        aria-current={active?'page':undefined} onClick={()=>openWorkspacePage(id)}>
        {Glyph && <Glyph size={16} aria-hidden/>}<span>{label}</span>
      </button>
    }
    return <div className="twb-prototype-nav twb-v11-nav" aria-label="工作空间分区">
      <div className="v11-project-picker">
        <select aria-label="切换当前项目" value={state.filters.projectId || ''} onChange={event=>{
          const id=event.target.value
          if(!id) return
          const origin=store.getSnapshot().workspace?.workspaceRoot
          void store.selectProject(id).then(()=>{
            const next=store.getSnapshot()
            if(next.workspace?.workspaceRoot===origin && next.filters.projectId===id && next.project?.project.id===id) openWorkspacePage('projects')
          })
        }}>
          <option value="" disabled>选择项目</option>
          {state.workspace?.projects.map(row=><option key={row.id} value={row.id}>{row.name||row.id}</option>)}
        </select>
        <div><button type="button" onClick={()=>openWorkspacePage('projects',true)}>全部项目</button>
        <button type="button" onClick={()=>{if(!activeSection) go('projects')
          rail.closeMenu()
          store.openProjectAttach()}}>＋ 接入项目</button></div>
      </div>
      <span className="twb-mode-nav-caption">工作区</span>
      <div className="twb-rail-group">
        {link('projects','项目总览',activeSection==='projects' && projectScope!=='all','overview')}
        {link('cockpit','待我决定',activeSection==='cockpit','mine')}
        <button type="button" data-active={inProgress} aria-current={inProgress?'page':undefined} onClick={rail.progress}><Workflow size={16} aria-hidden/>推进画布</button>
        {link('work-center','全部工作')}
      </div>
      <span className="twb-mode-nav-caption">专业工作</span>
      {professional.map(([groupId,label])=>{
        const pages=available.filter(page=>page.group===groupId && !page.hidden)
        if(!pages.length) return null
        const active=pages.some(page=>page.id===activeSection)
        return <div className="twb-rail-group" key={groupId}>
          {link(pages[0].id,label,active,groupId)}
          {active && pages.length>1 && <div className="twb-prototype-subnav">{pages.map(page=>
            <button key={page.id} type="button" data-twb-rail-leaf={page.id} aria-current={activeSection===page.id?'page':undefined} onClick={()=>openWorkspacePage(page.id)}>{page.label}</button>)}</div>}
        </div>
      })}
      <div className="twb-rail-group">{link('home','发起目标')}</div>
    </div>
  }
  return workspaceRail()
}, (a,b) => a.store===b.store && a.rail===b.rail && a.go===b.go &&
  a.activeSection===b.activeSection && a.inProgress===b.inProgress &&
  a.state.workspace===b.state.workspace && a.state.filters.projectId===b.state.filters.projectId &&
  a.state.viewFilters?.['project-scope']?.query===b.state.viewFilters?.['project-scope']?.query &&
  a.visibleIds.length===b.visibleIds.length && a.visibleIds.every((id,i)=>id===b.visibleIds[i]))

/** Keep project navigation available when the native progress slot owns the centre. */
export function LinkedWorkspaceRail(props:Pick<WorkspaceRailProps,'store'|'go'|'inProgress'|'rail'>) {
  const {store}=props
  const state=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getSnapshot)
  const root=state.workspace?.workspaceRoot ?? ''
  const id=state.filters.projectId
  const composition=useScenarioComposition(store.api, root, id, !!root && !!state.workspace?.configured && (!state.runtime || state.runtime.state==='ready'))
  const personal=useScenarioPreferences(root,id)
  const visibleIds=(store.api.getScenarioComposition ? composition.view?.enabled ?? [] : scenarioRegistry.list().map(item=>item.id))
    .filter(key=>personal.preferences.enabled.includes(key))
  return <WorkspaceRail {...props} state={state} visibleIds={visibleIds}/>
}
