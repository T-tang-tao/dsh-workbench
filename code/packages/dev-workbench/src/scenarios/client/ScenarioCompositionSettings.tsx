import React, { useState } from 'react'
import { scenarioRegistry } from '../builtins.js'
import type { ScenarioCompositionResource } from './useScenarioComposition.js'

type Scope = 'workspace' | 'project'

export function ScenarioCompositionSettings({ resource, projectId, projectName, onClose }: { resource: ScenarioCompositionResource; projectId: string; projectName?: string; onClose?: () => void }) {
  const [scope, setScope] = useState<Scope>(projectId ? 'project' : 'workspace')
  const [edit, setEdit] = useState<{ ids: string[] | null; revision: string }>()
  const draft = edit?.ids
  const [pending, setPending] = useState<{ target: 'close' } | { target: 'scope'; scope: Scope }>()
  const view = resource.view
  const revision = JSON.stringify([projectId, view?.workspaceRevision, view?.projectRevision])
  const stale = !!edit && edit.revision !== revision
  const setDraft = (ids: string[] | null | undefined) => setEdit(ids === undefined ? undefined : { ids, revision })
  const definitions = scenarioRegistry.list()
  const workspaceIds = view?.workspaceRequestedIds ?? definitions.map(item => item.id)
  const savedIds = scope === 'project' ? view?.projectRequestedIds : view?.workspaceRequestedIds
  const requested = draft === undefined ? savedIds : draft
  const selectedIds = requested ?? (scope === 'project' ? workspaceIds : definitions.map(item => item.id))
  const effective = scenarioRegistry.resolveEnabled(selectedIds)
  const savedEffective = scenarioRegistry.resolveEnabled(savedIds ?? (scope === 'project' ? workspaceIds : definitions.map(item => item.id)))
  const labels = (ids: readonly string[]) => ids.map(id => scenarioRegistry.get(id)?.label ?? id).join('、') || '无'
  const impact = (ids: readonly string[]) => {
    const scenes = definitions.filter(item => ids.includes(item.id))
    return {
      roles: new Set(scenes.flatMap(item => item.agents ?? [])),
      workflows: new Set(scenes.flatMap(item => item.capabilities?.workflowKinds ?? [])),
    }
  }
  const previous = impact(savedEffective.enabled)
  const next = impact(effective.enabled)
  const changes = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    [...Array.from(b).filter(id => !a.has(id)).map(id => '新增 ' + id),
      ...Array.from(a).filter(id => !b.has(id)).map(id => '移除 ' + id)].join('、') || '无变化'
  const busy = resource.phase !== 'idle'
  const editable = !!view && !resource.error && !busy && !pending && !stale
  const dirty = stale || draft !== undefined && JSON.stringify(draft) !== JSON.stringify(savedIds)
  const leave = (target: NonNullable<typeof pending>) => {
    if (busy) return
    if (dirty) { setPending(target); return }
    if (target.target === 'close') onClose?.()
    else { setScope(target.scope); setDraft(undefined) }
  }
  const discard = () => {
    if (!pending || busy) return
    setDraft(undefined)
    setPending(undefined)
    if (pending.target === 'close') onClose?.()
    else setScope(pending.scope)
  }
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

  return <section className="twb-card twb-scenario-composition" aria-label="场景组合">
    <div className="twb-section-head"><div><h2>场景组合</h2></div>{onClose && <button type="button" disabled={busy} onClick={() => leave({ target: 'close' })}>返回工作流程</button>}</div>
    <div className="twb-config-body">
    {pending && <div className="twb-alert" role="alert"><strong>还有未保存的场景改动</strong>
      <span>{pending.target === 'scope' ? '切换配置范围会放弃当前改动。' : '返回工作流程会放弃当前改动。'}</span>
      <div className="twb-inline-actions"><button type="button" autoFocus onClick={() => setPending(undefined)}>继续编辑</button>
      <button type="button" disabled={busy} onClick={discard}>确认放弃</button></div>
    </div>}
    {stale && <div role="alert" className="twb-alert">
      场景组合已在其他位置更新，当前草稿不能覆盖新配置。
      <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>放弃草稿并使用最新配置</button>
    </div>}
    {resource.error && <p role="alert">{resource.error}</p>}
    {resource.error && <button type="button" disabled={busy} onClick={() => { void resource.reload() }}>重新读取</button>}
    {!view ? <p className="twb-muted">{resource.available ? (resource.error ? '场景组合未读取。' : '正在读取场景组合…') : '工作区和 Runtime 就绪后可配置场景组合。'}</p> : <>
      {projectId && <label className="twb-config-scope"><span>配置范围</span><select value={scope} disabled={busy || !!pending} onChange={event => {
        leave({ target: 'scope', scope: event.target.value === 'project' ? 'project' : 'workspace' })
      }}><option value="project">当前项目</option><option value="workspace">工作区默认</option></select></label>}
      <p className="twb-muted">{scope === 'project' ? `${projectName ? projectName + ' · ' : ''}项目可以继承工作区组合，也可以保存单独的组合。` : '工作区组合适用于继承默认配置的项目。'}</p>
      <fieldset className="twb-scenario-options"><legend>启用场景</legend>
        {definitions.map(item => <label key={item.id}><input type="checkbox" disabled={!editable}
          checked={selectedIds.includes(item.id)}
          onChange={event => toggle(item.id, event.target.checked)} />{item.label}</label>)}
      </fieldset>
      <div className="twb-config-effective">
      <p>生效来源 · {scope === 'project' ? savedIds == null ? '继承工作区' : '项目设置' : savedIds == null ? '系统默认' : '工作区设置'}</p>
      {dirty && <div className="twb-work-next">
        <p>入口 · {changes(new Set(savedEffective.enabled.map(id => labels([id]))), new Set(effective.enabled.map(id => labels([id]))))}</p>
        <p>声明角色 · {changes(previous.roles, next.roles)}</p>
        <p>流程能力 · {changes(previous.workflows, next.workflows)}</p>
        <small>个人显示偏好仅隐藏入口，不改变执行权限。</small>
      </div>}
      <p>当前生效 · {labels(savedEffective.enabled)}</p>
      {dirty && <p role="status">保存后生效 · {labels(effective.enabled)}（尚未保存）</p>}</div>
      {[...new Set([...view.diagnostics, ...effective.diagnostics])].map(message => <p key={message} className="twb-muted">{message}</p>)}
      <div className="twb-config-actions">
        <button type="button" disabled={!editable || requested === null} onClick={() => setDraft(null)}>
          {scope === 'project' ? '改为继承（需保存）' : '恢复内置默认（需保存）'}
        </button>
        <button type="button" className="twb-primary" disabled={!editable || !dirty} onClick={async () => {
          if (draft !== undefined && await resource.save(scope, draft)) setDraft(undefined)
        }}>{resource.phase === 'saving' ? '正在保存…' : '保存场景组合'}</button>
      </div>
    </>}
    </div>
  </section>
}
