import React, { useEffect, useState } from 'react'
import { GitCompareArrows, X } from 'lucide-react'
import type { DocumentBaselineResult } from '../../shared/api.js'
import { errorText } from '../api.js'
import type { WorkbenchStore } from '../store.js'
import { Loading, dialogKeys, useDialogFocus } from '../ui.js'

/** 只读比较当前产品文档与基线分支版本。 */
export function DocumentBaselineDialog({ store, path, title, onClose }: {
  store: WorkbenchStore
  path: string
  title: string
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [result, setResult] = useState<DocumentBaselineResult>()
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setResult(undefined)
    setError('')
    void store.documentBaseline(path).then(value => { if (live) setResult(value) }).catch(cause => { if (live) setError(errorText(cause)) })
    return () => { live = false }
  }, [store, path])
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={`基线差异 ${title}`} onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><GitCompareArrows size={18} />基线差异</h2><p>{title} · {path}</p></div><button aria-label={`关闭基线差异 ${title}`} onClick={onClose}><X size={17} /></button></div>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      {!result && !error ? <Loading label="正在比较基线版本…" /> : result && !result.available
        ? <div className="twb-alert" role="status"><strong>无法比较基线</strong>{result.errors.map((message, index) => <p key={index}>{message}</p>)}</div>
        : result && !result.exists
          ? <div className="twb-alert" role="status"><strong>基线 {result.baseline} 中没有这篇文档</strong><p>当前分支的文档是新提案；合并或发布后才会进入基线。</p></div>
          : result && !result.changed
            ? <p className="twb-muted">当前文档与基线 {result.baseline} 一致{result.version ? `（基线版本 ${result.version}）` : ''}。</p>
            : <><p className="twb-muted">基线 {result?.baseline} · 版本 {result?.version || '待确认'} · 状态 {result?.status || '待确认'}</p><pre className="twb-preserve">{result?.patch || '（diff 为空）'}</pre>{result?.truncated && <p className="twb-muted">diff 已截断。</p>}</>}
    </div>
  </div>
}
