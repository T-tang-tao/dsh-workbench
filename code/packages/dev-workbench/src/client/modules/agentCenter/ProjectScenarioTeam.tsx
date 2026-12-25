import React, { useEffect, useRef, useState } from 'react'
import type { WorkbenchRemote } from '../../api.js'
import { errorText } from '../../api.js'
import { scenarioRegistry } from '../../../scenarios/builtins.js'
import type { ScenarioCompositionView } from '../../../scenarios/composition.js'
import { ScenarioCompositionSettings } from '../../../scenarios/client/ScenarioCompositionSettings.js'
import { useScenarioComposition } from '../../../scenarios/client/useScenarioComposition.js'
import type { AgentCenterService } from '../../../superagent/client/agentCenter.js'
import { SceneFlowGraph } from './SceneFlowGraph.js'
import { STAGE_LABEL } from '../../../superagent/client/labels.js'
import type { AgentView, CapabilityView, ScenarioTicketPreview } from '../../../superagent/shared/api.js'

const scenarios = scenarioRegistry.list()
const label = (id: string) => scenarioRegistry.get(id)?.label ?? id
const reasons = { primary: '专业角色', shared: '共享角色', 'conditional-ui': '条件 UI 设计', 'mandatory-review': '独立审核' }
const kinds: Record<string, string> = {
  requirement: '需求研发', document: '产品文档', 'ui-design': 'UI 设计',
  refactor: '重构', feature: '产品功能开发', bug: '小修', defect: '缺陷修复', config: '配置变更',
  'test-design': '测试设计', automation: '测试自动化开发', 'test-run': '测试执行', change: '变更分析', 'technical-audit': '只读技术审计', 'release-plan': '发布计划',
}

export function isCurrentScenarioPreview(preview: ScenarioTicketPreview, view: ScenarioCompositionView): boolean {
  const config = preview.config
  return !!config && config.workspaceRoot === view.workspaceRoot && config.projectId === view.projectId
    && config.workspaceRevision === view.workspaceRevision && config.projectRevision === view.projectRevision
}

export function ProjectScenarioTeam({ api, service, workspaceRoot, projectId, available, onRules, embedded = false, settingsRequested = false, onSettingsHandled }: {
  api: WorkbenchRemote
  service: AgentCenterService
  workspaceRoot: string
  projectId: string
  available: boolean
  onRules: () => void
  embedded?: boolean
  settingsRequested?: boolean
  onSettingsHandled?: () => void
}) {
  const resource = useScenarioComposition(api, workspaceRoot, projectId, available)
  const [agents, setAgents] = useState<AgentView[]>()
  const [catalog, setCatalog] = useState<CapabilityView[]>()
  const [catalogError, setCatalogError] = useState('')
  const [teamError, setTeamError] = useState('')
  const [editing, setEditing] = useState(false)
  const settingsButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!embedded || !settingsRequested) return
    setEditing(true)
    onSettingsHandled?.()
  }, [embedded, settingsRequested, onSettingsHandled])
  const [sceneId, setSceneId] = useState('')
  const [kind, setKind] = useState('')
  const [goal, setGoal] = useState('')
  const [focus, setFocus] = useState('')
  const [preview, setPreview] = useState<ScenarioTicketPreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current += 1 }, [])

  useEffect(() => {
    let active = true
    void service.team().then(team => {
      if (active) setAgents(team.agents)
    }).catch(cause => {
      if (active) setTeamError(errorText(cause))
    })
    void service.catalog().then(items => {
      if (active) setCatalog(items)
    }).catch(cause => {
      if (active) setCatalogError(errorText(cause))
    })
    return () => { active = false }
  }, [service])

  const view = resource.view
  const scene = scenarioRegistry.get(sceneId)
  const firstEnabled = scenarios.find(item => view?.enabled.includes(item.id))?.id
  const roleScenes = scene ? [scene] : scenarios.filter(item => view?.enabled.includes(item.id))
  const roleIds = [...new Set(roleScenes.flatMap(item => item.agents ?? []))]
  const result = preview && view && !resource.error && resource.phase === 'idle' && isCurrentScenarioPreview(preview, view) ? preview : undefined
  const focused = result?.steps?.find(step => step.stepId === focus)
  const dedicatedAudit = kind === 'technical-audit'
  const eligibleKinds = scene?.capabilities?.workflowKinds ?? []
  const kindSelect = eligibleKinds.length > 1 && <label>任务类型 <select value={kind} onChange={event => { dirty(); setKind(event.target.value) }}>
    {eligibleKinds.map(id => <option key={id} value={id}>{kinds[id] ?? id}</option>)}
  </select></label>
  const dirty = () => {
    request.current += 1
    setBusy(false)
    setPreview(undefined)
    setError('')
    setFocus('')
  }
  const openScene = (id: string) => {
    dirty()
    setSceneId(id)
    const picked = scenarioRegistry.get(id)
    setKind(picked?.launch?.defaultWorkflowKind ?? picked?.capabilities?.workflowKinds[0] ?? '')
  }
  const previewGoal = (goal.trim() || (embedded ? scene?.launch?.title : '')) ?? ''
  const requestPreview = async (event?: React.FormEvent) => {
    event?.preventDefault()
    if (dedicatedAudit || !service.previewComposition || !view || !scene || !kind || !previewGoal || !projectId || !view.enabled.includes(scene.id)) return
    const token = ++request.current
    setBusy(true)
    setPreview(undefined)
    setError('')
    try {
      const answer = await service.previewComposition({ projectId, title: (kinds[kind] ?? kind) + ' · ' + scene.label,
        goal: previewGoal, kind, scenarioEntry: scene.id, autonomy: 'confirm' })
      if (token !== request.current) return
      if (!answer || !isCurrentScenarioPreview(answer, view)) {
        setError('项目配置版本已变化或预览接口未提供版本，请重新读取组合。')
        return
      }
      setPreview(answer)
      setFocus(answer.steps?.[0]?.stepId ?? '')
    } catch (cause) {
      if (token === request.current) setError(errorText(cause))
    } finally {
      if (token === request.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!embedded || !view || resource.phase !== 'idle') return
    if ((!sceneId || !view.enabled.includes(sceneId)) && sceneId !== (firstEnabled ?? '')) openScene(firstEnabled ?? '')
  }, [embedded, firstEnabled, sceneId, view, resource.phase])

  useEffect(() => {
    if (embedded && !dedicatedAudit && view && !resource.error && resource.phase === 'idle' && sceneId && kind) void requestPreview()
  }, [embedded, dedicatedAudit, sceneId, kind, projectId, service, view?.workspaceRevision, view?.projectRevision, resource.phase, resource.error])

  return <section className={embedded ? 'twb-card twb-team-workflow-panel' : 'twb-card'} aria-label={embedded ? '工作流程' : '项目场景与团队'}>
    <div className="twb-section-head"><div><h2>{embedded ? '工作流程' : '场景与团队'}</h2></div><div className="twb-inline-actions">
      {embedded ? <button ref={settingsButton} type="button" disabled={editing} onClick={() => setEditing(true)} aria-expanded={editing}>配置场景组合</button> : <button type="button" onClick={onRules}>前往团队画布配置</button>}
      <button type="button" onClick={onRules}>项目策略</button>
    </div></div>
    {embedded && editing && <ScenarioCompositionSettings resource={resource} projectId={projectId} onClose={() => {
      setEditing(false); requestAnimationFrame(() => settingsButton.current?.focus())
    }} />}
    {resource.error ? (!(embedded && editing) && <p role="alert">{resource.error} <button type="button" onClick={() => { dirty(); void resource.reload() }}>重新读取</button></p>)
      : !view ? <p role="status">{available ? '正在读取项目组合…' : '工作区就绪后可读取项目组合。'}</p>
        : <p className="twb-muted">{view.inherited ? '继承工作区默认' : '项目独立组合'} · 工作区版本 {view.workspaceRevision} · 项目版本 {view.projectRevision} · {view.enabled.length} 个已启用场景</p>}
    {!editing && view?.diagnostics.map(message => <p key={message} className="twb-muted">{message}</p>)}
    {embedded ? <div className="twb-team-scene-toolbar"><label><span>研发场景</span> <select disabled={!projectId || !view || !!resource.error} aria-label="团队画布场景" value={view?.enabled.includes(sceneId) ? sceneId : ''} onChange={event => openScene(event.target.value)}>
      {!view?.enabled.includes(sceneId) && <option value="" disabled>{firstEnabled ? '选择场景' : '暂无启用场景'}</option>}
      {scenarios.filter(item => view?.enabled.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>{kindSelect}<span className="twb-muted">只查看流程，不改配置、不派发任务</span></div> : <div className="twb-home-intent-grid" role="group" aria-label="场景筛选">
      <button className="twb-home-intent" type="button" aria-pressed={!sceneId} onClick={() => openScene('')}><strong>整体组合</strong></button>
      {scenarios.map(item => <button className="twb-home-intent" key={item.id} type="button" aria-pressed={item.id === sceneId} onClick={() => openScene(item.id)}>
        <strong>{item.label}</strong><span>{item.description}</span>
        <span>{view ? (view.enabled.includes(item.id) ? '已启用' : '未启用') : '启用状态未知'}</span>
      </button>)}
    </div>}
    {!!roleIds.length && !embedded && <details>
      <summary>{scene ? '场景声明角色' : '已启用场景的声明角色'}</summary>
      {teamError && <p role="status">工作区团队读取失败 · {teamError}</p>}
      <ul className="twb-plain-list">{roleIds.map(id => {
        const agent = agents?.find(item => item.agentId === id)
        const status = agent ? (agent.enabled && agent.assignable ? '已启用，可分派' : '当前不可分派')
          : agents ? '工作区未登记' : '登记状态未知'
        return <li key={id}><strong>{agent?.name ?? id}</strong><span>{status}</span></li>
      })}</ul>
    </details>}
    {embedded && !projectId && <p className="twb-team-canvas" role="status">先选择项目，再查看该项目的场景工作流程。</p>}
    {embedded && !!projectId && !scene && !resource.error && view && !firstEnabled && <p className="twb-team-canvas" role="status">当前组合未启用场景。启用并保存后，流程会显示在这里。</p>}
    {scene && <div className={'twb-ac-scenario-layout' + (embedded ? ' twb-ac-scenario-layout-embedded' : '')}>
      <div>
        {!embedded && <>
        <h3>{scene.label}</h3>
        <p className="twb-muted">{scene.launch?.boundary}</p>
        <p>来源资产 · {scene.sourceAssets?.join('、') || '按工作目标确认'}</p>
        {!!scene.dependencies?.length && <p>依赖 · {scene.dependencies.map(label).join('、')}</p>}
        <form onSubmit={event => { void requestPreview(event) }}>
          <div className="twb-req-fields">
            <label>任务类型<select value={kind} onChange={event => { dirty(); setKind(event.target.value) }}>
              {scene.capabilities?.workflowKinds.map(id => <option key={id} value={id}>{kinds[id] ?? id}</option>)}
            </select></label>
            {!embedded && <label>工作目标<textarea value={goal} maxLength={5000} required onChange={event => { dirty(); setGoal(event.target.value) }} /></label>}
          </div>
          <div className="twb-inline-actions">
            <button className="twb-primary" disabled={dedicatedAudit || !view || !!resource.error || resource.phase !== 'idle' || busy || !projectId || !kind || !previewGoal || !service.previewComposition || !view.enabled.includes(scene.id)}>
              {busy ? '正在读取预期流程…' : '预览流程与团队'}
            </button>
            {!service.previewComposition && <span className="twb-muted">当前 Host 未提供流程预览。</span>}
          </div>
        </form></>}
        {embedded && teamError && <p className="twb-muted">成员名称暂未读取，按 Host 角色编号显示。</p>}
        {embedded && !service.previewComposition && <p role="status">当前 Host 未提供流程预览。</p>}
        {error && <p role="alert">{error} <button type="button" onClick={() => { dirty(); void resource.reload() }}>重新读取组合</button></p>}
        {preview && !result && <p role="status">配置已变化，请重新预览。</p>}
        {dedicatedAudit ? <div className="twb-team-canvas" role="status">只读技术审计需在项目主控会话的「只读审计」入口确认范围（1–32 个源文件、1–8 个维度、1–120 分钟）。本页不预览或授权专用审计流程，不改代码、不执行 Git 或正式测试。</div> : result ? <ScenarioExpectedFlow preview={result} focused={focus} onFocus={setFocus} agents={agents} />
          : embedded ? <div className="twb-team-canvas" role="status">{busy ? '正在读取场景流程…' : error ? '流程暂不可用' : '等待当前场景流程'}</div> : null}
      </div>
      <aside aria-label="场景与步骤详情">
        {focused ? <>
          <h3>{focused.title}</h3>
          <p>{focused.scenarioIds.map(label).join('、')} · {previewStageLabel(result?.kind, focused.stage)}</p>
          <p>{focused.reason ? reasons[focused.reason] : '角色原因未上报'} · {focused.agentId}</p>
          <p>Preset · {focused.preset || '不可用或未上报'}</p>
          {result?.diagnostics.filter(item => item.stepId === focused.stepId).map((item, index) => <p key={index}>{item.message}</p>)}
        </> : <>
          <h3>预期产物</h3>
          <ul className="twb-plain-list">{(dedicatedAudit ? ['指定源文件的只读检查报告', '问题、证据定位及未覆盖风险'] : result?.expected ?? scene.launch?.expected ?? []).map(output => <li key={output}>{output}</li>)}</ul>
        </>}
        {scene.capabilities && <details>
          <summary>场景声明能力</summary>
          <ul className="twb-plain-list">
            {scene.capabilities.skills.map(id => <li key={'skill:' + id}>Skill · {id}</li>)}
            {scene.capabilities.prompts.map(id => <li key={'prompt:' + id}>Prompt · {id}</li>)}
            {scene.capabilities.tools.map(id => {
              const entry = catalog?.find(item => item.capabilityId === 'tool:' + id)
              const availability = entry?.availability === 'available' ? '可用' : entry?.availability === 'unavailable' ? '不可用' : '可用性未知'
              const health = entry?.health === 'healthy' ? '健康' : entry?.health === 'degraded' ? '降级' : entry?.health === 'unhealthy' ? '异常' : '健康未知'
              return <li key={'tool:' + id}><span>工具 · {id}</span><span>{entry ? '已登记 · ' + availability + ' · ' + health : catalog ? '当前目录未登记' : '目录状态未知'}</span></li>
            })}
          </ul>
          {catalogError && <p role="status">能力目录读取失败 · {catalogError}</p>}
          <p className="twb-muted">具体步骤的授权与加载状态由执行记录提供。</p>
        </details>}
      </aside>
    </div>}
  </section>
}

function previewStageLabel(kind: string | undefined, stage: keyof typeof STAGE_LABEL): string {
  return kind === 'test-design' && stage === 'testing' ? '测试设计' : STAGE_LABEL[stage]
}

export function ScenarioExpectedFlow({ preview, focused, onFocus, agents }: {
  preview: ScenarioTicketPreview
  focused: string
  onFocus: (id: string) => void
  agents?: readonly AgentView[]
}) {
  const steps = preview.steps ?? []
  return <section aria-label="当前场景工作流程">
    <p>{preview.resolution === 'blocked' ? '存在阻塞' : preview.resolution === 'needs-confirmation' ? '需要人工确认' : '已解析'} · 执行授权待核验</p>
    <p>涉及场景 · {preview.requiredScenarioIds.map(label).join('、')}</p>
    {preview.diagnostics.filter(item => !item.stepId).map((item, index) => <p key={index}>{item.message}</p>)}
    {steps.length ? <SceneFlowGraph team focused={focused} onFocus={onFocus}
      nodes={steps.map(step => ({ id: step.stepId, title: step.title, status: previewStageLabel(preview.kind, step.stage),
        detail: step.reason ? reasons[step.reason] : undefined, agent: agents?.find(agent => agent.agentId === step.agentId)?.name || step.agentId,
        role: step.reason === 'mandatory-review' ? 'review' : step.reason === 'conditional-ui' ? 'conditional' : 'delivery', tone: 'reference' }))}
      edges={steps.flatMap(step => (step.dependsOn ?? []).map(from => ({ from, to: step.stepId })))} />
      : <p className="twb-muted">Host 未返回步骤。</p>}
  </section>
}
