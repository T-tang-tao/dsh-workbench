import React, { useEffect, useRef, useState } from 'react'
import { Plus, Bot } from 'lucide-react'
import { ScenarioCapabilityPanel } from './capability-panel.js'
import type { ScenarioDefinition } from '../registry.js'
import { scenarioRegistry } from '../builtins.js'
import { scenarioWorkPayload } from '../work-launch.js'
import { WorkCreateIntent } from '../../client/work-create-intent.js'
import { errorText, value } from '../../client/api.js'
import type { ModuleProps } from '../../client/ui.js'

/** Use one durable Work record; the normal Work detail opens its bound main control. */
export function ScenarioLaunchPanel({ scenario, store, state, navigate, services }: ModuleProps & { scenario: ScenarioDefinition }) {
  const [goal, setGoal] = useState('')
  const [entryId, setEntryId] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [showCapabilities, setShowCapabilities] = useState(false)
  const request = useRef(new WorkCreateIntent())
  const locked = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const launch = scenario.launch
  const projectId = state.filters.projectId
  const card = entryId ? scenarioRegistry.taskEntry(scenario.id, entryId) : undefined
  const environments = state.project?.environments ?? []
  const environment = environments.some(item => item.id === state.filters.env) ? state.filters.env : ''
  const needsEnv = Boolean(card?.needsEnv && !environment)
  if (!launch) return null
  const create = async (): Promise<void> => {
    if (locked.current || !projectId || !goal.trim() || !state.project || needsEnv) return
    locked.current = true
    setBusy(true)
    setFailure('')
    const root = state.workspace?.workspaceRoot
    const generation = state.contextGeneration
    const stillCurrent = (): boolean => {
      const current = store.getSnapshot()
      return mounted.current && current.workspace?.workspaceRoot === root && current.contextGeneration === generation && current.filters.projectId === projectId
    }
    try {
      const payload = scenarioWorkPayload(scenario.id, projectId, goal, { entryId, environment })
      const scope = JSON.stringify([root, projectId, scenario.id, scenario.version, entryId])
      const receipt = await request.current.prepareReloadable({ title: payload.title, goal: payload.goal, description: payload.description, priority: payload.priority ?? 'normal' }, scope)
      if (!stillCurrent()) return
      const result = await value(store.api.createWork({ ...payload, idempotencyKey: receipt.key }))
      receipt.confirm()
      if (!stillCurrent()) return
      setGoal('')
      store.notify('场景工作已创建，尚未启动 Agent。')
      store.setViewFilter('work-center', { query: result.work.workId })
      navigate('work-center')
    } catch (cause) {
      if (stillCurrent()) setFailure(errorText(cause))
    } finally {
      locked.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return <section className="twb-card twb-scenario-launch" aria-label={scenario.label + '工作入口'}>
    <details>
      <summary><Bot size={16} />{launch.title}<span className="twb-muted">创建工作任务</span></summary>
      <div className="twb-card-body">
        {!!scenario.taskEntries?.length && <label><span>专业工作入口</span><select aria-label="专业工作入口" value={entryId} disabled={busy} onChange={event => { setEntryId(event.target.value); setFailure('') }}><option value="">自定义目标</option>{scenario.taskEntries.map(item => <option key={item.card.id} value={item.card.id}>{item.card.title}</option>)}</select></label>}
        {card && <p className="twb-muted">{card.description}</p>}
        {card?.needsEnv && <label><span>任务测试环境</span><select aria-label="场景任务测试环境" disabled={busy || !environments.length} value={environment} onChange={event => store.updateFilters({ env: event.target.value })}><option value="">请选择测试环境</option>{environments.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select>{needsEnv && <small role="status">必须选择当前项目已配置的环境；执行仍需通过原有检查与授权。</small>}</label>}
        <label><span>本次目标</span><textarea aria-label="场景工作目标" rows={3} maxLength={5000} value={goal} placeholder={card?.objective.replace('{project}', state.project?.project.name || projectId) ?? launch.placeholder} disabled={busy} onChange={event => setGoal(event.target.value)} /></label>
        <p className="twb-muted">期望产物：{(card?.expected ?? launch.expected).join(' · ')}</p>
        <button type="button" aria-expanded={showCapabilities} onClick={() => setShowCapabilities(value => !value)}>{showCapabilities ? '收起场景团队与能力' : '查看场景团队与能力'}</button>
        {showCapabilities && <ScenarioCapabilityPanel scenario={scenario} service={services?.agentCenter} />}
        {failure && <div className="twb-alert" role="alert"><span>{failure}</span></div>}
        <div className="twb-inline-actions"><button type="button" className="twb-primary" disabled={busy || !state.project || !goal.trim() || needsEnv} onClick={() => { void create() }}><Plus size={14} />{busy ? '正在创建…' : '创建并打开工作'}</button><button type="button" disabled={busy} onClick={() => navigate('project-works')}>查看项目工作</button></div>
      </div>
    </details>
  </section>
}
