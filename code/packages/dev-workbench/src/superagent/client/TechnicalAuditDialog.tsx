import { dialogKeys, useDialogFocus } from '../../client/ui.js'
import React, { useState } from 'react'
import type { SuperagentStore } from './store.ts'

const lines = (value: string): string[] => value.split('\n').map(line => line.trim()).filter(Boolean)

export function TechnicalAuditDialog({ projectId, store, onClose, onCreated }: {
  projectId: string
  store: SuperagentStore
  onClose: () => void
  onCreated: (ticketId: string) => void
}) {
  const dialog = useDialogFocus<HTMLDivElement>()
  const [goal, setGoal] = useState('')
  const [files, setFiles] = useState('')
  const [dimensions, setDimensions] = useState('')
  const [minutes, setMinutes] = useState('30')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const ticket = await store.createFromDraft({
        projectId, title: '只读技术审计', goal: goal.trim(), kind: 'technical-audit',
        technicalAudit: { paths: lines(files), dimensions: lines(dimensions), timeboxMinutes: Number(minutes) },
      })
      onCreated(ticket.ticketId)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div ref={dialog} onKeyDown={dialogKeys(dialog, () => { if (!busy) onClose() })} className="sa-run-center-overlay" role="dialog" aria-modal="true" aria-labelledby="sa-audit-title">
      <form className="sa-run-center" onSubmit={event => void submit(event)}>
        <h2 id="sa-audit-title">只读技术审计</h2>
        <p className="sa-muted">只读指定源文件。不会修改代码、运行测试或执行 Git 操作。</p>
        <label>审计目标 <input required value={goal} onChange={event => setGoal(event.target.value)} /></label>
        <label>项目相对文件路径（每行一个） <textarea required value={files} onChange={event => setFiles(event.target.value)} /></label>
        <label>审计维度（每行一个） <textarea required value={dimensions} onChange={event => setDimensions(event.target.value)} /></label>
        <label>时间盒（分钟） <input type="number" required min={1} max={120} step={1} value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
        {error && <p className="sa-app-error" role="alert">{error}</p>}
        <div className="sa-recent-actions">
          <button className="sa-btn" type="button" onClick={onClose} disabled={busy}>取消</button>
          <button className="sa-btn" type="submit" disabled={busy}>{busy ? '建单中…' : '确认范围并建单'}</button>
        </div>
      </form>
    </div>
  )
}
