import { describe, expect, it } from 'vitest'
import {
  collectPendingResidualRisks,
  isFinalStageAcceptance,
  parseResidualRisks,
  synthesizeRiskDecisionNote,
  validateAndBuildRiskDecisions,
} from '../../src/superagent/host/residual-risks.ts'
import type { AssignmentRecord, ReportRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const baseTicket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-300',
  projectId: 'proj-1',
  projectRoot: '/p',
  title: 'Residual risk test',
  goal: 'Verify residual risk collection',
  kind: 'bug',
  sourceKind: 'chat',
  status: 'REVIEW',
  stage: 'delivery',
  stages: [
    { name: 'analysis', status: 'PASSED' },
    { name: 'development', status: 'PASSED' },
    { name: 'testing', status: 'PASSED' },
    { name: 'delivery', status: 'REVIEW' },
  ],
  acceptance: [{ acId: 'AC-1', text: 'works', status: 'pending' }],
  plan: [],
  autonomy: 'confirm',
  priority: 'P1',
  mode: 'async',
  attempt: 1,
  maxAttempts: 3,
  dependsOn: [],
  revision: 3,
  createdBy: 'owner',
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:10:00.000Z',
  links: [],
  ...over,
})

const makeAssignment = (over: Partial<AssignmentRecord> = {}): AssignmentRecord => ({
  assignmentId: 'asg-1',
  ticketId: 'SA-300',
  agentId: 'agent-developer',
  stage: 'development',
  stepId: 'step-dev',
  role: 'execute',
  instruction: 'implement',
  expectedOutput: 'code',
  status: 'ENDED',
  endReason: 'COMPLETED',
  sessionIds: ['s1'],
  currentSessionId: 's1',
  attempt: 1,
  createdAt: '2026-12-31T00:01:00.000Z',
  ...over,
})

const makeReport = (over: Partial<ReportRecord> = {}): ReportRecord => ({
  reportId: 'rep-1',
  ticketId: 'SA-300',
  assignmentId: 'asg-1',
  sessionId: 's1',
  state: 'ready',
  summary: 'done',
  evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
  deliverables: ['a.ts'],
  unresolved: [],
  createdAt: '2026-12-31T00:02:00.000Z',
  ...over,
})

describe('parseResidualRisks', () => {
  it('trims valid items and preserves optional fields', () => {
    const parsed = parseResidualRisks([
      { id: ' R-1 ', statement: ' 未验证大文件 ', impact: ' 可能慢 ', mitigation: ' 后续压测 ', severity: 'medium' },
      { id: 'R-2', statement: '依赖旧接口', impact: '降级可用' },
    ])
    expect(parsed).toEqual([
      { id: 'R-1', statement: '未验证大文件', impact: '可能慢', mitigation: '后续压测', severity: 'medium' },
      { id: 'R-2', statement: '依赖旧接口', impact: '降级可用' },
    ])
  })

  it('rejects duplicate ids, blank fields, invalid severity, and >24 items', () => {
    expect(() => parseResidualRisks([
      { id: 'R-1', statement: 'a', impact: 'b' },
      { id: 'R-1', statement: 'c', impact: 'd' },
    ])).toThrow(/重复/)
    expect(() => parseResidualRisks([{ id: 'R-1', statement: '   ', impact: 'b' }])).toThrow()
    expect(() => parseResidualRisks([{ id: 'R-1', statement: 'a', impact: '' }])).toThrow()
    expect(() => parseResidualRisks([{ id: 'R-1', statement: 'a', impact: 'b', severity: 'CRITICAL' }])).toThrow()
    const tooMany = Array.from({ length: 25 }, (_, i) => ({ id: `R-${i}`, statement: 's', impact: 'i' }))
    expect(() => parseResidualRisks(tooMany)).toThrow()
  })
})

describe('isFinalStageAcceptance', () => {
  it('returns true only when all other stages are PASSED', () => {
    expect(isFinalStageAcceptance(baseTicket())).toBe(true)
    expect(isFinalStageAcceptance(baseTicket({
      stage: 'development',
      stages: [
        { name: 'analysis', status: 'PASSED' },
        { name: 'development', status: 'REVIEW' },
        { name: 'delivery', status: 'PENDING' },
      ],
    }))).toBe(false)
    expect(isFinalStageAcceptance(baseTicket({
      stage: 'analysis',
      stages: [{ name: 'analysis', status: 'REVIEW' }],
    }))).toBe(true)
  })
})

describe('collectPendingResidualRisks', () => {
  it('aggregates across stages and orders deterministically', () => {
    const assignments = [
      makeAssignment({ assignmentId: 'asg-dev', stage: 'development', stepId: 'step-dev', attempt: 1 }),
      makeAssignment({ assignmentId: 'asg-del', stage: 'delivery', stepId: 'step-del', role: 'deliver', attempt: 2 }),
    ]
    const reports = [
      makeReport({
        reportId: 'rep-del', assignmentId: 'asg-del', createdAt: '2026-12-31T00:05:00.000Z',
        residualRiskDeclared: true,
        residualRisks: [{ id: 'R-DEL', statement: '未在 Linux 复测', impact: '路径大小写风险', severity: 'low' }],
      }),
      makeReport({
        reportId: 'rep-dev', assignmentId: 'asg-dev', createdAt: '2026-12-31T00:02:00.000Z',
        residualRiskDeclared: true,
        residualRisks: [{ id: 'R-DEV', statement: '内存缓存无上限', impact: '长时运行涨内存', severity: 'high' }],
      }),
    ]
    const pending = collectPendingResidualRisks(baseTicket(), reports, assignments)
    expect(pending.map(item => item.riskKey)).toEqual(['rep-dev:R-DEV', 'rep-del:R-DEL'])
    expect(pending[0].stage).toBe('development')
    expect(pending[1].stage).toBe('delivery')
  })

  it('supersedes prior attempt risks on rework of the same step bucket', () => {
    const assignments = [
      makeAssignment({ assignmentId: 'asg-dev-1', stage: 'development', stepId: 'step-dev', attempt: 1 }),
      makeAssignment({ assignmentId: 'asg-dev-2', stage: 'development', stepId: 'step-dev', attempt: 2 }),
    ]
    const reports = [
      makeReport({
        reportId: 'rep-1', assignmentId: 'asg-dev-1', createdAt: '2026-12-31T00:02:00.000Z',
        residualRiskDeclared: true,
        residualRisks: [{ id: 'R-1', statement: '旧风险', impact: '旧影响' }],
      }),
      makeReport({
        reportId: 'rep-2', assignmentId: 'asg-dev-2', createdAt: '2026-12-31T00:04:00.000Z',
        residualRiskDeclared: true,
        residualRisks: [],
      }),
    ]
    expect(collectPendingResidualRisks(baseTicket(), reports, assignments)).toEqual([])
  })

  it('retains declared risks when a later ready rework report omits its risk declaration', () => {
    const assignments = [
      makeAssignment({ assignmentId: 'asg-dev-1', stage: 'development', stepId: 'step-dev', attempt: 1 }),
      makeAssignment({ assignmentId: 'asg-dev-2', stage: 'development', stepId: 'step-dev', attempt: 2 }),
    ]
    const reports = [
      makeReport({ reportId: 'rep-1', assignmentId: 'asg-dev-1', residualRiskDeclared: true,
        residualRisks: [{ id: 'R-1', statement: 'risk', impact: 'impact' }] }),
      makeReport({ reportId: 'rep-2', assignmentId: 'asg-dev-2' }),
    ]
    expect(collectPendingResidualRisks(baseTicket(), reports, assignments).map(item => item.riskKey)).toEqual(['rep-1:R-1'])
  })

  it('ignores skipped stages, non-ready reports, incomplete/conflicted receipts, and legacy undeclared reports', () => {
    const ticket = baseTicket({
      stages: [
        { name: 'analysis', status: 'SKIPPED' },
        { name: 'development', status: 'PASSED' },
        { name: 'delivery', status: 'REVIEW' },
      ],
    })
    const assignments = [
      makeAssignment({ assignmentId: 'asg-ana', stage: 'analysis', stepId: 'step-ana', attempt: 1 }),
      makeAssignment({ assignmentId: 'asg-dev', stage: 'development', stepId: 'step-dev', attempt: 2 }),
      makeAssignment({ assignmentId: 'asg-del', stage: 'delivery', stepId: 'step-del', attempt: 3 }),
    ]
    const reports = [
      makeReport({ reportId: 'r-ana', assignmentId: 'asg-ana', residualRiskDeclared: true, residualRisks: [{ id: 'R-A', statement: 'a', impact: 'b' }] }),
      makeReport({ reportId: 'r-prog', assignmentId: 'asg-dev', state: 'progress', residualRiskDeclared: true, residualRisks: [{ id: 'R-P', statement: 'a', impact: 'b' }] }),
      makeReport({
        reportId: 'r-pending', assignmentId: 'asg-dev', residualRiskDeclared: true,
        residualRisks: [{ id: 'R-PEND', statement: 'a', impact: 'b' }],
        receipt: { intentHash: 'a'.repeat(64), baseRevision: 1, artifacts: [], artifactLinks: [], complete: false },
      }),
      makeReport({ reportId: 'r-legacy', assignmentId: 'asg-del' }),
    ]
    expect(collectPendingResidualRisks(ticket, reports, assignments)).toEqual([])
  })

  it('settles accepted riskKeys only from committed PASS receipts, not INCOMPLETE/FAIL receipts', () => {
    const assignments = [makeAssignment({ assignmentId: 'asg-dev', stage: 'development', stepId: 'step-dev', attempt: 1 })]
    const reports = [makeReport({
      reportId: 'rep-1', assignmentId: 'asg-dev', residualRiskDeclared: true,
      residualRisks: [
        { id: 'R-1', statement: '风险1', impact: '影响1' },
        { id: 'R-2', statement: '风险2', impact: '影响2' },
      ],
    })]
    const withIncomplete = baseTicket({
      humanDecisionReceipts: [{
        decidedBy: 'owner', requestId: 'req-1', ticketId: 'SA-300', projectId: 'proj-1', projectRoot: '/p',
        contextHash: 'a'.repeat(64), decision: 'INCOMPLETE', stageBefore: 'delivery', revisionBefore: 2,
        resultStage: 'delivery', resultRevision: 3, resultStatus: 'BLOCKED', decidedAt: '2026-12-31T00:05:00.000Z',
        intentHash: 'b'.repeat(64), eventMessage: 'back',
        riskDecisions: [{ riskKey: 'rep-1:R-1', action: 'accept', riskId: 'R-1', reportId: 'rep-1', stage: 'development', statement: '风险1' }],
      }],
    })
    expect(collectPendingResidualRisks(withIncomplete, reports, assignments).map(item => item.riskKey)).toEqual(['rep-1:R-1', 'rep-1:R-2'])

    const withPass = baseTicket({
      humanDecisionReceipts: [{
        decidedBy: 'owner', requestId: 'req-2', ticketId: 'SA-300', projectId: 'proj-1', projectRoot: '/p',
        contextHash: 'a'.repeat(64), decision: 'PASS', stageBefore: 'development', revisionBefore: 2,
        resultStage: 'delivery', resultRevision: 3, resultStatus: 'READY', decidedAt: '2026-12-31T00:05:00.000Z',
        intentHash: 'c'.repeat(64), eventMessage: 'pass',
        riskDecisions: [{ riskKey: 'rep-1:R-1', action: 'accept', riskId: 'R-1', reportId: 'rep-1', stage: 'development', statement: '风险1' }],
      }],
    })
    expect(collectPendingResidualRisks(withPass, reports, assignments).map(item => item.riskKey)).toEqual(['rep-1:R-2'])
  })
})

describe('validateAndBuildRiskDecisions & synthesizeRiskDecisionNote', () => {
  const pending = [{
    riskKey: 'rep-1:R-1', reportId: 'rep-1', assignmentId: 'asg-1', stage: 'development' as const,
    id: 'R-1', statement: '未测高并发', impact: '可能超时', reportedAt: '2026-12-31T00:02:00.000Z',
  }]

  it('builds snapshot records and synthesizes rework note for rejected/escalated items', () => {
    const records = validateAndBuildRiskDecisions(pending, [
      { riskKey: 'rep-1:R-1', action: 'escalate-unresolved', note: '必须补压测' },
    ])
    expect(records).toEqual([{
      riskKey: 'rep-1:R-1', action: 'escalate-unresolved', note: '必须补压测',
      riskId: 'R-1', reportId: 'rep-1', stage: 'development', statement: '未测高并发',
    }])
    const note = synthesizeRiskDecisionNote(records)
    expect(note).toContain('[R-1]')
    expect(note).toContain('未测高并发')
    expect(note).toContain('必须补压测')
  })

  it('rejects unknown or duplicate riskKeys', () => {
    expect(() => validateAndBuildRiskDecisions(pending, [{ riskKey: 'rep-1:UNKNOWN', action: 'accept' }])).toThrow(/未知|不存在/)
    expect(() => validateAndBuildRiskDecisions(pending, [
      { riskKey: 'rep-1:R-1', action: 'accept' },
      { riskKey: 'rep-1:R-1', action: 'reject' },
    ])).toThrow(/重复/)
  })
})
