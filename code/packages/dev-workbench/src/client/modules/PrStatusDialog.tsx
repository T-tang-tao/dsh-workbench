import React, { useEffect, useState } from 'react'
import { GitPullRequest, X } from 'lucide-react'
import type { PrStatusResult } from '../../shared/api.js'
import { errorText } from '../api.js'
import type { WorkbenchStore } from '../store.js'
import { Badge, Loading, dialogKeys, useDialogFocus } from '../ui.js'

const STATE_LABELS: Record<string, string> = { OPEN: '开启', CLOSED: '已关闭', MERGED: '已合并' }

/** 读取当前分支 PR 状态；无阻断项时允许人工合并。 */
export function PrStatusDialog({ store, onClose }: { store: WorkbenchStore; onClose: () => void }) {
  const element = useDialogFocus<HTMLDivElement>()
  const [status, setStatus] = useState<PrStatusResult>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    setStatus(undefined)
    setError('')
    void store.pullRequestStatus().then(value => { if (live) setStatus(value) }).catch(cause => { if (live) setError(errorText(cause)) })
    return () => { live = false }
  }, [store])
  const merge = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await store.mergePullRequest()
      if (result.ok) onClose()
      else setError(result.error || 'PR 合并未完成')
    } finally {
      setBusy(false)
    }
  }
  const blocked = !!status?.blockers?.length
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label="PR 状态" onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitPullRequest size={18} />PR 状态</h2><p>{status?.branch || '当前分支'}{status?.url ? ` · ${status.url}` : ''}</p></div><button aria-label="关闭 PR 状态" onClick={onClose}><X size={17} /></button></div>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      {!status && !error ? <Loading label="正在读取 PR 状态…" /> : status && !status.ok
        ? <div className="twb-alert" role="status"><strong>{status.errorCode || '没有 PR'}</strong><p>{status.errorMessage || '当前分支还没有可读取的 PR。'}</p></div>
        : status && <div className="twb-stack">
          <p><Badge tone={status.state === 'MERGED' ? 'green' : status.state === 'OPEN' ? 'blue' : 'gray'}>{STATE_LABELS[status.state || ''] || status.state}</Badge> · #{status.number} · 可合并 {status.mergeable === 'CONFLICTING' ? '冲突' : status.mergeable || '待确认'}{status.reviewDecision ? ` · 评审 ${status.reviewDecision}` : ''}</p>
          {!!status.checks?.length && <div className="twb-object-list">{status.checks.map(check => <div className="twb-object" key={check.name}><div className="twb-object-heading"><strong>{check.name}</strong><Badge tone={check.state === 'pass' ? 'green' : check.state === 'fail' ? 'red' : 'amber'}>{check.state === 'pass' ? '通过' : check.state === 'fail' ? '失败' : '进行中'}</Badge></div></div>)}</div>}
          {blocked ? <div className="twb-alert" role="alert"><strong>暂不能合并</strong>{status.blockers!.map((message, index) => <p key={index}>{message}</p>)}</div> : <p className="twb-muted">合并会更新远端基线；本地基线不会自动同步。请确认产品文档评审、测试计划与证据都已人工核验。</p>}
          <div className="twb-project-actions"><button onClick={onClose}>关闭</button><button className="twb-primary" disabled={busy || blocked || status.state !== 'OPEN'} onClick={() => { void merge() }}>{busy ? '合并中…' : '合并 PR'}</button></div>
        </div>}
    </div>
  </div>
}
