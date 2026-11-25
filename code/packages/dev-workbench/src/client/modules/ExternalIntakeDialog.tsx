import React, { useState } from 'react'
import { GitCompareArrows, X } from 'lucide-react'
import type { FunctionalCase, ImpactAnalysis, ProductDocsView, RequirementRow, VersionTestPlan } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { Field, dialogKeys, useDialogFocus } from '../ui.js'

export interface IntakeModuleSummary {
  moduleId: string
  name: string
  docState: string
  activeRequirements: number
  functionalCases: number
}

export interface IntakeSummary {
  modules: IntakeModuleSummary[]
  missingDocs: string[]
  docWarnings: string[]
  noActiveRequirements: string[]
  noCases: string[]
  unknown: boolean
}

const DOC_LABELS: Record<string, string> = { missing: '缺文档', invalid: '机检 error', draft: '草稿', stale: '待同步', ok: '机检通过', unknown: '待确认' }

/** 把缺口确认写入版本计划 notes，作为人工带风险继续的留痕。 */
export function acceptanceRiskNote(summary: IntakeSummary, reason: string): string {
  const parts = [
    `验收缺口：缺文档 ${summary.missingDocs.join('、') || '无'}；文档待确认 ${summary.docWarnings.join('、') || '无'}；无 active 需求 ${summary.noActiveRequirements.join('、') || '无'}；无功能用例 ${summary.noCases.join('、') || '无'}`,
    reason.trim() ? `确认原因：${reason.trim()}` : '',
  ].filter(Boolean)
  return parts.join('\n')
}


export function acceptanceSummary(analysis: ImpactAnalysis | undefined, docs: ProductDocsView | undefined, requirements: readonly RequirementRow[], cases: readonly FunctionalCase[]): IntakeSummary {
  if (!analysis) return { modules: [], missingDocs: [], docWarnings: [], noActiveRequirements: [], noCases: [], unknown: true }
  const moduleIds = [...new Set(analysis.matches.flatMap(match => match.moduleIds).filter(Boolean))].sort((left, right) => left.localeCompare(right, 'zh-CN'))
  const modules = moduleIds.map(moduleId => {
    const doc = docs?.modules.find(row => row.moduleId === moduleId)
    const active = requirements.filter(row => row.module === moduleId && row.status === 'active').length
    const functional = cases.filter(row => row.module === moduleId).length
    return { moduleId, name: doc?.name || moduleId, docState: docs?.available === false ? 'unknown' : doc?.state || 'missing', activeRequirements: active, functionalCases: functional }
  })
  return {
    modules,
    missingDocs: modules.filter(row => row.docState === 'missing').map(row => row.name || row.moduleId),
    docWarnings: modules.filter(row => row.docState === 'invalid' || row.docState === 'draft' || row.docState === 'stale' || row.docState === 'unknown').map(row => `${row.name || row.moduleId}（${DOC_LABELS[row.docState] || row.docState}）`),
    noActiveRequirements: modules.filter(row => row.activeRequirements === 0).map(row => row.name || row.moduleId),
    noCases: modules.filter(row => row.functionalCases === 0).map(row => row.name || row.moduleId),
    unknown: !docs?.available,
  }
}

/** 测试接收外部开发完成：按分支做只读影响分析，展示模块/文档/需求/用例缺口，再进入代码变更页审阅计划。 */
export function ExternalIntakeDialog({ store, onClose, onAnalyzed }: {
  store: WorkbenchStore
  onClose: () => void
  onAnalyzed: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [branch, setBranch] = useState('')
  const [summary, setSummary] = useState<IntakeSummary>()
  const [plan, setPlan] = useState<VersionTestPlan>()
  const [acknowledged, setAcknowledged] = useState(false)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const hasGaps = !!summary && (summary.missingDocs.length > 0 || summary.docWarnings.length > 0 || summary.noActiveRequirements.length > 0 || summary.noCases.length > 0)
  const recordRisk = hasGaps && plan?.status === 'draft'
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    setSummary(undefined)
    setPlan(undefined)
    setAcknowledged(false)
    setReason('')
    try {
      const ok = await store.analyzeChanges(undefined, branch.trim() || undefined)
      if (!ok) { setError(store.getSnapshot().error || '没有完成变更分析'); return }
      const snapshot = store.getSnapshot()
      const impact = snapshot.impact
      const analysis = impact?.analyses.find(row => row.id === impact.plans[0]?.analysisId) || impact?.analyses[0]
      setPlan(impact?.plans.find(row => row.analysisId === analysis?.id))
      setSummary(acceptanceSummary(analysis, snapshot.assets?.productDocs, snapshot.assets?.requirements || [], snapshot.assets?.functionalCases || []))
    } finally {
      setBusy(false)
    }
  }
  const proceed = async () => {
    if (!summary || saving) return
    setSaving(true)
    setError('')
    try {
      if (hasGaps && plan && plan.status === 'draft') {
        const saved = await store.savePlan({ ...plan, notes: [plan.notes, acceptanceRiskNote(summary, reason)].filter(Boolean).join('\n') })
        if (!saved) { setError(store.getSnapshot().error || '验收缺口备注保存失败'); return }
      }
      onAnalyzed()
    } finally {
      setSaving(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="接收开发完成" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitCompareArrows size={18} />接收开发完成</h2><p>只读拉取远端分支，分析提交与文件影响，不要求开发使用工作台。</p></div><button aria-label="关闭接收开发完成" onClick={onClose}><X size={17} /></button></div>
      {!summary && <>
        <Field title="远端分支（留空使用仓库配置的跟踪分支）"><input aria-label="开发完成分支" value={branch} placeholder="例如 feature/order-export" onChange={event => setBranch(event.target.value)} /></Field>
        <p className="twb-muted">需要先在「代码变更与评审」配置远端仓库与凭据。分析只 fetch，不 checkout、不执行仓库代码。</p>
        {error && <p className="twb-tone-red" role="alert">{error}</p>}
        <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={busy} onClick={() => { void submit() }}>{busy ? '分析中…' : '分析变更'}</button></div>
      </>}
      {summary && <>
        {summary.unknown
          ? <div className="twb-alert" role="status"><strong>资产状态待确认</strong><p>影响分析已完成，但当前快照没有产品文档/资产数据；先刷新资产后再判断缺口。</p></div>
          : summary.modules.length === 0
            ? <div className="twb-alert" role="status"><strong>没有映射到已声明模块</strong><p>影响分析已完成，但变更文件没有命中现有模块映射；到代码变更页补充影响建议后再定测试范围。</p></div>
            : <div className="twb-stack">
              <p><strong>影响 {summary.modules.length} 个模块</strong> · 缺文档 {summary.missingDocs.length} · 文档待确认 {summary.docWarnings.length} · 无 active 需求 {summary.noActiveRequirements.length} · 无功能用例 {summary.noCases.length}</p>
              <div className="twb-table-scroll"><table><thead><tr><th>模块</th><th>产品文档</th><th>active 需求</th><th>功能用例</th></tr></thead><tbody>{summary.modules.map(row => <tr key={row.moduleId}><td>{row.name}</td><td>{DOC_LABELS[row.docState] || row.docState}</td><td>{row.activeRequirements}</td><td>{row.functionalCases}</td></tr>)}</tbody></table></div>
              {(summary.missingDocs.length > 0 || summary.docWarnings.length > 0 || summary.noActiveRequirements.length > 0 || summary.noCases.length > 0) && <div className="twb-alert" role="status"><strong>验收缺口</strong>{summary.missingDocs.length > 0 && <p>缺产品文档：{summary.missingDocs.join('、')}</p>}{summary.docWarnings.length > 0 && <p>文档待确认：{summary.docWarnings.join('、')}</p>}{summary.noActiveRequirements.length > 0 && <p>无 active 需求：{summary.noActiveRequirements.join('、')}</p>}{summary.noCases.length > 0 && <p>无功能用例：{summary.noCases.join('、')}</p>}<small>影响分析不会替你补文档、需求或用例；先记录缺口，再到代码变更页审阅版本测试计划。</small></div>}
            </div>}
        {recordRisk && <div className="twb-alert" role="status">
          <strong>确认验收缺口</strong>
          <label className="twb-check"><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />我已确认以上缺口，带风险继续</label>
          <Field title="确认原因（可选）"><input aria-label="验收缺口确认原因" value={reason} onChange={event => setReason(event.target.value)} placeholder="为什么可以先带着这些缺口推进" /></Field>
          <small>确认后会写入版本测试计划 notes；不修改文档、需求或用例。</small>
        </div>}
        {error && <p className="twb-tone-red" role="alert">{error}</p>}
        <div className="twb-project-actions"><button onClick={() => { setSummary(undefined); setPlan(undefined); setAcknowledged(false); setReason(''); setError('') }}>重新分析</button><button className="twb-primary" disabled={saving || (recordRisk && !acknowledged)} onClick={() => { void proceed() }}>{saving ? '保存中…' : '去代码变更页'}</button></div>
      </>}
    </div>
  </div>
}
