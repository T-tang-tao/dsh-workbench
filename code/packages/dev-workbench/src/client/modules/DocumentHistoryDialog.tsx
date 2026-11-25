import React, { useEffect, useState } from 'react'
import { History, X } from 'lucide-react'
import type { DocumentHistoryResult } from '../../shared/api.js'
import { errorText } from '../api.js'
import type { WorkbenchStore } from '../store.js'
import { Loading, dialogKeys, useDialogFocus } from '../ui.js'

/** 单篇文档的只读 Git 历史；不展示旧正文，不做 checkout。 */
export function DocumentHistoryDialog({ store, path, title, onClose }: {
  store: WorkbenchStore
  path: string
  title: string
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [result, setResult] = useState<DocumentHistoryResult>()
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setResult(undefined)
    setError('')
    void store.documentHistory(path).then(value => { if (live) setResult(value) }).catch(cause => { if (live) setError(errorText(cause)) })
    return () => { live = false }
  }, [store, path])
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={`版本历史 ${title}`} onKeyDown={dialogKeys(element, onClose)}>
      <div className="twb-project-heading"><div><h2><History size={18} />版本历史</h2><p>{title} · {path}</p></div><button aria-label={`关闭版本历史 ${title}`} onClick={onClose}><X size={17} /></button></div>
      {error && <p className="twb-tone-red" role="alert">{error}</p>}
      {!result && !error ? <Loading label="正在读取提交历史…" /> : result && !result.available
        ? <div className="twb-alert" role="status"><strong>没有可读取的提交历史</strong>{result.errors.map((message, index) => <p key={index}>{message}</p>)}<p className="twb-muted">未接入 Git 或文档尚未提交时，这里不显示本地副本冒充团队历史。</p></div>
        : result && !result.commits.length
          ? <p className="twb-muted">当前分支还没有这篇文档的提交记录。</p>
          : <div className="twb-object-list">{result?.commits.map(commit => <div className="twb-object" key={commit.hash}><div className="twb-object-heading"><strong>{commit.subject}</strong><small>{commit.date}</small></div><div className="twb-flags"><code>{commit.short}</code><span className="twb-muted">{commit.author}</span></div></div>)}</div>}
    </div>
  </div>
}
