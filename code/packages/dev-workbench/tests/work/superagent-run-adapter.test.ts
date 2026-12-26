import { describe, expect, it } from 'vitest'
import type { LegacySuperagentExecutionSnapshot } from '../../src/shared/ports.ts'
import type { Run } from '../../src/work/model.ts'
import { projectSuperagentRun } from '../../src/work/superagent-run-adapter.ts'

const run = (overrides: Partial<Run> = {}): Run => ({
  runId: '00000000-0000-4000-8000-000000000101',
  workId: '00000000-0000-4000-8000-000000000102',
  stepId: '00000000-0000-4000-8000-000000000103',
  executorType: 'agent',
  status: 'queued',
  attempt: 1,
  ticketId: 'ticket-1',
  logRefs: [],
  evidenceRefs: [],
  metrics: {},
  archiveComplete: false,
  idempotencyKey: 'agent-run-test-001',
  idempotencyPayloadHash: 'a'.repeat(64),
  statusHistory: [],
  createdAt: '2026-11-18T10:00:00.000Z',
  updatedAt: '2026-11-18T10:00:00.000Z',
  revision: 1,
  ...overrides,
})

const snapshot = (overrides: Partial<LegacySuperagentExecutionSnapshot> = {}): LegacySuperagentExecutionSnapshot => ({
  ticket: { ticketId: 'ticket-1', status: 'IN_PROGRESS', revision: 4, activeAssignmentId: 'assignment-1' },
  assignments: [{
    assignmentId: 'assignment-1', status: 'RUNNING', currentSessionId: 'session-1',
    startedAt: '2026-11-18T10:01:00.000Z',
  }],
  sessions: [{
    sessionId: 'session-1', assignmentId: 'assignment-1', status: 'RUNNING',
    startedAt: '2026-11-18T10:01:00.000Z',
  }],
  reports: [],
  reviews: [],
  ...overrides,
})

describe('SuperAgent Run adapter', () => {
  it('keeps a failed Run pinned when its assignment retries in another session', () => {
    const source = snapshot()
    const first = source.sessions[0]!
    source.sessions.push({ ...first, sessionId: 'retry' })
    source.assignments[0]!.currentSessionId = 'retry'
    const createdAt = '2026-11-18T10:05:00.000Z'
    for (const session of source.sessions) {
      const { sessionId, assignmentId } = session
      source.reports.push({ sessionId, assignmentId, createdAt, reportId: 'report-' + sessionId, state: 'ready' })
      source.reviews.push({ sessionId, assignmentId, createdAt, reviewId: 'review-' + sessionId, result: 'PASS' })
    }
    source.eval = { evalId: 'unscoped', assignmentId: first.assignmentId, createdAt }
    const pinned = run({ status: 'failed', assignmentId: first.assignmentId, sessionId: first.sessionId })
    expect(projectSuperagentRun(pinned, source)).toEqual({ evidence: [] })
    const retry = projectSuperagentRun(run({ assignmentId: first.assignmentId, sessionId: 'retry' }), source)
    expect(retry.evidence.map(item => item.sourceId)).toEqual(['report-retry', 'review-retry'])
    source.sessions.shift()
    expect(projectSuperagentRun(pinned, source)).toEqual({ evidence: [] })
  })

  it.each([
    ['FAILED', 'failed'], ['TIMED_OUT', 'timed_out'], ['INTERRUPTED', 'interrupted'], ['CANCELLED', 'canceled'],
  ] as const)('settles an unrefreshed Run from its bound %s Session after reassignment to another Session', (sessionStatus, runStatus) => {
    const source = snapshot()
    const first = source.sessions[0]!
    first.status = sessionStatus
    first.endedAt = '2026-11-18T10:02:00.000Z'
    first.error = 'original session failure'
    source.assignments[0]!.currentSessionId = 'retry'
    source.assignments[0]!.status = 'RUNNING'
    source.sessions.push({ ...first, sessionId: 'retry', status: 'RUNNING', endedAt: undefined, error: 'new session error' })
    source.reports.push({ reportId: 'new-report', assignmentId: first.assignmentId, sessionId: 'retry', state: 'ready', createdAt: '2026-11-18T10:04:00.000Z' })
    const pinned = run({ status: 'running', assignmentId: first.assignmentId, sessionId: first.sessionId, startedAt: first.startedAt })
    expect(projectSuperagentRun(pinned, source)).toEqual({ targetStatus: runStatus, endedAt: first.endedAt, errorSummary: 'original session failure', evidence: [] })
    expect(projectSuperagentRun({ ...pinned, status: 'failed' }, source)).toEqual({ evidence: [] })
  })

  it.each(['SUCCEEDED', 'RUNNING', 'STARTING'] as const)('does not infer a terminal Run outcome from a superseded %s Session', status => {
    const source = snapshot()
    source.sessions[0]!.status = status
    source.assignments[0]!.currentSessionId = 'retry'
    source.sessions.push({ ...source.sessions[0]!, sessionId: 'retry', status: 'FAILED' })
    expect(projectSuperagentRun(run({ status: 'running', assignmentId: 'assignment-1', sessionId: 'session-1' }), source)).toEqual({ evidence: [] })
  })
  it('records a matched scenario dispatch once without fabricating legacy evidence', () => {
    const source = snapshot()
    const trace = { planFingerprint: 'a'.repeat(64), stepId: 'step-1', scenarioIds: ['testing'], agentId: 'agent-test-developer', preset: 'dev-workbench' }
    source.assignments[0].scenarioExecution = trace
    source.sessions[0].scenarioExecution = trace
    const projected = projectSuperagentRun(run(), source)
    expect(projected.evidence).toEqual([expect.objectContaining({
      kind: 'log', sourceId: 'session-1',
      metadata: expect.objectContaining({ planFingerprint: trace.planFingerprint, scenarioIds: ['testing'], stepId: 'step-1' }),
    })])
    expect(projectSuperagentRun(run({ evidenceRefs: projected.evidence }), source).evidence).toEqual([])
    source.sessions[0].scenarioExecution = { ...trace, stepId: 'another-step' }
    expect(projectSuperagentRun(run(), source).evidence).toEqual([])
  })

  it('maps the active Assignment and Session to a running Work Run', () => {
    const projected = projectSuperagentRun(run(), snapshot())
    expect(projected).toMatchObject({
      targetStatus: 'running',
      assignmentId: 'assignment-1',
      sessionId: 'session-1',
      startedAt: '2026-11-18T10:01:00.000Z',
      evidence: [],
    })
  })

  it('maps terminal Assignment outcomes without treating Ticket status alone as execution evidence', () => {
    const completed = projectSuperagentRun(run(), snapshot({
      ticket: { ticketId: 'ticket-1', status: 'COMPLETED', revision: 8 },
      assignments: [{
        assignmentId: 'assignment-1', status: 'ENDED', endReason: 'COMPLETED',
        currentSessionId: 'session-1', endedAt: '2026-11-18T10:03:00.000Z',
      }],
      sessions: [{
        sessionId: 'session-1', assignmentId: 'assignment-1', status: 'SUCCEEDED',
        startedAt: '2026-11-18T10:01:00.000Z', endedAt: '2026-11-18T10:03:00.000Z',
      }],
    }))
    expect(completed.targetStatus).toBe('succeeded')
    expect(completed.endedAt).toBe('2026-11-18T10:03:00.000Z')

    const blocked = projectSuperagentRun(run(), snapshot({
      ticket: { ticketId: 'ticket-1', status: 'BLOCKED', revision: 5 },
      assignments: [],
      sessions: [],
    }))
    expect(blocked.targetStatus).toBe('rejected')
  })

  it('uses a terminal Session result when Assignment persistence is still catching up', () => {
    const projected = projectSuperagentRun(run(), snapshot({
      assignments: [{
        assignmentId: 'assignment-1', status: 'RUNNING', currentSessionId: 'session-1',
      }],
      sessions: [{
        sessionId: 'session-1', assignmentId: 'assignment-1', status: 'FAILED',
        startedAt: '2026-11-18T10:01:00.000Z', endedAt: '2026-11-18T10:02:00.000Z',
        error: 'Agent process exited',
      }],
    }))
    expect(projected.targetStatus).toBe('failed')
    expect(projected.errorSummary).toBe('Agent process exited')
  })

  it('does not mix snapshots from a different Ticket', () => {
    expect(projectSuperagentRun(run({ ticketId: 'other-ticket' }), snapshot())).toEqual({ evidence: [] })
  })

  it('keeps a pinned Run untouched when its Assignment is missing', () => {
    const projected = projectSuperagentRun(run({
      assignmentId: 'assignment-older', sessionId: 'session-older', status: 'running',
    }), snapshot({
      reports: [{ reportId: 'other-report', assignmentId: 'assignment-1', sessionId: 'session-1', state: 'ready', createdAt: '2026-11-18T10:03:00.000Z' }],
    }))
    expect(projected).toEqual({ evidence: [] })
  })

  it('does not use a Session belonging to a different Assignment', () => {
    const projected = projectSuperagentRun(run({ assignmentId: 'assignment-1' }), snapshot({
      sessions: [{ sessionId: 'session-1', assignmentId: 'assignment-other', status: 'FAILED', error: 'wrong attempt' }],
    }))
    expect(projected).toMatchObject({ targetStatus: 'running', assignmentId: 'assignment-1' })
    expect(projected.sessionId).toBeUndefined()
    expect(projected.errorSummary).toBeUndefined()
  })

  it('does not attach evidence belonging to an earlier Assignment', () => {
    const projected = projectSuperagentRun(run(), snapshot({
      assignments: [
        { assignmentId: 'assignment-old', status: 'ENDED', endReason: 'FAILED' },
        { assignmentId: 'assignment-1', status: 'RUNNING', currentSessionId: 'session-1' },
      ],
      reports: [
        { reportId: 'report-old', assignmentId: 'assignment-old', sessionId: 'session-old', state: 'failed', createdAt: '2026-11-18T09:00:00.000Z' },
        { reportId: 'report-current', assignmentId: 'assignment-1', sessionId: 'session-1', state: 'progress', createdAt: '2026-11-18T10:01:00.000Z' },
      ],
    }))
    expect(projected.evidence.map(item => item.sourceId)).toEqual(['report-current'])
  })

  it('projects Report, Eval and Review references without copying their content', () => {
    const projected = projectSuperagentRun(run(), snapshot({
      reports: [{ reportId: 'report-1', assignmentId: 'assignment-1', sessionId: 'session-1', state: 'ready', createdAt: '2026-11-18T10:03:00.000Z' }],
      eval: { evalId: 'eval-1', assignmentId: 'assignment-1', createdAt: '2026-11-18T10:04:00.000Z' },
      reviews: [{ reviewId: 'review-1', assignmentId: 'assignment-1', sessionId: 'session-1', result: 'PASS', createdAt: '2026-11-18T10:05:00.000Z' }],
    }))
    expect(projected.evidence.map(item => [item.kind, item.sourceId])).toEqual([
      ['report', 'report-1'], ['eval', 'eval-1'], ['review', 'review-1'],
    ])
    expect(projected.evidence.every(item => item.sourceSystem === 'superagent' && item.locator.startsWith('superagent://'))).toBe(true)
    expect(projected.evidence[0]).not.toHaveProperty('summary')
  })

  it('does not emit duplicate evidence references on subsequent refreshes', () => {
    const initial = run({
      evidenceRefs: [{
        evidenceId: '00000000-0000-4000-8000-000000000201',
        kind: 'report', sourceSystem: 'superagent', sourceId: 'report-1',
        locator: 'superagent://tickets/ticket-1/reports/report-1',
        createdAt: '2026-11-18T10:03:00.000Z', metadata: {},
      }],
    })
    const projected = projectSuperagentRun(initial, snapshot({
      reports: [{ reportId: 'report-1', assignmentId: 'assignment-1', sessionId: 'session-1', state: 'ready', createdAt: '2026-11-18T10:03:00.000Z' }],
    }))
    expect(projected.evidence).toEqual([])
  })
})
