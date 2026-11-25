import React, { useState } from 'react'
import { GitCompareArrows, X } from 'lucide-react'
import type { WorkbenchStore } from '../store.js'
import { Field, dialogKeys, useDialogFocus } from '../ui.js'

/** 测试接收外部开发完成：按分支做只读影响分析，随后去代码变更页审阅范围。 */
export function ExternalIntakeDialog({ store, onClose, onAnalyzed }: {
  store: WorkbenchStore
  onClose: () => void
  onAnalyzed: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [branch, setBranch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const ok = await store.analyzeChanges(undefined, branch.trim() || undefined)
      if (ok) { onClose(); onAnalyzed() }
      else setError(store.getSnapshot().error || '没有完成变更分析')
    } finally {
      setBusy(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="接收开发完成" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitCompareArrows size={18} />接收开发完成</h2><p>只读拉取远端分支，分析提交与文件影响，不要求开发使用工作台。</p></div><button aria-label="关闭接收开发完成" onClick={onClose}><X size={17} /></button></div>
      <Field title="远端分支（留空使用仓库配置的跟踪分支）"><input aria-label="开发完成分支" value={branch} placeholder="例如 feature/order-export" onChange={event => setBranch(event.target.value)} /></Field>
      <p className="twb-muted">需要先在「代码变更与评审」配置远端仓库与凭据。分析只 fetch，不 checkout、不执行仓库代码；完成后到代码变更页审阅影响范围和版本测试计划。</p>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={busy} onClick={() => { void submit() }}>{busy ? '分析中…' : '分析变更'}</button></div>
    </div>
  </div>
}
