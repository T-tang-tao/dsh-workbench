import type { Autonomy, EvalGate, TicketStatus } from '../shared/api.ts'

export type AutoAction = 'advance' | 'retry' | 'none'

export interface AutoDecisionInput {
  autonomy: Autonomy
  status: TicketStatus
  gate?: EvalGate
  pendingApprovals: number
  attempt: number
  maxAttempts: number
  blockedReason?: string
}

/** Approval, policy and hard failures always wait for a human, even in auto mode. */
export function isHumanGate(reason?: string): boolean {
  return /等待审批|策略拒绝|策略未授权|权限|硬性/.test(reason ?? '')
}

export function autoAction(input: AutoDecisionInput): AutoAction {
  if (input.autonomy !== 'auto') return 'none'
  if (input.pendingApprovals > 0) return 'none'
  if (input.status === 'REVIEW') return input.gate === 'PASS' ? 'advance' : 'none'
  if (input.status !== 'BLOCKED') return 'none'
  if (input.attempt >= input.maxAttempts) return 'none'
  if (isHumanGate(input.blockedReason)) return 'none'
  return 'retry'
}
