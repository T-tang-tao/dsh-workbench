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

/** 自主决策结果。服务层负责把决策映射为具体动作。 */
export type DecisionKind =
  | 'CONTINUE'
  | 'DISPATCH'
  | 'RETRY'
  | 'REPAIR'
  | 'RE_REVIEW'
  | 'RE_TEST'
  | 'REPLAN'
  | 'WAIT_APPROVAL'
  | 'WAIT_USER'
  | 'COMPLETE'
  | 'BLOCK'
  | 'NONE'

export interface Decision {
  kind: DecisionKind
  reason: string
}

export interface DecideInput extends AutoDecisionInput {
  /** 本阶段下一个待执行步骤；为空表示本阶段步骤已全部通过。 */
  nextStep?: { id: string; role: string }
  /** 最近一次执行/审核步骤的角色，用于区分返工目标。 */
  lastRole?: string
  reviewOutcome?: 'PASS' | 'NEEDS_FIX' | 'BLOCKED' | 'STALE' | 'MISSING'
  reviewRetries?: number
  maxReviewRetries?: number
  /** 连续两轮 NEEDS_FIX 的阻断问题指纹完全相同：返工没有改动被审内容。 */
  repeatFindings?: boolean
  testRetries?: number
  maxTestRetries?: number
  autoRetry?: boolean
}

const BLOCKING = ['BLOCKER', 'CRITICAL', 'MAJOR']

export interface FindingLike {
  severity: string
  category: string
  file?: string
  line?: number
  problem: string
}

/**
 * 阻断问题指纹：只取阻断级 findings，按 severity|category|file|line|problem
 * 归一化后排序拼接。两轮指纹相同说明返工没有碰到被指出的问题。
 */
export function findingsFingerprint(findings: readonly FindingLike[]): string {
  return findings
    .filter(item => BLOCKING.includes(item.severity))
    .map(item => [item.severity, item.category, (item.file ?? '').trim(), item.line ?? '', item.problem.trim().replace(/\s+/g, ' ')].join('|'))
    .sort()
    .join('\n')
}

function decideReview(input: DecideInput): Decision {
  if (input.gate === 'PASS') {
    if (input.nextStep) return { kind: 'DISPATCH', reason: `下一步：${input.nextStep.role}（${input.nextStep.id}）` }
    return { kind: 'CONTINUE', reason: '本阶段验收与审核均通过，进入下一阶段' }
  }
  if (input.reviewOutcome === 'STALE' || input.reviewOutcome === 'MISSING') {
    const retries = input.reviewRetries ?? 0
    const max = input.maxReviewRetries ?? 2
    if (retries < max) return { kind: 'RE_REVIEW', reason: input.reviewOutcome === 'STALE' ? '审核未绑定最新提交' : '缺少审核记录' }
    return { kind: 'WAIT_USER', reason: `已重新审核 ${retries} 次仍未通过，需要人工判断` }
  }
  if (input.gate === 'FAIL') return { kind: 'WAIT_USER', reason: '存在硬失败（未解决项或会话失败），需要人工处理' }
  return { kind: 'WAIT_USER', reason: '验收证据不完整，需要人工补齐' }
}

function decideBlocked(input: DecideInput): Decision {
  if (isHumanGate(input.blockedReason)) return { kind: 'WAIT_APPROVAL', reason: input.blockedReason ?? '等待审批或授权' }
  if (input.reviewOutcome === 'NEEDS_FIX') {
    if (input.repeatFindings) {
      return { kind: 'BLOCK', reason: '同一批阻断问题连续两轮未修复，停止自动返工，需要人工介入' }
    }
    const retries = input.reviewRetries ?? 0
    const max = input.maxReviewRetries ?? 2
    if (retries < max) return { kind: 'REPAIR', reason: `审核要求修复（第 ${retries + 1}/${max} 次返工）` }
    return { kind: 'BLOCK', reason: `审核返工 ${retries} 次仍未通过，需要人工介入` }
  }
  if (input.attempt >= input.maxAttempts) {
    return { kind: 'BLOCK', reason: `已执行 ${input.attempt} 次，达到上限 ${input.maxAttempts}` }
  }
  if (input.lastRole === 'review' && (input.reviewOutcome === 'MISSING' || input.reviewOutcome === 'STALE')) {
    const retries = input.reviewRetries ?? 0
    const max = input.maxReviewRetries ?? 2
    if (retries < max) {
      return {
        kind: 'RE_REVIEW',
        reason: input.reviewOutcome === 'STALE' ? '审核未绑定最新提交，重新审核' : '审核记录缺失，重新审核',
      }
    }
    return { kind: 'BLOCK', reason: `已重新审核 ${retries} 次仍无有效审核记录，需要人工介入` }
  }
  if (input.lastRole === 'review') {
    return { kind: 'WAIT_USER', reason: '审核已提交但验收证据不完整，需要人工补齐' }
  }
  if (input.lastRole === 'test') {
    const retries = input.testRetries ?? 0
    const max = input.maxTestRetries ?? 2
    if (retries < max) return { kind: 'REPAIR', reason: `测试未通过（第 ${retries + 1}/${max} 次返工）` }
    return { kind: 'BLOCK', reason: `测试返工 ${retries} 次仍未通过，需要人工介入` }
  }
  if (input.autoRetry === false) return { kind: 'WAIT_USER', reason: '项目策略禁止自动重试' }
  return { kind: 'RETRY', reason: '执行失败，自动重试' }
}

/**
 * 决策引擎：只给出「下一步做什么」，不执行任何动作。
 * 非 auto 模式一律交给人；审批、授权、硬失败永远不自动越过。
 */
export function decideNext(input: DecideInput): Decision {
  if (input.autonomy !== 'auto') return { kind: 'NONE', reason: '非自主模式，等待人工推进' }
  if (input.status === 'COMPLETED') return { kind: 'COMPLETE', reason: '任务已完成' }
  if (input.pendingApprovals > 0) return { kind: 'WAIT_APPROVAL', reason: '存在待审批事项' }
  if (input.status === 'REVIEW') return decideReview(input)
  if (input.status === 'BLOCKED') return decideBlocked(input)
  return { kind: 'NONE', reason: '当前状态不需要自主决策' }
}
