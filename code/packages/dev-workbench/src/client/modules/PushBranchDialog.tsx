import React, { useState } from 'react'
import { GitBranch, X } from 'lucide-react'
import type { CollaborationRepoView } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { dialogKeys, useDialogFocus } from '../ui.js'

/** 人工确认推送资产仓库当前分支；不建 PR、不合并、不 force。 */
export function PushBranchDialog({ store, repo, onClose }: {
  store: WorkbenchStore
  repo: CollaborationRepoView
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.pushBranch()
      if (result.ok) onClose()
      else setError(result.error || '推送未完成')
    } finally {
      setBusy(false)
    }
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="推送当前分支" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitBranch size={18} />推送当前分支</h2><p>{repo.branch} → origin</p></div><button aria-label="关闭推送确认" onClick={onClose}><X size={17} /></button></div>
      <p className="twb-muted">将把资产仓库当前分支推送到远端 origin（{repo.remote || '远端待确认'}）。不建 PR、不合并、不 force；如果远端已有不同提交，Git 会拒绝，需人工处理。</p>
      <p className="twb-muted">领先 {repo.ahead ?? '待确认'} · 落后 {repo.behind ?? '待确认'} · 未提交 {repo.changedCount} 个文件</p>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={busy || !repo.remote} onClick={() => { void submit() }}>{busy ? '推送中…' : '推送到 origin'}</button></div>
    </div>
  </div>
}
