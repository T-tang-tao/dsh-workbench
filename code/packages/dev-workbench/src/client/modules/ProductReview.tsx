import React, { useEffect, useState } from 'react'
import type { ReviewSnapshot, ReviewStatus } from '../../shared/api.js'
import { errorText, value } from '../api.js'
import { Markdown } from '../markdown.js'
import type { WorkbenchStore } from '../store.js'

export function ProductReview({ store, projectId, requirementId, onStatus }: {
  store: WorkbenchStore; projectId: string; requirementId: string; onStatus: (status: ReviewStatus | undefined) => void
}) {
  const [snapshot, setSnapshot] = useState<ReviewSnapshot>()
  const [history, setHistory] = useState<ReviewStatus>()
  const [reviewer, setReviewer] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)

  useEffect(() => {
    let live = true
    onStatus(undefined)
    void value(store.api.reviewStatus({ projectId, requirementId })).then(status => {
      if (live) { setHistory(status); onStatus(status) }
    }).catch(reason => { if (live) { setError(errorText(reason)); onStatus(undefined) } })
    return () => { live = false }
  }, [store, projectId, requirementId, onStatus])

  async function load() {
    setBusy(true); setError(''); setSnapshot(undefined); setAcknowledged(false)
    try { setSnapshot(await value(store.api.reviewSnapshot({ projectId, requirementId }))) }
    catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  async function confirm() {
    if (!snapshot || !reviewer.trim() || !acknowledged) return
    setBusy(true); setError(''); setHistory(undefined); onStatus(undefined)
    try {
      const status = await value(store.api.confirmProductDocument({ projectId, requirementId, confirmedBy: reviewer.trim(), productDocumentPath: snapshot.productDocumentPath, fingerprints: snapshot.fingerprints }))
      setHistory(status); onStatus(status); setSnapshot(undefined); setAcknowledged(false)
    } catch (reason) { setSnapshot(undefined); setAcknowledged(false); setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  return <section className="twb-review-panel" aria-label={`产品文档确认 ${requirementId}`}>
    <h3>产品文档确认</h3>
    <p>{history?.confirmed ? '当前需求和产品文档已确认' : history ? '当前版本待确认' : '确认状态待核验'}</p>
    {history && history.history.length > 0 && <details><summary>确认历史（{history.history.length}）</summary><ul>{history.history.map(row => <li key={row.id}>{row.confirmedAt} · {row.confirmedBy} · {row.productDocumentPath}</li>)}</ul></details>}
    {error && <p role="alert" className="twb-tone-red">{error}</p>}
    <button disabled={busy} onClick={() => { void load() }}>审阅当前产品文档</button>
    {snapshot && <div className="twb-review-material">
      <h4>需求台账</h4><pre>{snapshot.requirementJson}</pre>
      <h4>需求正文 · {snapshot.readmePath}</h4><div className="twb-review-document"><Markdown content={snapshot.readme} /></div>
      <h4>产品文档 · {snapshot.productDocumentPath}</h4><div className="twb-review-document"><Markdown content={snapshot.productDocument} /></div>
      <p className="twb-muted">历史记录保存的是确认指纹，不包含旧正文，当前无法生成历史内容差异。</p>
      <label className="twb-field"><span>确认人</span><input value={reviewer} onChange={event => setReviewer(event.target.value)} /></label>
      <label><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />我已审阅上述需求和当前产品文档</label>
      <div className="twb-inline-actions"><button className="twb-primary" disabled={busy || !reviewer.trim() || !acknowledged} onClick={() => { void confirm() }}>确认当前版本</button><button disabled={busy} onClick={() => setSnapshot(undefined)}>取消</button></div>
    </div>}
  </section>
}
