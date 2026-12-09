import React, { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { scenarioRegistry } from '../builtins.js'
import type { ProjectScenarioPreferences, ScenarioPreferences } from '../preferences.js'

type PreferenceScope = 'workspace' | 'project'
export function ScenarioControls({ preferences, visibleIds, onConfigure, workspacePreferences, projectId, selected, onSelect, onToggle, onReset, onInherit, disabled }: {
  preferences: ProjectScenarioPreferences
  visibleIds: readonly string[]
  onConfigure: () => void
  workspacePreferences: ScenarioPreferences
  projectId: string
  selected: string
  onSelect: (id: string) => void
  onToggle: (scope: PreferenceScope, id: string, enabled: boolean) => void
  onReset: (scope: PreferenceScope) => void
  onInherit: () => void
  disabled: boolean
}) {
  const [scope, setScope] = useState<PreferenceScope>(projectId ? 'project' : 'workspace')
  const editingScope = projectId && scope === 'project' ? 'project' : 'workspace'
  const editing = editingScope === 'project' ? preferences : workspacePreferences
  return <>
    <label className="twb-environment-select"><span>研发场景</span><select aria-label="研发场景" value={selected} onChange={event => onSelect(event.target.value)}>
      <option value="">全部场景</option>
      {scenarioRegistry.list().filter(item => visibleIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    <details className="twb-more twb-scenario-menu"><summary aria-label="场景显示偏好"><Settings2 size={14} />显示偏好</summary>
      <div className="twb-more-menu twb-scenario-menu-content">
        <div className="twb-more-reason">选择个人导航中显示的场景。</div><button type="button" onClick={onConfigure}>配置场景组合</button>
        {projectId && <><label><span>偏好范围</span><select aria-label="场景偏好范围" value={editingScope} onChange={event => setScope(event.target.value === 'project' ? 'project' : 'workspace')}><option value="project">当前项目</option><option value="workspace">工作区默认</option></select></label>
        <div className="twb-more-reason">{editingScope === 'project' ? (preferences.inherited ? '当前项目继承工作区默认；修改后成为项目显示偏好。' : '当前项目使用单独的显示偏好。') : '工作区默认适用于未设置显示偏好的项目。'}</div></>}
        {scenarioRegistry.list().map(item => <label key={item.id} className="twb-scenario-option">
          <input type="checkbox" disabled={disabled} checked={editing.enabled.includes(item.id)} onChange={event => onToggle(editingScope, item.id, event.target.checked)} />
          <span><strong>{item.label}</strong><small>{item.description}</small>{!!item.dependencies?.length && <small>依赖：{item.dependencies.map(id => scenarioRegistry.get(id)?.label ?? id).join('、')}</small>}</span>
        </label>)}
        <button type="button" disabled={disabled} onClick={() => onReset(editingScope)}>恢复全部场景</button>
        {editingScope === 'project' && <button type="button" disabled={disabled || preferences.inherited} onClick={onInherit}>恢复继承工作区默认</button>}
        {disabled && <div className="twb-more-reason">请先配置工作区。</div>}
        {editing.diagnostics.map(message => <div key={message} className="twb-more-reason" role="status">{message}</div>)}
      </div>
    </details>
  </>
}
