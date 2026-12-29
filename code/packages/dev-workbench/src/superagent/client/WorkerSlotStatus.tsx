import React, { useState } from 'react'
import type { GlobalWorkerSlots, RetryStopInput, RetryStopResult, WorkerSlotBlockingCode } from '../shared/api.ts'

const BLOCKER_LABEL: Record<WorkerSlotBlockingCode, string> = {
  ACTIVE: '执行中', STOP_PENDING: '等待停止确认', RUNTIME_UNKNOWN: '运行状态无法确认',
  CROSS_EPOCH_RUNTIME_UNKNOWN: '跨重启停止未确认', MISSING_SESSION: '缺少会话记录，无法核验',
}

export function WorkerSlotStatus({ slots, onRetry }: {
  slots: GlobalWorkerSlots
  onRetry?: (input: RetryStopInput) => Promise<RetryStopResult>
}) {
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const blockers=slots.blockers.filter(row=>row.blockingCode!=='ACTIVE')
  const retry=async (input: RetryStopInput, key: string) => {
    if (!onRetry || busy) return
    setBusy(key);setNotice('')
    try {
      const result=await onRetry(input)
      setNotice(result.cleanupPending ? '停止已确认，隔离清理仍待完成。'
        : result.slotReleased ? '停止已确认，槽位已释放。'
        : result.state==='confirmed' ? '停止已确认，仍有待核验记录。'
        : '仍无法确认旧执行已停止，保留槽位及隔离。')
    } catch (error) { setNotice(error instanceof Error?error.message:String(error)) }
    finally { setBusy('') }
  }
  return <section aria-label="全局 Worker 槽位" className="sa-global-slots">
    <h3>全局 Worker 槽位 {slots.occupied} / {slots.limit}</h3>
    <p>实际执行 {slots.active}{blockers.length>0 ? ` · 待恢复 ${blockers.length}` : ''}</p>
    {blockers.length>0 && <ul>{blockers.map(row=><li key={row.key}>
      <strong>{BLOCKER_LABEL[row.blockingCode]}</strong>
      <span>{[row.projectId,row.ticketId,row.title].filter(Boolean).join(' · ') || '执行来源待核验'}</span>
      {row.sessionId && <small>会话 {row.sessionId}</small>}
      {row.canRetryStop && row.projectId && row.ticketId && row.assignmentId && row.sessionId && onRetry &&
        <button type="button" disabled={!!busy} onClick={()=>void retry({projectId:row.projectId!,ticketId:row.ticketId!,assignmentId:row.assignmentId!,sessionId:row.sessionId!},row.key)}>{busy===row.key?'正在核验…':'重试停止核验'}</button>}
    </li>)}</ul>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
