import { describe, expect, it } from 'vitest'
import { buildRunCenter, redactRunCenterText } from '../../src/superagent/host/run-center.ts'

const project = { id: 'p1', name: 'Demo', projectRoot: 'C:/demo' }

function source(overrides: Record<string, unknown> = {}) {
  return {
    tickets: [{
      ticketId: 'T-1', projectId: 'p1', projectRoot: 'C:/demo', title: '编译项目', goal: '验证构建', kind: 'development', sourceKind: 'manual',
      status: 'IN_PROGRESS', stage: 'development', stages: [], acceptance: [], plan: [], autonomy: 'confirm', priority: 'P1', mode: 'async', attempt: 1, maxAttempts: 3,
      dependsOn: [], activeAssignmentId: 'A-1', activeStepId: 'step-1', revision: 4, createdBy: 'ui', createdAt: '2026-11-21T10:00:00.000Z', updatedAt: '2026-11-21T10:01:00.000Z', links: [],
      ...overrides,
    }],
    assignments: [{
      assignmentId: 'A-1', ticketId: 'T-1', agentId: 'agent-dev', stage: 'development', instruction: 'build', expectedOutput: 'report', status: 'RUNNING', stepId: 'step-1', role: 'execute', sessionIds: ['S-1'], currentSessionId: 'S-1', attempt: 1,
      createdAt: '2026-11-21T10:00:00.000Z', startedAt: '2026-11-21T10:00:05.000Z', deadlineAt: '2026-11-21T10:10:05.000Z', isolationId: 'I-1',
    }],
    sessions: [{ sessionId: 'S-1', assignmentId: 'A-1', ticketId: 'T-1', agentId: 'agent-dev', preset: 'developer', status: 'RUNNING', startedAt: '2026-11-21T10:00:10.000Z', isolationId: 'I-1', executionRoot: 'C:/tmp/sa/T-1' }],
    isolations: [{ isolationId: 'I-1', ticketId: 'T-1', assignmentId: 'A-1', sessionId: 'S-1', projectRoot: 'C:/demo', repoRoot: 'C:/demo', executionRoot: 'C:/tmp/sa/T-1', worktreePath: 'C:/tmp/sa/T-1', dataRoot: 'C:/tmp/sa/T-1/data', reportRoot: 'C:/tmp/sa/T-1/reports', port: 3101, env: { DSH_RUN_PORT: '3101' }, intent: 'write', mode: 'worktree', status: 'leased', cleanup: 'on-complete', createdAt: '2026-11-21T10:00:05.000Z' }],
    reports: [],
    events: [{ eventId: 'E-1', ticketId: 'T-1', at: '2026-11-21T10:00:11.000Z', type: 'session.started', message: 'worker started' }],
    now: '2026-11-21T10:01:00.000Z',
  }
}

describe('P6-004 Run Center projection', () => {
  it('redacts local absolute paths and secrets without hiding relative locators or HTTPS URLs', () => {
    const source = String.raw`path=D:\private\workspace\secret.txt; quoted="C:\Users\Jane Doe\project\file.txt"; unc=\\server\share\local.txt; posix=/home/private/example; file=file:///C:/Users/private.txt; docs/requirements.yaml:12; https://example.com/a/b; token=secret123`
    const result = redactRunCenterText(source)
    expect(result).not.toMatch(/private|Jane Doe|server\\share|secret123/)
    expect(result).toContain('[REDACTED_PATH]')
    expect(result).toContain('docs/requirements.yaml:12')
    expect(result).toContain('https://example.com/a/b')
    expect(source).toContain('secret123')
  })

  it('exposes correlated execution, leased resources, diagnostics, and safe actions', () => {
    const view = buildRunCenter(project, source())
    expect(view.summary).toMatchObject({ total: 1, active: 1, attention: 0, leasedResources: 1 })
    expect(view.runs[0]).toMatchObject({
      ticketId: 'T-1', assignmentId: 'A-1', sessionId: 'S-1', isolationId: 'I-1',
      actions: { canCancel: true, canResume: false, canRetry: false },
      resource: { mode: 'worktree', port: 3101, status: 'leased' },
    })
    expect(view.runs[0].diagnostics.some(item => item.code === 'RUNNING')).toBe(true)
    expect(view.events[0].eventId).toBe('E-1')
  })

  it('shows confirmed stop with pending cleanup separately from a released resource', () => {
    const base = source({ status: 'BLOCKED' })
    const view = buildRunCenter(project, { ...base, isolations: [{ ...base.isolations[0],
      releaseReason: 'pending cleanup', stop: { state: 'stop-confirmed', requestedBy: 'cancel', requestedAt: base.now, confirmedAt: base.now, reason: 'fixture' },
    }] })
    expect(view.runs[0].resource).toMatchObject({ status: 'leased', releaseReason: 'pending cleanup' })
    expect(view.runs[0].diagnostics).toContainEqual({ code: 'RESOURCE_CLEANUP_PENDING', severity: 'warning', message: 'pending cleanup' })
  })

  it('redacts event secrets and offers recovery actions for blocked runs', () => {
    const rebuilt = buildRunCenter(project, {
      ...source({ status: 'BLOCKED', blockedReason: '宿主重启后中断' }),
      sessions: [{ ...source().sessions[0], status: 'FAILED', error: 'password=hunter2' }],
      events: [{ eventId: 'E-2', ticketId: 'T-1', at: '2026-11-21T10:01:00.000Z', type: 'failure', message: 'Authorization: Bearer abc123' }],
    })
    expect(rebuilt.runs[0].actions).toMatchObject({ canCancel: false, canResume: false, canRetry: true })
    expect(rebuilt.runs[0].diagnostics.map(item => item.message).join(' ')).not.toContain('hunter2')
    expect(rebuilt.events[0].message).toContain('[REDACTED]')
    expect(rebuilt.events[0].message).not.toContain('abc123')
  })

  it('groups tickets once, separates unfinished work, and omits undersampled lead times', () => {
    const base = source()
    type LedgerTicket = Parameters<typeof buildRunCenter>[1]['tickets'][number]
    const ticket = base.tickets[0] as LedgerTicket
    const tickets: readonly LedgerTicket[] = [
      { ...ticket, ticketId: 'T-1', kind: 'bug', status: 'COMPLETED', completedAt: '2026-11-21T10:01:00.000Z' },
      { ...ticket, ticketId: 'T-2', kind: 'defect', status: 'COMPLETED', completedAt: '2026-11-21T10:02:00.000Z' },
      { ...ticket, ticketId: 'T-3', kind: 'bug', status: 'COMPLETED', completedAt: '2026-11-21T10:05:00.000Z' },
      { ...ticket, ticketId: 'T-4', kind: 'bug', status: 'COMPLETED', completedAt: '2026-11-21T09:59:00.000Z' },
      { ...ticket, ticketId: 'T-5', kind: 'bug', status: 'CANCELLED' },
      { ...ticket, ticketId: 'T-6', kind: 'bug', status: 'IN_PROGRESS' },
      { ...ticket, ticketId: 'T-7', kind: 'feature', status: 'COMPLETED', completedAt: '2026-11-21T10:04:00.000Z' },
      { ...ticket, ticketId: 'T-8', projectId: 'other', kind: 'bug', status: 'COMPLETED' },
    ]
    const secondAssignment = { ...base.assignments[0], assignmentId: 'A-2' }
    const view = buildRunCenter(project, { ...base, tickets, assignments: [...base.assignments, secondAssignment] })
    expect(view.workflowMetrics).toEqual([
      { kind: 'quick-fix', totalTickets: 6, terminalTickets: 5, completedTickets: 4, elapsedSampleCount: 3, medianLeadTimeMs: 120_000 },
      { kind: 'feature', totalTickets: 1, terminalTickets: 1, completedTickets: 1, elapsedSampleCount: 1 },
    ])
  })

  it('keeps duration unknown without valid execution timestamps', () => {
    const base = source()
    const assignment = base.assignments[0]
    const session = base.sessions[0]
    const currentRun = (patch: Partial<Parameters<typeof buildRunCenter>[1]>) =>
      buildRunCenter(project, { ...base, ...patch }).runs[0]

    expect(currentRun({}).durationMs).toBe(50_000)
    expect(currentRun({ sessions: [{ ...session, status: 'FAILED' }] }).durationMs).toBeUndefined()
    expect(currentRun({ sessions: [{ ...session, endedAt: 'invalid' }] }).durationMs).toBeUndefined()
    expect(currentRun({ sessions: [], assignments: [{ ...assignment, startedAt: undefined }] }).durationMs).toBeUndefined()
    expect(currentRun({ sessions: [{ ...session, status: 'SUCCEEDED', endedAt: '2026-11-21T10:00:20.000Z' }] }).durationMs).toBe(10_000)
  })

  it('keeps queued and empty projects distinguishable', () => {
    const queued = buildRunCenter(project, { ...source({ status: 'READY', activeAssignmentId: undefined, activeStepId: undefined, queuedAt: '2026-11-21T10:00:00.000Z' }), assignments: [], sessions: [], isolations: [] })
    expect(queued.summary).toMatchObject({ total: 1, queued: 1, active: 0 })
    expect(queued.runs[0].actions).toMatchObject({ canCancel: true, canResume: false })
    expect(buildRunCenter(project, { tickets: [], assignments: [], sessions: [], isolations: [], reports: [], events: [], now: '2026-11-21T10:01:00.000Z' })).toMatchObject({ runs: [], summary: { total: 0 } })
  })

  it('explains a retained isolation when the stop is unconfirmed', () => {
    const base = source()
    const quarantine = {
      state: 'quarantined' as const,
      assignmentId: 'A-1',
      sessionId: 'S-1',
      isolationId: 'I-1',
      reason: '宿主恢复：核验旧执行是否停止',
      since: '2026-11-21T10:00:30.000Z',
      lastObservation: { state: 'unknown' as const, source: 'session-controller' as const, epoch: 'epoch-old', at: '2026-11-21T10:00:40.000Z' },
    }
    const view = buildRunCenter(project, {
      ...base,
      tickets: [{ ...base.tickets[0], status: 'BLOCKED', blockedReason: '执行停止未确认', quarantine }],
      isolations: [{ ...base.isolations[0], stop: { state: 'quarantined', requestedAt: quarantine.since, reason: quarantine.reason, requestedBy: 'recovery', observation: quarantine.lastObservation } }],
    })
    const codes = view.runs[0].diagnostics.map(item => item.code)
    expect(codes).toContain('QUARANTINED')
    expect(codes).toContain('RUNTIME_UNKNOWN')
    expect(view.runs[0].resource?.status).toBe('leased')
  })
})
it('routes a quarantined cancelled assignment to recovery attention even without a lease', async () => {
  const base = source({ status: 'CANCELLED' })
  const stop = { state: 'quarantined' as const, requestedAt: base.now, reason: 'old runtime', requestedBy: 'recovery' as const,
    observation: { state: 'unknown' as const, source: 'agents' as const, epoch: 'new', at: base.now } }
  const old = { ...base.assignments[0], assignmentId: 'old', currentSessionId: 'old-session', status: 'ENDED' as const, endReason: 'COMPLETED' as const, endedAt: base.now, isolationId: undefined }
  const view = buildRunCenter(project, { ...base,
    assignments: [{ ...base.assignments[0], status: 'ENDED', endReason: 'CANCELLED', endedAt: base.now, stop }, old],
    sessions: [{ ...base.sessions[0], status: 'INTERRUPTED', endedAt: base.now, stop }], isolations: [],
  })
  const target = view.runs.find(run => run.runId === 'A-1')!
  const other = view.runs.find(run => run.runId === 'old')!
  const { matchesRunFilter, historicalRunLabel } = await import('../../src/superagent/shared/run-center-filters.ts')
  expect(target.diagnostics.map(d => d.code)).toEqual(expect.arrayContaining(['QUARANTINED', 'RUNTIME_UNKNOWN']))
  expect(target.diagnostics.find(d => d.code === 'QUARANTINED')?.message).not.toContain('强制释放')
  expect(target.actions).toEqual({ canCancel: false, canResume: false, canRetry: false })
  expect(matchesRunFilter(target, 'attention')).toBe(true)
  expect(matchesRunFilter(target, 'terminal')).toBe(false)
  expect(historicalRunLabel(target)).toBe('停止待确认')
  expect(other.diagnostics.map(d => d.code)).not.toContain('QUARANTINED')
  expect(matchesRunFilter(other, 'terminal')).toBe(true)
  expect(view.summary).toMatchObject({ attention: 1, terminal: 1, active: 0 })
})

it('keeps a historical stop-pending assignment visible when no isolation exists', async () => {
  const base = source({ status: 'CANCELLED' })
  const view = buildRunCenter(project, { ...base,
    assignments: [{ ...base.assignments[0], status: 'ENDED', endReason: 'CANCELLED', endedAt: base.now,
      stop: { state: 'stop-pending', requestedAt: base.now, reason: 'runtime still stopping', requestedBy: 'recovery' } }],
    sessions: [], isolations: [],
  })
  const target = view.runs[0]
  const { matchesRunFilter } = await import('../../src/superagent/shared/run-center-filters.ts')
  expect(target.diagnostics.map(d => d.code)).toContain('STOP_PENDING')
  expect(matchesRunFilter(target, 'attention')).toBe(true)
  expect(matchesRunFilter(target, 'terminal')).toBe(false)
})

it('separates a paused current Ticket from ended assignments and preserves historical stage and outcomes', async () => {
  const base = source({ status: 'PAUSED' })
  const ended = { ...base.assignments[0], status: 'ENDED' as const, endReason: 'INTERRUPTED' as const, endedAt: base.now }
  const previous = { ...ended, assignmentId: 'old', stage: 'analysis' as const, endReason: 'COMPLETED' as const, sessionIds: ['old-session'], currentSessionId: 'old-session', isolationId: undefined }
  const view = buildRunCenter(project, { ...base, assignments: [previous, ended], sessions: [{ ...base.sessions[0], status: 'INTERRUPTED', endedAt: base.now }], isolations: [{ ...base.isolations[0], status: 'released' }] })
  expect(view.summary).toMatchObject({ total: 3, active: 0, attention: 1, terminal: 2, queued: 0, leasedResources: 0 })
  expect(view.runs[0]).toMatchObject({ runId: 'T-1', current: true, ticketStatus: 'PAUSED', stage: 'development', actions: { canResume: true, canRetry: false, canCancel: false } })
  expect(view.runs[0].assignmentId).toBeUndefined()
  const history = view.runs.filter(item => item.current === false)
  expect(history).toHaveLength(2)
  expect(history.find(item => item.runId === 'old')).toMatchObject({ stage: 'analysis', assignmentEndReason: 'COMPLETED', actions: { canResume: false, canRetry: false, canCancel: false } })
  expect(history.every(item => item.events.length === 0 && item.diagnostics.every(d => d.code !== 'PAUSED'))).toBe(true)
  const { matchesRunFilter } = await import('../../src/superagent/shared/run-center-filters.ts')
  expect(view.runs.filter(item => matchesRunFilter(item, 'terminal')).map(item=>item.runId).sort()).toEqual(['A-1', 'old'])
  expect(view.runs.filter(item => matchesRunFilter(item, 'attention')).map(item=>item.runId)).toEqual(['T-1'])
})

it('does not advertise a new-session retry after the current step reaches its attempt cap', () => {
  const base = source({ status: 'BLOCKED', maxAttempts: 3 })
  const view = buildRunCenter(project, { ...base, assignments: [{ ...base.assignments[0], status: 'ENDED', endReason: 'FAILED', sessionIds: ['S-1','S-2','S-3'], currentSessionId: 'S-3', endedAt: base.now }], sessions: [], isolations: [] })
  const current = view.runs.find(item=>item.current === true)
  expect(current?.actions).toEqual({ canCancel: false, canResume: false, canRetry: false })
  expect(current?.diagnostics.some(item=>item.code === 'ATTEMPT_LIMIT')).toBe(true)
})


it('retains attention for a logically ended historical Assignment with an active session or unreleased lease', async () => {
  const base = source({ status: 'PAUSED' })
  const view = buildRunCenter(project, { ...base, assignments: [{ ...base.assignments[0], status: 'ENDED', endReason: 'INTERRUPTED', endedAt: base.now }] })
  const historical = view.runs.find(item => item.current === false)!
  expect(historical.diagnostics.some(item=>item.code==='UNCORRELATED_ASSIGNMENT')).toBe(true)
  expect(historical.actions).toEqual({canCancel:false,canResume:false,canRetry:false})
  const { matchesRunFilter, historicalRunLabel } = await import('../../src/superagent/shared/run-center-filters.ts')
  expect(matchesRunFilter(historical, 'attention')).toBe(true)
  expect(matchesRunFilter(historical, 'terminal')).toBe(false)
  expect(historicalRunLabel(historical)).toBe('结束待确认')
})
