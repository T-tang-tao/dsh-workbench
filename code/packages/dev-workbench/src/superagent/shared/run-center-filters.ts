import type { RunCenterRunView } from './api.ts'

export type RunCenterFilter = 'all' | 'active' | 'attention' | 'terminal'
const terminalTicket = new Set(['COMPLETED', 'FAILED', 'CANCELLED'])
const sessionActive = (run: RunCenterRunView): boolean => run.sessionStatus === 'STARTING' || run.sessionStatus === 'RUNNING'

/** Keep summary and both client filters on the same projection. A stopped previous run is not a recoverable current Ticket. */
export function matchesRunFilter(run: RunCenterRunView, filter: RunCenterFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'terminal') return run.current === false
    ? run.assignmentStatus === 'ENDED' && !sessionActive(run)
    : run.current === true ? terminalTicket.has(run.ticketStatus) : run.endedAt !== undefined || terminalTicket.has(run.ticketStatus)
  if (filter === 'active') return run.current !== false && run.actions.canCancel && run.waitingOn !== 'queue' && run.ticketStatus !== 'READY'
  if (run.current === false) return run.assignmentStatus !== 'ENDED' || sessionActive(run) || run.resource?.status === 'failed' || run.resource?.status === 'leased'
  return run.actions.canResume || run.diagnostics.some(item => item.severity !== 'info')
}

const END_LABEL: Record<string, string> = { COMPLETED: '正常完成', FAILED: '失败结束', INTERRUPTED: '被中断', CANCELLED: '已取消', TIMEOUT: '超时' }
export function assignmentEndLabel(reason?: string): string { return END_LABEL[reason ?? ''] ?? '已结束（原因未记录）' }
export function historicalRunLabel(run: RunCenterRunView): string {
  return run.assignmentStatus === 'ENDED' && !sessionActive(run) ? assignmentEndLabel(run.assignmentEndReason) : '结束待确认'
}
