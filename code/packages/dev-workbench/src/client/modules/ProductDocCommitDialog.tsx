import React, { useState } from 'react'
import { GitCommitHorizontal, X } from 'lucide-react'
import type { ProductDocsModule } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { Field, dialogKeys, useDialogFocus } from '../ui.js'

/** 把单篇产品文档提交到当前分支；只 commit，不 push。 */
export function ProductDocCommitDialog({ store, module, onClose }: {
  store: WorkbenchStore
  module: ProductDocsModule
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [message, setMessage] = useState(`docs: update ${module.name || module.moduleId} product document`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (!message.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.commitProductDocument({ moduleId: module.moduleId, docPath: module.docPath, message: message.trim() })
      if (result.ok) onClose()
      else setError(result.error || '提交未完成')
    } finally {
      setBusy(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={`提交产品文档 ${module.moduleId}`} onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitCommitHorizontal size={18} />提交产品文档</h2><p>{module.name || module.moduleId} · {module.docPath}</p></div><button aria-label="关闭产品文档提交" onClick={onClose}><X size={17} /></button></div>
      <p className="twb-muted">只暂存并提交这一篇文档到当前分支；不推送、不建 PR、不合并。推送和发布仍需单独确认。</p>
      <Field title="提交信息（必填）"><input aria-label="产品文档提交信息" value={message} onChange={event => setMessage(event.target.value)} /></Field>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!message.trim() || busy} onClick={() => { void submit() }}>{busy ? '提交中…' : '提交到当前分支'}</button></div>
    </div>
  </div>
}
