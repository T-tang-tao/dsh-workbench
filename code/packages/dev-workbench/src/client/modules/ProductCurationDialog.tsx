import React, { useMemo, useState } from 'react'
import { Bot, X } from 'lucide-react'
import type { ProductDocsBaselineView, ProductDocsModule, ProductDocsState } from '../../shared/api.js'
import { Badge, Field, dialogKeys, useDialogFocus } from '../ui.js'

const CURRENT_LABELS: Record<ProductDocsState, string> = { missing: '待补', invalid: '不合规', draft: '草稿', stale: '待同步', ok: '机检通过' }
const BASELINE_LABELS: Record<string, string> = { missing: '基线无文档', active: '基线 active', draft: '基线草稿', reviewing: '基线待评审', deprecated: '基线已废弃', invalid: '基线文档不合规', unavailable: '基线读取失败' }
const ORDER: Record<ProductDocsState, number> = { missing: 0, invalid: 1, stale: 2, draft: 3, ok: 4 }

/** 选择模块并交给 Agent 梳理：缺文档时从基线代码/资料起草，已有文档时核对更新。 */
export function ProductCurationDialog({ modules, baseline, requirements, initialModuleId, onStart, onClose }: {
  modules: readonly ProductDocsModule[]
  baseline?: ProductDocsBaselineView
  requirements: readonly { id: string; module: string; status: string }[]
  initialModuleId?: string
  onStart: (module: ProductDocsModule) => void
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const sorted = useMemo(() => [...modules].sort((left, right) => (ORDER[left.state] ?? 9) - (ORDER[right.state] ?? 9) || (left.name || left.moduleId).localeCompare(right.name || right.moduleId, 'zh-CN')), [modules])
  const [selectedId, setSelectedId] = useState(() => initialModuleId || sorted[0]?.moduleId || '')
  const selected = sorted.find(module => module.moduleId === selectedId)
  const baselineModule = baseline?.modules.find(module => module.moduleId === selectedId)
  const requirementCount = requirements.filter(row => row.module === selectedId && row.status === 'active').length
  const readOnly = !!selected && selected.status === 'active'
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="Agent 梳理产品" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading">
        <div>
          <h2><Bot size={18} />Agent 梳理产品</h2>
          <p>按模块读取基线文档、代码、模块 README 与需求，先给差异/缺口与 12 章草稿；确认后才写产品文档。</p>
        </div>
        <button aria-label="关闭 Agent 梳理产品" onClick={onClose}><X size={17} /></button>
      </div>
      {!sorted.length
        ? <p className="twb-muted">当前项目还没有声明模块；先到需求页做模块管理。</p>
        : <>
          <Field title="目标模块">
            <select aria-label="梳理目标模块" value={selectedId} onChange={event => setSelectedId(event.target.value)}>
              {sorted.map(module => <option key={module.moduleId} value={module.moduleId}>{module.name || module.moduleId} · {CURRENT_LABELS[module.state] || module.state}</option>)}
            </select>
          </Field>
          {selected && <div className="twb-stack">
            <div className="twb-inline-actions">
              <Badge tone={selected.state === 'ok' ? 'green' : selected.state === 'missing' ? 'red' : 'amber'}>{CURRENT_LABELS[selected.state] || selected.state}</Badge>
              <span className="twb-muted">当前文档 {selected.docPath}</span>
            </div>
            <p className="twb-muted">
              基线 {baseline?.baseline || '待确认'}：
              {!baseline ? '状态待确认' : !baseline.available ? '读取失败，先按待确认处理' : baselineModule ? `${BASELINE_LABELS[baselineModule.state] || baselineModule.state}${baselineModule.version ? ` · ${baselineModule.version}` : ''}` : '该模块未出现在基线投影中'}
              {' · '}本模块 active 需求 {requirementCount} 条
            </p>
            {readOnly && <p className="twb-tone-amber" role="status">该模块文档已 active：本轮只读核对，不直接改写正文；如需变更，先由人退回 draft 或走文档变更流程。</p>}
            {!baseline?.available && <p className="twb-muted">基线不可用不影响梳理，但报告不能声称已核对基线；无法确认的内容会写成 Q 项。</p>}
          </div>}
        </>}
      <div className="twb-project-actions">
        <button onClick={onClose}>取消</button>
        <button className="twb-primary" disabled={!selected} onClick={() => { if (selected) { onStart(selected); onClose() } }}>开始梳理</button>
      </div>
    </div>
  </div>
}
