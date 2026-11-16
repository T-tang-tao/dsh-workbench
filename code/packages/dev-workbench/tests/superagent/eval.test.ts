import { describe, expect, it } from 'vitest'
import { evaluate, type EvalInput } from '../../src/superagent/host/eval.ts'
import type { AssignmentRecord, ReportRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis',
  sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'analysis',
  stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }, { acId: 'AC-2', text: 'b', status: 'pending' }],
  plan: [{ id: 's1', title: 'x', stage: 'analysis', agentId: 'agent-product', instruction: 'i' }],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  ...over,
})

const assignment: AssignmentRecord = {
  assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stage: 'analysis', instruction: 'i',
  expectedOutput: 'o', status: 'RUNNING', sessionIds: ['s1'], currentSessionId: 's1', attempt: 1, createdAt: '2026-11-03T00:00:00.000Z',
}
const session: SessionRecord = { sessionId: 's1', assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', preset: 'x', status: 'SUCCEEDED', startedAt: '2026-11-03T00:00:00.000Z' }
const report = (over: Partial<ReportRecord> = {}): ReportRecord => ({
  reportId: 'r1', ticketId: 'SA-1', assignmentId: 'asg-1', sessionId: 's1', state: 'ready', summary: 'done',
  evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: 'x' }, { acId: 'AC-2', kind: 'file', locator: 'README.md', note: 'y' }],
  deliverables: [], unresolved: [], createdAt: '2026-11-03T00:00:00.000Z', ...over,
})
const input = (over: Partial<EvalInput> = {}): EvalInput => ({
  ticket: ticket(), assignment, report: report(), session, pendingApproval: false, policyVersion: 1, expectedPolicyVersion: 1, runs: [], ...over,
})

describe('evaluate', () => {
  it('passes when every acceptance item has evidence', () => {
    const result = evaluate(input())
    expect(result.gate).toBe('PASS')
    expect(result.checks.find(c => c.name === 'acceptance-evidence')?.ok).toBe(true)
  })

  it('is incomplete when evidence is missing', () => {
    const result = evaluate(input({ report: report({ evidence: [{ acId: 'AC-1', kind: 'file', locator: 'x', note: 'x' }] }) }))
    expect(result.gate).toBe('INCOMPLETE')
    expect(result.checks.find(c => c.name === 'acceptance-evidence')?.ok).toBe(false)
  })

  it('fails when the worker reports unresolved problems', () => {
    const result = evaluate(input({ report: report({ unresolved: ['blocked'] }) }))
    expect(result.gate).toBe('FAIL')
  })

  it('fails when the session ended unsuccessfully', () => {
    const result = evaluate(input({ session: { ...session, status: 'FAILED' } }))
    expect(result.gate).toBe('FAIL')
  })

  it('does not accept a test claim without a formal passing run', () => {
    const testTicket = ticket({ stage: 'testing', acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }] })
    const testReport = report({
      evidence: [{ acId: 'AC-1', kind: 'test', locator: 'run:run-1', note: '测试通过' }],
      deliverables: ['report.md'],
    })
    const missing = evaluate(input({ ticket: testTicket, report: testReport, runs: [] }))
    expect(missing.gate).toBe('INCOMPLETE')
    expect(missing.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    const passed = evaluate(input({ ticket: testTicket, report: testReport, runs: [{ taskId: 'run-1', archiveComplete: true, effectivePass: true }] }))
    expect(passed.gate).toBe('PASS')
  })
})

describe('交付汇总审核的 AC 覆盖门禁', () => {
  const HEAD = 'head1'
  const deliveryTicket = (): TicketRecord => ticket({
    stage: 'delivery',
    acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }, { acId: 'AC-2', text: 'b', status: 'pending' }],
    plan: [{
      id: 'step-delivery-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer',
      instruction: 'i', role: 'review', reviewTarget: 'integration', status: 'PENDING',
    }],
  })
  const integration = (over: Record<string, unknown> = {}) => ({
    reviewId: 'rv-int', ticketId: 'SA-1', assignmentId: 'asg-1', sessionId: 's1', stage: 'delivery' as const,
    reviewerAgentId: 'agent-code-reviewer', targetKind: 'integration' as const, result: 'PASS' as const,
    summary: '通过', findings: [], round: 1, commit: HEAD,
    coverage: [{ acId: 'AC-1', status: 'covered' as const }, { acId: 'AC-2', status: 'covered' as const }],
    createdAt: '2026-11-05T00:00:00.000Z', ...over,
  })
  const reviewInput = (over: Record<string, unknown> = {}) => input({
    ticket: deliveryTicket(),
    assignment: { ...assignment, stage: 'delivery', role: 'review', agentId: 'agent-code-reviewer' },
    requiredReviews: ['integration'],
    reviews: [integration(over)],
    headCommit: HEAD,
  })

  it('汇总审核通过、绑定当前提交且每条 AC 都 covered 时通过', () => {
    const result = evaluate(reviewInput())
    expect(result.checks.find(c => c.name === 'integration-review')?.ok).toBe(true)
    expect(result.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(true)
    expect(result.checks.find(c => c.name === 'integration-commit')?.ok).toBe(true)
    expect(result.gate).toBe('PASS')
  })

  it('缺汇总审核、结论非 PASS 或 AC 未全覆盖时拒绝放行', () => {
    const missing = evaluate(input({
      ticket: deliveryTicket(),
      assignment: { ...assignment, stage: 'delivery', role: 'review', agentId: 'agent-code-reviewer' },
      requiredReviews: ['integration'], reviews: [], headCommit: HEAD,
    }))
    expect(missing.checks.find(c => c.name === 'integration-review')?.ok).toBe(false)
    expect(missing.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(false)

    const needsFix = evaluate(reviewInput({ result: 'NEEDS_FIX' }))
    expect(needsFix.checks.find(c => c.name === 'integration-review')?.ok).toBe(false)

    const partial = evaluate(reviewInput({ coverage: [{ acId: 'AC-1', status: 'covered' }, { acId: 'AC-2', status: 'partial' }] }))
    expect(partial.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(false)
    expect(partial.gate).toBe('INCOMPLETE')
  })

  it('汇总审核对应旧提交时拒绝放行', () => {
    const stale = evaluate(reviewInput({ commit: 'old999' }))
    expect(stale.checks.find(c => c.name === 'integration-commit')?.ok).toBe(false)
    expect(stale.gate).toBe('INCOMPLETE')
  })
})
