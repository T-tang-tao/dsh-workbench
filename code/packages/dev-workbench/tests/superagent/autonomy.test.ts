import { describe, expect, it } from 'vitest'
import { autoAction, isHumanGate } from '../../src/superagent/host/autonomy.ts'

const base = {
  autonomy: 'auto' as const,
  status: 'REVIEW' as const,
  gate: 'PASS' as const,
  pendingApprovals: 0,
  attempt: 1,
  maxAttempts: 3,
}

describe('auto advance', () => {
  it('advances a passing review in auto mode', () => {
    expect(autoAction(base)).toBe('advance')
  })

  it('never advances while an approval is pending', () => {
    expect(autoAction({ ...base, pendingApprovals: 1 })).toBe('none')
  })

  it('does not advance a failing gate', () => {
    expect(autoAction({ ...base, gate: 'INCOMPLETE' })).toBe('none')
  })

  it('retries a retryable blocked ticket', () => {
    expect(autoAction({ ...base, status: 'BLOCKED', gate: 'FAIL', blockedReason: 'Agent 汇报失败' })).toBe('retry')
  })

  it('stops retrying at max attempts', () => {
    expect(autoAction({ ...base, status: 'BLOCKED', gate: 'FAIL', attempt: 2 })).toBe('retry')
    expect(autoAction({ ...base, status: 'BLOCKED', gate: 'FAIL', attempt: 3 })).toBe('none')
  })

  it('keeps policy and approval failures for a human', () => {
    expect(autoAction({ ...base, status: 'BLOCKED', gate: 'FAIL', blockedReason: '等待审批：command 被拒绝' })).toBe('none')
    expect(autoAction({ ...base, status: 'BLOCKED', gate: 'FAIL', blockedReason: '策略拒绝：git push' })).toBe('none')
    expect(isHumanGate('策略未授权')).toBe(true)
  })

  it('does nothing when the project is in confirm mode', () => {
    expect(autoAction({ ...base, autonomy: 'confirm' })).toBe('none')
  })

  it('does nothing after the ticket already completed', () => {
    expect(autoAction({ ...base, status: 'COMPLETED' })).toBe('none')
  })
})
