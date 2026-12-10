import React, { useState } from 'react'
import { scenarioRegistry } from '../builtins.js'
import type { ScenarioCompositionResource } from './useScenarioComposition.js'

type Scope = 'workspace' | 'project'

export function ScenarioCompositionSettings({ resource, projectId }: { resource: ScenarioCompositionResource; projectId: string }) {
  const [scope, setScope] = useState<Scope>(projectId ? 'project' : 'workspace')
  const [draft, setDraft] = useState<string[] | null>()
  const view = resource.view
  const definitions = scenarioRegistry.list()
  const workspaceIds = view?.workspaceRequestedIds ?? definitions.map(item => item.id)
  const savedIds = scope === 'project' ? view?.projectRequestedIds : view?.workspaceRequestedIds
  const requested = draft === undefined ? savedIds : draft
  const selectedIds = requested ?? (scope === 'project' ? workspaceIds : definitions.map(item => item.id))
  const effective = scenarioRegistry.resolveEnabled(selectedIds)
  const savedEffective = scenarioRegistry.resolveEnabled(savedIds ?? (scope === 'project' ? workspaceIds : definitions.map(item => item.id)))
  const labels = (ids: readonly string[]) => ids.map(id => scenarioRegistry.get(id)?.label ?? id).join('、') || '无'
  const busy = resource.phase !== 'idle'
  const editable = !!view && !resource.error && !busy
  const dirty = draft !== undefined && JSON.stringify(draft) !== JSON.stringify(savedIds)
  const toggle = (id: string, checked: boolean) => {
    const next = new Set(checked ? [...selectedIds, id] : selectedIds.filter(item => item !== id))
    const originallySelected = savedIds ?? (scope === 'project' ? workspaceIds : definitions.map(item => item.id))
    if (next.size === originallySelected.length && originallySelected.every(item => next.has(item))) {
      setDraft(undefined)
      return
    }
    // Preserve retained IDs from newer Hosts instead of rewriting their configuration.
    setDraft([...next])
  }

  return <section className="twb-card" aria-label="场景组合">
    <div className="twb-section-head"><div><h2>场景组合</h2></div></div>
    {resource.error && <p role="alert">{resource.error}</p>}
    {resource.error && <button type="button" disabled={busy} onClick={() => { setDraft(undefined); void resource.reload() }}>重新读取</button>}
    {!view ? <p className="twb-muted">{resource.available ? (resource.error ? '场景组合未读取。' : '正在读取场景组合…') : '工作区和 Runtime 就绪后可配置场景组合。'}</p> : <>
      {projectId && <label>配置范围<select value={scope} disabled={busy} onChange={event => {
        setScope(event.target.value === 'project' ? 'project' : 'workspace')
        setDraft(undefined)
      }}><option value="project">当前项目</option><option value="workspace">工作区默认</option></select></label>}
      <p className="twb-muted">{scope === 'project' ? '项目可以继承工作区组合，也可以保存单独的组合。' : '工作区组合适用于继承默认配置的项目。'}</p>
      <div className="twb-req-fields">
        {definitions.map(item => <label key={item.id}><input type="checkbox" disabled={!editable}
          checked={selectedIds.includes(item.id)}
          onChange={event => toggle(item.id, event.target.checked)} />{item.label}</label>)}
      </div>
      <p>当前生效 · {labels(savedEffective.enabled)}</p>
      {dirty && <p role="status">保存后生效 · {labels(effective.enabled)}（尚未保存）</p>}
      {[...new Set([...view.diagnostics, ...effective.diagnostics])].map(message => <p key={message} className="twb-muted">{message}</p>)}
      <div className="twb-inline-actions">
        <button type="button" disabled={!editable || requested === null} onClick={() => setDraft(null)}>
          {scope === 'project' ? '改为继承（需保存）' : '恢复内置默认（需保存）'}
        </button>
        <button type="button" className="twb-primary" disabled={!editable || !dirty} onClick={async () => {
          if (draft !== undefined && await resource.save(scope, draft)) setDraft(undefined)
        }}>{resource.phase === 'saving' ? '正在保存…' : '保存场景组合'}</button>
      </div>
    </>}
  </section>
}
