import React, { useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import type { WorkbenchStore } from '../store.js'
import { dialogKeys, useDialogFocus } from '../ui.js'

/** 把本地基线分支快进到 origin；不切换当前工作分支。 */
export function SyncBaselineDialog({ store, baseline, onClose }: { store: WorkbenchStore; baseline: string; onClose: () => void }) {
  const element = useDialogFocus<HTMLDivElement>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.syncBaseline()
      if (result.ok) onClose()
      else setError(result.error || '基线同步未完成')
    } finally {
      setBusy(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="同步基线" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><RefreshCw size={18} />同步基线</h2><p>origin/{baseline} → 本地 {baseline}</p></div><button aria-label="关闭同步基线" onClick={onClose}><X size={17} /></button></div>
      <p className="twb-muted">只 fetch origin 并快进本地基线分支；不切换当前工作分支、不合并当前分支。当前分支正好是基线且有未提交改动时会拒绝。</p>
      <p className="twb-muted">本地基线与 origin 分叉时拒绝，需人工处理；不会 force 或 reset。</p>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={busy} onClick={() => { void submit() }}>{busy ? '同步中…' : '同步基线'}</button></div>
    </div>
  </div>
}
