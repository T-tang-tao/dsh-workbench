import React from 'react'
import { Settings2 } from 'lucide-react'
import { scenarioRegistry } from '../builtins.js'
import type { ScenarioPreferences } from '../preferences.js'

export function ScenarioControls({ preferences, selected, onSelect, onToggle, onReset, disabled }: {
  preferences: ScenarioPreferences
  selected: string
  onSelect: (id: string) => void
  onToggle: (id: string, enabled: boolean) => void
  onReset: () => void
  disabled: boolean
}) {
  return <>
    <label className="twb-environment-select"><span>研发场景</span><select aria-label="研发场景" value={selected} onChange={event => onSelect(event.target.value)}>
      <option value="">全部场景</option>
      {scenarioRegistry.list().filter(item => preferences.enabled.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label>
    <details className="twb-more twb-scenario-menu"><summary aria-label="管理研发场景"><Settings2 size={14} />场景管理</summary>
      <div className="twb-more-menu twb-scenario-menu-content">
        <p className="twb-more-reason">选择需要显示的研发场景。隐藏场景不会删除资产或停止任务。</p>
        {scenarioRegistry.list().map(item => <label key={item.id} className="twb-scenario-option">
          <input type="checkbox" disabled={disabled} checked={preferences.enabled.includes(item.id)} onChange={event => onToggle(item.id, event.target.checked)} />
          <span><strong>{item.label}</strong><small>{item.description}</small></span>
        </label>)}
        <button type="button" disabled={disabled} onClick={onReset}>恢复全部场景</button>
        {disabled && <p className="twb-more-reason">请先配置工作区。</p>}
        {preferences.diagnostics.map(message => <p key={message} className="twb-more-reason" role="status">{message}</p>)}
      </div>
    </details>
  </>
}
