import React, { useEffect, useRef, useState } from 'react'
import { scenarioRegistry } from '../builtins.js'
import type { ProjectScenarioPreferences, ScenarioPreferences } from '../preferences.js'

type PreferenceScope = 'workspace' | 'project'
export function ScenarioSelector({ visibleIds, selected, onSelect }: {
  visibleIds: readonly string[]
  selected: string
  onSelect: (id: string) => void
}) {
  return <label className="twb-scenario-selector"><span>研发场景</span><select aria-label="研发场景" value={selected} onChange={event => onSelect(event.target.value)}>
    <option value="">全部场景</option>
    {scenarioRegistry.list().filter(item => visibleIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
  </select></label>
}

export function ScenarioVisibilityPreferences({ preferences, workspacePreferences, projectId, onToggle, onReset, onInherit, disabled, revealScenario, onRevealHandled }: {
  preferences: ProjectScenarioPreferences
  workspacePreferences: ScenarioPreferences
  projectId: string
  onToggle: (scope: PreferenceScope, id: string, enabled: boolean) => void
  onReset: (scope: PreferenceScope) => void
  onInherit: () => void
  disabled: boolean
  /** One-shot target from a blocked historical link; does not change any preference. */
  revealScenario?: string
  onRevealHandled?: () => void
}) {
  const [scope, setScope] = useState<PreferenceScope>(projectId ? 'project' : 'workspace')
  const editingScope = projectId && scope === 'project' ? 'project' : 'workspace'
  const editing = editingScope === 'project' ? preferences : workspacePreferences
  const disclosure = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!revealScenario || !disclosure.current) return
    if (projectId && editingScope !== 'project') {
      setScope('project')
      return
    }
    const details = disclosure.current
    details.open = true
    const input = Array.from(details.querySelectorAll<HTMLInputElement>('input[data-scenario-id]'))
      .find(item => item.dataset.scenarioId === revealScenario && !item.disabled)
    const target = input ?? details.querySelector<HTMLElement>('summary')
    // Keep the whole option label visible, including its explanation, on narrow desktop windows.
    ;(input?.closest('label') ?? target)?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
    onRevealHandled?.()
  }, [revealScenario, editingScope, projectId, onRevealHandled])
  return <details ref={disclosure} className="twb-card twb-scenario-visibility"><summary>高级个人偏好 · 场景导航</summary>
      <div className="twb-scenario-visibility-body">
        <p className="twb-muted">只改变你看到的导航，不会启用或停用项目场景与工具。</p>
        {projectId && <><label><span>偏好范围</span><select aria-label="场景偏好范围" value={editingScope} onChange={event => setScope(event.target.value === 'project' ? 'project' : 'workspace')}><option value="project">当前项目</option><option value="workspace">工作区默认</option></select></label>
        <div className="twb-more-reason">{editingScope === 'project' ? (preferences.inherited ? '当前项目继承工作区默认；修改后成为项目显示偏好。' : '当前项目使用单独的显示偏好。') : '工作区默认适用于未设置显示偏好的项目。'}</div></>}
        {scenarioRegistry.list().map(item => <label key={item.id} className="twb-scenario-option">
          <input type="checkbox" data-scenario-id={item.id} disabled={disabled} checked={editing.enabled.includes(item.id)} onChange={event => onToggle(editingScope, item.id, event.target.checked)} />
          <span><strong>{item.label}</strong><small>{item.description}</small>{!!item.dependencies?.length && <small>依赖：{item.dependencies.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')}</small>}</span>
        </label>)}
        <button type="button" disabled={disabled} onClick={() => onReset(editingScope)}>恢复全部场景</button>
        {editingScope === 'project' && <button type="button" disabled={disabled || preferences.inherited} onClick={onInherit}>恢复继承工作区默认</button>}
        {disabled && <div className="twb-more-reason">请先配置工作区。</div>}
        {editing.diagnostics.map(message => <div key={message} className="twb-more-reason" role="status">{message}</div>)}
      </div>
  </details>
}
