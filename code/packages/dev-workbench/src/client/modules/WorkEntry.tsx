import React, { useEffect, useState } from 'react'
import { Home } from './Home.js'
import { ProjectWork } from './ProjectWork.js'
import type { ModuleProps } from '../ui.js'
import { scenarioRegistry } from '../../scenarios/builtins.js'
import { useScenarioComposition, type ScenarioCompositionResource } from '../../scenarios/client/useScenarioComposition.js'
import { useScenarioPreferences } from '../../scenarios/client/useScenarioPreferences.js'
import { ScenarioVisibilityPreferences } from '../../scenarios/client/controls.js'
import { visibleScenarioIds } from '../../scenarios/client/composition-state.js'

type WorkEntryProps = ModuleProps & {
  composition?: ScenarioCompositionResource
  onOpenScenario?: (id: string, projectId: string) => Promise<boolean>
}

/**
 * 工作入口只保留一个正式 Work 创建器。
 * 项目为可选上下文；选中项目后，下方辅助区读取该项目的 Ticket 与执行记录。
 */
export function WorkEntry(props: WorkEntryProps) {
  const [projectId, setProjectId] = useState(props.state.filters.projectId || '')

  // 外部页面切换当前项目时，同步工作入口与项目辅助区；本页选择则由两块区域共享。
  useEffect(() => {
    setProjectId(props.state.filters.projectId || '')
  }, [props.state.filters.projectId])

  const root = props.state.workspace?.workspaceRoot ?? ''
  const shared = props.composition
  const current = projectId === props.state.filters.projectId
  const alternate = useScenarioComposition(props.store.api, root, projectId, !!projectId && !current && !!shared?.available)
  const composition = current ? shared : alternate
  const [opening, setOpening] = useState('')
  const [failed, setFailed] = useState('')
  const personal = useScenarioPreferences(root, projectId)
  const visible = visibleScenarioIds(composition?.view, personal.preferences.enabled)
  const entries = scenarioRegistry.list().filter(item => visible.includes(item.id))
  const open = async (id: string) => {
    if (!props.onOpenScenario) return
    setOpening(id)
    setFailed('')
    try {
      if (!await props.onOpenScenario(id, projectId)) setFailed(projectId)
    } finally {
      setOpening('')
    }
  }

  const [choice, setChoice] = useState('')
  const chosen = entries.find(item => choice === JSON.stringify([projectId, item.id]))
  const scenarioEntries = projectId && composition?.available && <section className="twb-home-intents" aria-label="项目场景">
    <div className="twb-section-head"><h2>项目场景</h2></div>
    {composition.error ? <p role="alert">{composition.error} <button type="button" onClick={() => { void composition.reload() }}>重新读取</button></p>
      : !composition.view ? <p className="twb-muted">正在读取项目场景…</p>
        : !entries.length ? <p className="twb-muted">当前没有可显示的场景。<button type="button" onClick={() => props.navigate('config')}>查看配置</button></p>
          : <div className="twb-home-intent-grid">{entries.map(item => <button type="button" key={item.id} className="twb-home-intent"
            aria-pressed={item.id === chosen?.id} disabled={!!opening || composition.phase !== 'idle'}
            onClick={() => setChoice(chosen === item ? '' : JSON.stringify([projectId, item.id]))}>
            <strong>{item.label}</strong>
            <span>{item.launch?.title || item.description}</span>
            {item.launch && <span hidden={chosen?.id !== item.id}>
              前置与边界 · {item.launch.boundary}<br />预期产物 · {item.launch.expected.join('；')}
            </span>}
          </button>)}</div>}
    {chosen && !composition.error && <section className="twb-scenario-choice" aria-label="场景确认">
      <h3>{chosen.label}</h3>
      <button type="button" className="twb-primary" disabled={!props.onOpenScenario || !!opening || composition.phase !== 'idle'}
        onClick={() => { void open(chosen.id) }}>{opening ? '正在打开…' : '进入' + chosen.label}</button>
    </section>}
    <ScenarioVisibilityPreferences {...personal} />
    {failed === projectId && <p role="alert">未能切换到该项目，请重试。</p>}
  </section>

  return <>
    <Home {...props} projectId={projectId} onProjectChange={setProjectId} scenarioEntries={scenarioEntries} />
    {projectId
      ? <ProjectWork {...props} projectId={projectId} />
      : <section className="twb-card"><p className="twb-muted">项目是可选上下文。关联项目后，这里会显示该项目的 SuperAgent 任务单和执行记录；未关联项目也可以直接创建 Work。</p></section>}
  </>
}
