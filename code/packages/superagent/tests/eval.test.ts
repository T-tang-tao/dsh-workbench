import { describe, expect, it } from 'vitest'
import { evaluate, type EvalInput } from '../src/host/eval.ts'
import type { AssignmentRecord, ReportRecord, SessionRecord, TicketRecord } from '../src/host/schema.ts'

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
