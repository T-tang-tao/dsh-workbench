import React, { useEffect, useState } from 'react'
import { Check, Pin, RotateCcw } from 'lucide-react'
import type { ModuleProps } from '../ui.js'
import { projectGroups, type ProjectGroupId } from '../navigation.js'

const STORAGE_KEY = 'dsh-workbench:pins'
const MAX_PINS = 3
function readPins(): ProjectGroupId[] {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is ProjectGroupId => projectGroups.some(group => group.id === item)).slice(0, MAX_PINS) : []
  } catch { return [] }
}
function savePins(pins: ProjectGroupId[]): void { try { globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(pins)) } catch { /* storage unavailable: current page remains usable */ } }

export function Preferences({ state }: ModuleProps) {
  const [pins, setPins] = useState<ProjectGroupId[]>(readPins)
  const [notice, setNotice] = useState('')
  useEffect(() => { savePins(pins) }, [pins])
  const toggle = (id: ProjectGroupId): void => {
    setNotice('')
    if (pins.includes(id)) { setPins(pins.filter(item => item !== id)); return }
    if (pins.length >= MAX_PINS) { setNotice('最多固定 3 个专业台，请先取消一个固定项。'); return }
    setPins([...pins, id])
  }
  return <section className="twb-card twb-preferences">
    <div className="twb-section-head"><div><span className="twb-eyebrow">设置与治理</span><h2>界面偏好</h2><p className="twb-muted">固定专业台不绑定项目；进入固定入口后仍可切换项目。</p></div><button onClick={() => setPins([])} disabled={!pins.length}><RotateCcw size={14} />清除固定</button></div>
    {notice && <div className="twb-alert" role="alert"><strong>保存未完成</strong><span>{notice}</span></div>}
    <div className="twb-preference-list">{projectGroups.map(group => { const pinned = pins.includes(group.id); return <button key={group.id} className={pinned ? 'twb-preference-row is-pinned' : 'twb-preference-row'} onClick={() => toggle(group.id)} aria-pressed={pinned}><span><Pin size={15} /><strong>{group.label}</strong></span><span>{pinned ? <><Check size={14} />已固定</> : '固定到侧栏'}</span></button> })}</div>
    <p className="twb-muted">当前项目：{state.project?.project.name || '未选择'}。偏好保存在本机浏览器，存储不可用时不会影响其他页面。</p>
  </section>
}
