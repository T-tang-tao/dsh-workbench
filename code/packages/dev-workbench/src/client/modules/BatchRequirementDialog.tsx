import React, { useMemo, useState } from 'react'
import { ListPlus, X } from 'lucide-react'
import type { ModuleRow } from '../../shared/api.js'
import { batchRequirementTask, parseBatchLines } from '../requirementTasks.js'
import { ModuleSelect, sortModules } from './ModuleSelect.js'
import { Field, dialogKeys, useDialogFocus, type ModuleProps } from '../ui.js'

/** 批量写需求。 */
export function BatchRequirementDialog({ modules, requirements, onAgent, onClose }: {
  modules: readonly ModuleRow[]
  requirements: readonly { id: string }[]
  onAgent: ModuleProps['onAgent']
  onClose: () => void
}) {
  const sorted = useMemo(() => sortModules(modules), [modules])
  const element = useDialogFocus<HTMLDivElement>()
  const leaves = sorted.filter(row => !modules.some(other => other.id.startsWith(row.id + '/')))
  const [defaultModule, setDefaultModule] = useState(leaves[0]?.id || sorted[0]?.id || '')
  const [text, setText] = useState('')
  const parsed = useMemo(() => parseBatchLines(text, defaultModule), [text, defaultModule])
  const unknown = useMemo(() => [...new Set(parsed.entries.map(entry => entry.moduleId).filter(id => !modules.some(row => row.id === id)))], [parsed.entries, modules])
  const ready = parsed.entries.length > 0 && parsed.errors.length === 0 && unknown.length === 0
  const submit = () => {
    if (!ready) return
    onAgent(batchRequirementTask({ entries: parsed.entries, moduleOptions: sorted.map(row => row.id), existingRequirementIds: requirements.map(row => row.id) }))
    onClose()
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label="批量写需求" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><ListPlus size={18} />批量写需求</h2><p>每行一条 <code>模块路径 | 需求意图</code>；只写意图时使用默认模块。Agent 先给草稿，确认后保存。</p></div><button aria-label="关闭批量写需求" onClick={onClose}><X size={17} /></button></div>
      <div className="twb-req-fields">
        <Field title="默认模块"><ModuleSelect modules={modules} value={defaultModule} onChange={setDefaultModule} ariaLabel="批量需求默认模块" emptyLabel="请选择模块" /></Field>
        <Field title="需求清单（每行一条）"><textarea aria-label="批量需求清单" rows={9} value={text} placeholder={['项目管理/需求管理 | 希望按模块统计需求评审通过率', '项目管理/问题反馈 | 反馈列表需要按严重度分组'].join('\n')} onChange={event => setText(event.target.value)} /></Field>
        {!!parsed.errors.length && <div className="twb-req-duplicate" role="alert"><strong>需要修正</strong>{parsed.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
        {!!unknown.length && <div className="twb-req-duplicate" role="alert"><strong>模块不存在</strong>{unknown.map(id => <p key={id}><code>{id}</code> 不在当前模块清单中</p>)}</div>}
        {!!parsed.entries.length && <details className="twb-req-preview" open><summary>预览 {parsed.entries.length} 条</summary>{parsed.entries.map((entry, index) => <p key={index}><code>{entry.moduleId}</code> {entry.intent}</p>)}</details>}
      </div>
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!ready} onClick={submit}>交给需求 Agent</button></div>
    </div>
  </div>
}
