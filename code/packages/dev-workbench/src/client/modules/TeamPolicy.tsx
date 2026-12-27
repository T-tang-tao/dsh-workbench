import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Bot, RefreshCw, Settings2, Wrench } from 'lucide-react'
import { Projects } from '../Projects.js'
import type { ProjectPolicy, PromptStateView, SavePromptsInput } from '../../shared/api.js'
import { PolicyEditor } from '../../superagent/client/PolicyEditor.js'
import { TeamPromptEditor } from '../../superagent/client/TeamPromptEditor.js'
import {
  conventionRows, promptSectionRows, reviewerBindings, teamCounts,
  type AgentCenterTeam,
} from '../agentCenter.js'
import { Badge, Card, Empty, Hint, Loading, type ModuleProps } from '../ui.js'
import { AgentProfile } from './agentCenter/AgentProfile.js'
import { ProjectScenarioTeam } from './agentCenter/ProjectScenarioTeam.js'
import { TeamCanvas } from './agentCenter/TeamCanvas.js'
import { teamCanvasView, type TeamMemberView } from './agentCenter/teamCanvasView.js'

/**
 * Agent 团队（Agent 中心 · 工作区级页面）。
 *
 * 两个视图：
 * - 团队画布：1 主控 SuperAgent + 4 交付链 + 2 独立审核 + 1 跨职能；只回答身份、职责与协作。
 * - 团队规则：工作区级并发/Reviewer/提示词 + 项目级身份/约定/上下文/策略。
 *
 * 工具/Skills/插件在右侧 Agent 档案的「概览 / 扩展」导航里；扩展数据由 Host 只读投影提供，
 * 尚未接入时显示「未上报」，不在客户端硬编码或拼接运行数据。写操作仍走 `superagent.agentCenter`，
 * 由 Host 做 human-only 与 revision CAS 校验。
 */

type Loadable<T> =
  | { status: 'absent'; value?: T }
  | { status: 'loading'; value?: T }
  | { status: 'ready'; value: T }
  | { status: 'error'; value?: T; error: string }

const TEAM_HINT = '工作区级：全部 Agent、并发上限、运行边界与团队提示词由所有项目共用；项目策略、项目约定与项目上下文只属于当前项目。'
const CONTEXT_HINT = '只读汇总：项目约定来自项目根 README.md / AGENTS.md 与资产侧产品文档模板；上下文计数来自项目资产快照。技术栈不在本页维护——Agent 执行时按项目 AGENTS.md 与代码自行读取。'

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error) }

export function TeamPolicy({ store, state, navigate, services }: ModuleProps) {
  const service = services?.agentCenter
  const projectId = state.filters.projectId
  const project = state.project
  const assets = state.assets

  const [team, setTeam] = useState<Loadable<AgentCenterTeam>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [prompts, setPrompts] = useState<Loadable<PromptStateView>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [policy, setPolicy] = useState<Loadable<ProjectPolicy>>(() => service ? { status: 'loading' } : { status: 'absent' })
  const [policySaving, setPolicySaving] = useState(false)
  const [policyError, setPolicyError] = useState<string>()
  const [savedRevision, setSavedRevision] = useState<number>()
  const [promptSaving, setPromptSaving] = useState(false)
  const [promptError, setPromptError] = useState<string>()
  const [scope, setScope] = useState<'workspace' | 'project'>('workspace')
  const [view, setView] = useState<'canvas' | 'rules'>('canvas')
  const settingsTarget = store.viewFilter('team-scene-settings').query
  const [settingsRequested, setSettingsRequested] = useState(false)
  useEffect(() => {
    if (settingsTarget !== 'open') return
    setView('canvas')
    setSettingsRequested(true)
    store.setViewFilter('team-scene-settings', { query: '' })
  }, [settingsTarget, store])
  const [selectedId, setSelectedId] = useState<string>()
  const [pendingAgentId, setPendingAgentId] = useState<string>()
  const memberDetails = useRef<HTMLDetailsElement>(null)
  const revealAgent = useRef<string | undefined>(undefined)
  const teamGeneration = useRef(0)
  const policyGeneration = useRef(0)

  const loadTeam = useCallback(() => {
    if (!service) { setTeam({ status: 'absent' }); return }
    const token = ++teamGeneration.current
    setTeam(current => ({ status: 'loading', value: current.value }))
    void service.team()
      .then(value => { if (token === teamGeneration.current) setTeam({ status: 'ready', value }) })
      .catch(error => { if (token === teamGeneration.current) setTeam(current => ({ status: 'error', value: current.value, error: messageOf(error) })) })
  }, [service])

  const loadPrompts = useCallback(() => {
    if (!service) { setPrompts({ status: 'absent' }); return }
    setPrompts(current => ({ status: 'loading', value: current.value }))
    void service.prompts()
      .then(value => setPrompts({ status: 'ready', value }))
      .catch(error => setPrompts(current => ({ status: 'error', value: current.value, error: messageOf(error) })))
  }, [service])

  const loadPolicy = useCallback((id: string) => {
    if (!service || !id) { setPolicy({ status: 'absent' }); return }
    const token = ++policyGeneration.current
    setPolicy(current => ({ status: 'loading', value: current.value }))
    setPolicyError(undefined)
    void service.policy(id)
      .then(value => { if (token === policyGeneration.current) setPolicy({ status: 'ready', value }) })
      .catch(error => { if (token === policyGeneration.current) setPolicy(current => ({ status: 'error', value: current.value, error: messageOf(error) })) })
  }, [service])

  useEffect(() => { loadTeam(); loadPrompts() }, [loadTeam, loadPrompts])
  useEffect(() => { loadPolicy(projectId) }, [loadPolicy, projectId])
  // 项目上下文计数来自资产快照：资产读取较重，延后到首屏团队/策略渲染之后再读，避免与首屏请求争抢 Host。
  useEffect(() => {
    if (state.assets || typeof window === 'undefined') return
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible' && !store.getSnapshot().assets) void store.loadAssets()
    }, 400)
    return () => window.clearTimeout(timer)
  }, [store, state.assets])
  useEffect(() => () => { teamGeneration.current++; policyGeneration.current++ }, [])

  const savePolicy = useCallback(async (patch: Partial<ProjectPolicy>, expectedRevision: number) => {
    if (!service || !projectId) return
    setPolicySaving(true)
    setPolicyError(undefined)
    try {
      const next = await service.savePolicy(projectId, patch, expectedRevision)
      setPolicy({ status: 'ready', value: next })
      setSavedRevision(next.revision)
      store.notify(`项目策略已保存（revision ${next.revision}）；对进行中的任务立即生效。`)
    } catch (error) {
      setPolicyError(messageOf(error))
    } finally {
      setPolicySaving(false)
    }
  }, [service, projectId, store])

  const savePrompts = useCallback(async (input: SavePromptsInput) => {
    if (!service) return
    setPromptSaving(true)
    setPromptError(undefined)
    try {
      const next = await service.savePrompts(input)
      setPrompts({ status: 'ready', value: next })
      store.notify(`团队提示词已保存（v${next.current.revision}）。`)
    } catch (error) {
      setPromptError(messageOf(error))
    } finally {
      setPromptSaving(false)
    }
  }, [service, store])

  const agents = team.value?.agents ?? []
  const counts = useMemo(() => teamCounts(agents), [agents])
  const bindings = useMemo(() => reviewerBindings(agents), [agents])
  const canvas = useMemo(() => teamCanvasView(agents, team.value?.extensions), [agents, team.value?.extensions])
  const selected = useMemo<TeamMemberView | undefined>(() => {
    const all = [canvas.orchestrator, ...canvas.groups.flatMap(group => group.members)]
      .filter((member): member is TeamMemberView => Boolean(member))
    return all.find(member => member.agentId === selectedId)
  }, [canvas, selectedId])
  useEffect(() => {
    if (!selectedId) return
    const ids = new Set([canvas.orchestrator, ...canvas.groups.flatMap(group => group.members)]
      .filter((member): member is TeamMemberView => Boolean(member))
      .map(member => member.agentId))
    if (!ids.has(selectedId)) setSelectedId(undefined)
  }, [canvas, selectedId])
  // 扩展页 used-by 的一次性交接：等团队数据到达后再选中目标，避免空画布把目标清掉。
  useEffect(() => {
    const target = store.consumeTeamAgentTarget()
    if (target) setPendingAgentId(target)
  }, [store])
  useEffect(() => {
    if (!pendingAgentId) return
    const ids = new Set([canvas.orchestrator, ...canvas.groups.flatMap(group => group.members)]
      .filter((member): member is TeamMemberView => Boolean(member))
      .map(member => member.agentId))
    if (ids.has(pendingAgentId)) {
      revealAgent.current = pendingAgentId
      setView('canvas')
      setSelectedId(pendingAgentId)
      setPendingAgentId(undefined)
    }
  }, [canvas, pendingAgentId])
  // A planned-association link must reveal the selected profile, not leave it in a closed disclosure.
  // Consume this one time so refreshes and manual collapses do not unexpectedly move focus.
  useEffect(() => {
    const details = memberDetails.current
    if (view !== 'canvas' || !selected || revealAgent.current !== selected.agentId || !details) return
    const tab = details.querySelector<HTMLButtonElement>('.twb-team-profile [role="tab"][aria-selected="true"]')
    if (!tab) return
    details.open = true
    revealAgent.current = undefined
    tab.focus({ preventScroll: true })
    tab.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [selected, view, pendingAgentId])
  const conventions = conventionRows(project?.conventions)
  const summary = assets?.summary

  if (!service) {
    return <div className="twb-module"><section className="twb-card" aria-label="Agent 团队">
      <div className="twb-section-head"><div><h2><Bot size={18} />Agent 团队<Hint text={TEAM_HINT} /></h2></div></div>
      <div className="twb-alert" role="status">
        <AlertTriangle size={15} />
        <span>SuperAgent 服务未加载，团队运行现状与项目策略暂时不可用；工作空间不受影响。</span>
        <button onClick={() => { void services?.openSuperagent?.() }}><Bot size={14} />打开 SuperAgent 看板</button>
      </div>
    </section></div>
  }

  const teamHeader = <div className="twb-team-toolbar">
    <div className="twb-team-heading">
      <h2>{view === 'canvas' ? 'Agent 团队' : '团队规则'}</h2>
      <p>{view === 'canvas'
        ? '按项目和场景查看角色、步骤与交接。'
        : '分别查看工作区规则和当前项目的策略。'}</p>
    </div>
    <div className="twb-team-toolbar-actions">
      <div className="twb-team-switch" role="group" aria-label="团队视图">
        <button type="button" aria-pressed={view === 'canvas'} className={view === 'canvas' ? 'is-active' : undefined} onClick={() => setView('canvas')}>工作流程</button>
        <button type="button" aria-pressed={view === 'rules'} className={view === 'rules' ? 'is-active' : undefined} onClick={() => setView('rules')}>团队规则</button>
      </div>
      <button type="button" aria-label="重新读取团队" disabled={team.status === 'loading'} onClick={loadTeam}>
        <RefreshCw size={14} className={team.status === 'loading' ? 'twb-spin' : undefined} />{team.status === 'loading' ? '正在读取…' : '刷新'}
      </button>
    </div>
  </div>

  if (view === 'canvas') {
    return <div className="twb-module twb-team-page">
      {teamHeader}
      {team.status === 'error' && team.value && <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>团队刷新失败：{team.error}；下面是上次成功读取的成员。</span><button type="button" onClick={loadTeam}>重试</button></div>}
      {!!state.workspace?.projects.length && <label className="twb-team-project-picker"><span>项目</span> <select aria-label="团队当前项目" value={projectId || ''} disabled={state.loading.includes('project')} onChange={event => { if (event.target.value) void store.selectProject(event.target.value) }}>
        {!projectId && <option value="" disabled>选择项目</option>}
        {state.workspace.projects.map(item => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
      </select></label>}
      <ProjectScenarioTeam key={JSON.stringify([state.workspace?.workspaceRoot, projectId])} api={store.api} service={service}
        workspaceRoot={state.workspace?.workspaceRoot ?? ''} projectId={projectId}
        available={!!state.workspace?.configured && (!state.runtime || state.runtime.state === 'ready')}
        embedded settingsRequested={settingsRequested} onSettingsHandled={() => setSettingsRequested(false)}
        onRules={() => setView('rules')} />
      <details ref={memberDetails} className="twb-asset-warnings"><summary>工作区成员资料（不随场景切换）</summary>
      <div className={`twb-team-layout${selected ? ' has-profile' : ''}`}>
        <TeamCanvas view={canvas} selectedId={selectedId} loading={team.status === 'loading'} error={team.status === 'error' ? team.error : undefined} onSelect={id => setSelectedId(current => current === id ? undefined : id)} onRuntime={() => navigate('agent-center')} onRetry={loadTeam} />
        {selected && <AgentProfile key={selected.agentId} member={selected} onClose={() => setSelectedId(undefined)} onRuntime={() => navigate('agent-center')} onOpenExtensions={() => navigate('capabilities')} />}
      </div></details>
    </div>
  }

  return <div className="twb-module twb-team-page">
    {teamHeader}
    <div className="twb-team-rules">
    <div className="twb-switcher" role="group" aria-label="规则作用范围">
      <button type="button" aria-pressed={scope === 'workspace'} onClick={() => setScope('workspace')}>整个工作区</button>
      <button type="button" aria-pressed={scope === 'project'} onClick={() => setScope('project')}>当前项目</button>
    </div>
    <div hidden={scope !== 'workspace'}>
      <p className="twb-muted">影响全部项目 · 当前提示词版本 {prompts.value ? 'v' + prompts.value.current.revision : '未读取'} · 保存后生成新版本</p>
    <Card title={<><Bot size={18} />工作区级规则</>} hint={TEAM_HINT}
      actions={<button aria-label="重新读取团队运行现状" disabled={team.status === 'loading'} onClick={loadTeam}>
        <RefreshCw size={14} className={team.status === 'loading' ? 'twb-spin' : ''} />刷新
      </button>}>
      <p className="twb-muted">所有项目共用；项目如何推进由下面的「本项目规则」决定。</p>
      {team.status === 'error' && <div className="twb-alert" role="alert"><AlertTriangle size={15} /><span>团队运行现状读取失败：{team.error}</span><button onClick={loadTeam}>重试</button></div>}


      <div className="twb-metrics twb-agent-metrics" aria-label="团队运行摘要">
        <div className="twb-metric twb-metric-gray"><span>运行成员</span><strong>{counts.members}</strong><p>可派发 {counts.assignable} · 执行中 {counts.busy}</p></div>
        <div className="twb-metric twb-metric-blue"><span>全局并发上限</span><strong>{team.value?.maxConcurrentWorkers ?? '暂不可用'}</strong><p>Host 配置的 Worker 槽位</p></div>
        <div className="twb-metric twb-metric-gray"><span>项目级并发</span><strong>{team.value?.capabilities.projectWorkerLimit ? '已接入' : '未接入'}</strong><p>当前只按全局槽位排队</p></div>
        {bindings.map(binding => <div className={`twb-metric ${binding.bound ? 'twb-metric-green' : 'twb-metric-amber'}`} key={binding.key}>
          <span>{binding.label}</span><strong>{binding.bound ? '已绑定' : '未绑定'}</strong><p>{binding.bound ? binding.name : '请启用固定 Reviewer'}</p>
        </div>)}
      </div>
      <p className="twb-muted">
        运行边界：主控模型继承 {team.value?.capabilities.orchestratorModelInheritance ? '已接入' : '未接入'} · 角色模型覆盖 {team.value?.capabilities.roleModelOverride ? '已接入' : '未接入'} · 自动推送 {team.value?.capabilities.autoPush ? '已接入' : '未接入'} · 自动合并 {team.value?.capabilities.autoMerge ? '已接入' : '未接入'}
      </p>

      <Card title="团队提示词" hint="工作区级：所有项目共用三段提示词；保存生成不可变版本。">
        {prompts.status === 'absent'
          ? <p className="twb-muted">SuperAgent 服务未加载，提示词不可用。</p>
          : <TeamPromptEditor
            state={prompts.value}
            loading={prompts.status === 'loading'}
            error={prompts.status === 'error' ? prompts.error : undefined}
            saving={promptSaving}
            saveError={promptError}
            onReload={loadPrompts}
            onSave={savePrompts}
          />}
      </Card>
    </Card>

    </div>
    <div hidden={scope !== 'project'}>
    <div className="twb-team-rules-selector"><Projects store={store} state={state} services={services} navigate={navigate} /></div>
      <p className="twb-muted">仅影响 {projectId || '所选项目'} · 策略版本 {policy.value?.revision ?? '未读取'} · 保存后对进行中的任务生效</p>
    <Card title={<><Wrench size={18} />本项目规则</>} hint={CONTEXT_HINT}
      actions={<div className="twb-inline-actions">
        <button disabled={!projectId} onClick={() => { void services?.openSuperagent?.(projectId) }}><Bot size={14} />打开本项目主控</button>
        <button onClick={() => navigate('config')}><Settings2 size={14} />打开工作台配置</button>
      </div>}>
      {!projectId
        ? <Empty title="还没有选择项目"><p>在上方项目选择器中选择项目后，查看该项目的策略、约定与上下文。</p></Empty>
        : <>
          <dl className="twb-agent-facts">
            <div><dt>项目</dt><dd>{project?.project.name ?? projectId}</dd></div>
            <div><dt>根目录</dt><dd><code>{project?.project.projectRoot || '未读取'}</code></dd></div>
            <div><dt>清单 revision</dt><dd><code>{project?.revision ? project.revision.slice(0, 8) : '未读取'}</code></dd></div>
          </dl>
          <section className="twb-agent-conventions" aria-label="项目约定">
            <h3>项目约定</h3>
            {!conventions
              ? <p className="twb-muted">未检查：后端尚未投影项目约定；这不代表三份文件齐备。</p>
              : <ul className="twb-plain-list">{conventions.map(row => <li key={row.path}>
                <Badge tone={row.present ? 'green' : 'red'}>{row.present ? '存在' : '缺失'}</Badge> <code>{row.path}</code>
              </li>)}</ul>}
            <p className="twb-muted">Agent 执行时按项目 AGENTS.md、模块索引与 GLOSSARY.md 读取规则；技术栈由这些文件与代码决定，本页不复制一份会过期的字段。</p>
          </section>
          <section className="twb-agent-project-context" aria-label="项目上下文">
            <h3>项目上下文</h3>
            {summary
              ? <p className="twb-muted">模块 {assets?.modules.length ?? 0} · 需求 {summary.requirements} · 功能用例 {summary.functionalCases}</p>
              : <p className="twb-muted">暂不可用：项目资产快照尚未读取；读取失败时不会显示为 0。</p>}
          </section>
          <Card title="项目策略" hint="只读版本来自 Host；保存带 expectedRevision，冲突时保留草稿并要求重新读取。">
            <PolicyEditor
              policy={policy.value}
              loading={policy.status === 'loading'}
              loadError={policy.status === 'error' ? policy.error : undefined}
              capabilities={team.value?.capabilities}
              agents={agents}
              saving={policySaving}
              error={policyError}
              savedRevision={savedRevision}
              onSave={savePolicy}
              onReload={() => loadPolicy(projectId)}
            />
          </Card>
        </>}
      <p className="twb-muted">团队提示词段落：{promptSectionRows(prompts.value?.current.sections).map(row => row.label).join(' / ')}。</p>
    </Card>
    </div>
    </div>
  </div>
}
