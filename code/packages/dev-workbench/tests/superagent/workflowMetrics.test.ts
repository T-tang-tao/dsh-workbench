import { describe, expect, it } from 'vitest'
import { assessWorkflow } from '../../src/superagent/host/workflow-metrics.ts'
import type { AssignmentRecord, EvalRecord, ReviewRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const at = (minute: number) => `2026-12-07T10:${String(minute).padStart(2, '0')}:00.000Z`
function ticket(ticketId: string, status: TicketRecord['status'] = 'COMPLETED', completedAt = at(20)): TicketRecord {
  return {
    ticketId, status, completedAt, createdAt: at(0), updatedAt: completedAt,
    projectId: 'p', projectRoot: '/p', title: 'task', goal: 'task', kind: 'bug', sourceKind: 'manual',
    stage: 'development', stages: [], acceptance: [], plan: [], autonomy: 'manual', priority: 'P1',
    mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'ui', links: [],
  }
}
function assignment(ticketId: string, assignmentId: string, role: AssignmentRecord['role'] = 'execute'): AssignmentRecord {
  return {
    assignmentId, ticketId, agentId: role === 'review' ? 'reviewer' : 'worker', stage: 'development',
    startedAt: at(5), createdAt: at(4), role, instruction: 'work', expectedOutput: 'report',
    status: 'ENDED', sessionIds: [`S-${assignmentId}`], attempt: 1,
  }
}
function evaluation(evalId: string, ticketId: string, assignmentId: string, gate: EvalRecord['gate'], createdAt: string): EvalRecord {
  return { evalId, ticketId, assignmentId, gate, createdAt, stage: 'development', checks: [], summary: '' }
}
function review(reviewId: string, assignmentId: string, targetKind: ReviewRecord['targetKind'], result: ReviewRecord['result'], createdAt: string): ReviewRecord {
  return {
    reviewId, ticketId: 'T1', assignmentId, sessionId: `S-${assignmentId}`, stage: 'development',
    reviewerAgentId: 'reviewer', targetKind, result, createdAt, summary: '', findings: [], round: 1,
  }
}

describe('ledger-derived workflow assessments', () => {
  it('does not count an evaluator retry or a mismatched reviewer as a first pass', () => {
    const a1 = assignment('T1', 'A1')
    const a2 = assignment('T1', 'A2', 'review')
    const sessions: SessionRecord[] = [{
      sessionId: 'S-A2', assignmentId: 'A2', ticketId: 'T1', agentId: 'reviewer',
      preset: 'code-reviewer', status: 'SUCCEEDED', startedAt: at(9),
    }]
    const first = assessWorkflow([ticket('T1'), ticket('T2', 'BLOCKED')], {
      assignments: [a1, a2],
      sessions,
      evals: [
        evaluation('E1', 'T1', 'A1', 'PASS', at(10)),
        evaluation('E2', 'T1', 'A1', 'INCOMPLETE', at(6)),
        evaluation('E3', 'T1', 'A2', 'PASS', at(5)),
        evaluation('E4', 'T2', 'A1', 'PASS', at(7)),
      ],
      reviews: [
        review('R1', 'A2', 'code', 'PASS', at(15)),
        review('R2', 'A2', 'code', 'NEEDS_FIX', at(10)),
        { ...review('R3', 'A2', 'code', 'PASS', at(8)), sessionId: 'not-the-review-session' },
      ],
    })
    expect(first).toMatchObject({
      openBlockedTickets: 1, firstExecutionEval: { observed: 1, passed: 0 },
      firstReview: { code: { observed: 1, passed: 0 }, requirement: { observed: 0, passed: 0 } },
      reviewedTickets: 1, requestedReworkTickets: 1, cycleSampleCount: 1,
    })
    expect(first.medianCycleTimeMs).toBeUndefined()
  })

  it('counts confirmed dispatch samples and accepted stage visits without filling historical gaps', () => {
    const measured = ticket('T1')
    measured.stages = [
      { name: 'analysis', status: 'PASSED', enteredAt: at(0), acceptedAt: at(3) },
      { name: 'development', status: 'PASSED', enteredAt: at(3), acceptedAt: at(20) },
      { name: 'testing', status: 'PASSED' },
    ]
    const result = assessWorkflow([measured], {
      assignments: [
        { ...assignment('T1', 'A1'), sessionIds: ['first', 'retry'], dispatchTimings: [
          { queuedAt: at(1), preparedAt: at(4), confirmedAt: at(5) },
          { queuedAt: at(6), preparedAt: at(8), confirmedAt: at(9) },
        ] },
        { ...assignment('T1', 'A2'), dispatchTimings: [
          { preparedAt: at(11), confirmedAt: at(10) },
          { preparedAt: at(8), confirmedAt: at(10) },
        ] },
        assignment('T1', 'old'),
        { ...assignment('foreign', 'X'), dispatchTimings: [{ queuedAt: at(1), preparedAt: at(2), confirmedAt: at(3) }] },
      ],
      sessions: [], evals: [], reviews: [],
    })
    expect(result.dispatchLatency).toEqual({ sampleCount: 3, medianMs: 60_000 })
    expect(result.queueWait).toEqual({ sampleCount: 2 })
    expect(result.stageDwell).toEqual([
      { stage: 'analysis', sampleCount: 1 },
      { stage: 'development', sampleCount: 1 },
    ])
  })

  it('excludes ambiguous first timestamps and reused attempts from the cycle sample', () => {
    const slots = [ticket('T1', 'COMPLETED', at(10)), ticket('T2'), ticket('T3', 'COMPLETED', at(30)), ticket('T4', 'COMPLETED', at(7))]
    const result = assessWorkflow(slots, {
      assignments: [
        assignment('T1', 'A1'), assignment('T2', 'A2'), assignment('T3', 'A3'),
        { ...assignment('T4', 'A4'), sessionIds: ['earlier', 'later'] },
      ],
      sessions: [],
      evals: [evaluation('E1', 'T1', 'A1', 'PASS', at(6)), evaluation('E2', 'T1', 'A1', 'FAIL', at(6))],
      reviews: [],
    })
    expect(result.firstExecutionEval).toEqual({ observed: 0, passed: 0 })
    expect(result.cycleSampleCount).toBe(3)
    expect(result.medianCycleTimeMs).toBe(15 * 60 * 1000)
  })
})
