import React, { useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import type { DocumentContent, ProductDocReviewConclusion, ProductDocsModule } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { Field, dialogKeys, useDialogFocus } from '../ui.js'

const CONCLUSION_LABELS: Record<ProductDocReviewConclusion, string> = {
  pass: '通过',
  conditional: '有条件通过',
  return: '退回草稿',
}

/** 人工评审产品文档：只写 frontmatter 评审字段与状态，不改正文。 */
export function ProductDocReviewDialog({ store, module, document, onClose }: {
  store: WorkbenchStore
  module: ProductDocsModule
  document: DocumentContent
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [reviewer, setReviewer] = useState('')
  const [conclusion, setConclusion] = useState<ProductDocReviewConclusion>('pass')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const machineErrors = module.issues.filter(issue => issue.level === 'error')

  const submit = async () => {
    if (!reviewer.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.reviewProductDocument({
        moduleId: module.moduleId,
        docPath: module.docPath,
        reviewer: reviewer.trim(),
        conclusion,
        note: note.trim(),
        expectedBytes: document.bytes,
        expectedMtime: document.mtime,
      })
      if (result.ok) onClose()
      else setError(result.error || '评审未完成')
    } finally {
      setBusy(false)
    }
  }

  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={`评审产品文档 ${module.moduleId}`} onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><ShieldCheck size={18} />评审产品文档</h2><p>{module.name || module.moduleId} · {module.docPath} · 当前 v{module.version || '待确认'}</p></div><button aria-label="关闭产品文档评审" onClick={onClose}><X size={17} /></button></div>
      <p className="twb-muted">评审是人的动作。通过或有条件通过会把文档状态改为 active；退回会保持 draft。评审字段写入 frontmatter，不改正文。</p>
      {!!machineErrors.length && <p className="twb-tone-red" role="alert">产品文档还有 {machineErrors.length} 个机检 error，先修复再评审。</p>}
      <div className="twb-form-grid">
        <Field title="评审人（必填）"><input aria-label="产品文档评审人" value={reviewer} onChange={event => setReviewer(event.target.value)} /></Field>
        <Field title="评审结论"><select aria-label="产品文档评审结论" value={conclusion} onChange={event => setConclusion(event.target.value as ProductDocReviewConclusion)}>{(Object.keys(CONCLUSION_LABELS) as ProductDocReviewConclusion[]).map(value => <option key={value} value={value}>{CONCLUSION_LABELS[value]}</option>)}</select></Field>
      </div>
      <Field title="评审依据与遗留项（可选）"><textarea aria-label="产品文档评审依据" rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="说明评审依据、范围和仍然存在的风险" /></Field>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!reviewer.trim() || busy || machineErrors.length > 0} onClick={() => { void submit() }}>{busy ? '记录中…' : '记录评审结论'}</button></div>
    </div>
  </div>
}
