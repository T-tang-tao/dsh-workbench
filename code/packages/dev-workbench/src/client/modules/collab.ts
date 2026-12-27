/** REQ-006 驾驶舱待决投影，只读；不新增后端接口。 */
import type { CockpitTodo } from '../../shared/api.js'
import type { TicketView } from '../../superagent/shared/api.ts'
import { isPendingTicket, waitingInfo } from '../../superagent/client/collab.ts'

export interface PendingTicketInput {
  ticketId: string
  projectId: string
  title: string
  status?: TicketView['status']
  waitingOn?: string
  pendingApprovals: number
  updatedAt: string
}

export const WAITING_LABEL: Record<string, string> = {
  start: '等你启动', approval: '等你审批', review: '等你验收', human: '等你补充',
}
const WAITING_ACTION: Record<string, string> = {
  start: '查看启动条件', approval: '查看审批', review: '查看验收', human: '查看待补充项',
}

export const TICKET_TODO_SOURCE = 'ticket'
export const TIMEOUT_HOURS = 24

/** 同一 Ticket 只产一条；worker/queue/none 不纳入。 */
export function pendingTodos(inputs: readonly PendingTicketInput[], now: number, projectName: (id: string) => string): Array<CockpitTodo & { actionLabel: string }> {
  return inputs
    .filter(item => isPendingTicket(
      { waitingOn: item.waitingOn as never, updatedAt: item.updatedAt } as never,
      item.pendingApprovals,
    ))
    .map(item => {
      const wait = waitingInfo({ updatedAt: item.updatedAt } as never, now)
      const label = item.status === 'PAUSED' ? '等你恢复' : item.pendingApprovals > 0 ? '等你审批' : WAITING_LABEL[item.waitingOn ?? ''] ?? '等你处理'
      const waitText = wait.minutes === null ? '按最近更新时间：—'
        : wait.overdue ? `按最近更新时间：已等待 ${wait.hours} 小时 · 超时` : `按最近更新时间：${wait.minutes} 分钟`
      return {
        actionLabel: item.status === 'PAUSED' ? '查看恢复条件' : item.pendingApprovals > 0 ? '查看审批' : WAITING_ACTION[item.waitingOn ?? ''] ?? '查看任务',
        id: item.ticketId,
        title: item.title,
        source: TICKET_TODO_SOURCE,
        sourceLabel: '任务',
        projectId: item.projectId,
        projectName: projectName(item.projectId),
        module: `${label}${item.pendingApprovals > 0 ? ` · ${item.pendingApprovals} 项待审批` : ''}`,
        status: item.status ?? '',
        priority: '',
        at: item.updatedAt,
        atLabel: waitText,
        section: 'cockpit',
      } as unknown as CockpitTodo & { actionLabel: string }
    })
}
