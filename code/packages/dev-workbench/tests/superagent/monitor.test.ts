import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { SessionMonitor } from '../../src/superagent/host/monitor.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { Store } from '../../src/superagent/host/store.ts'

const NOW = '2026-11-05T00:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
const TICKET = 'SA-MON'
const ASSIGNMENT = 'asg-SA-MON-1'
const SESSION = 'sa-worker-SA-MON-1'

function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => { rows.set(key, value) },
      delete: async (key: string) => { rows.delete(key) },
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(rows.get(key))
        rows.set(key, next)
        return next
      },
    }
  }
  return { name: 'dev_workbench_superagent', table, close: async () => undefined }
}

function ticketOf(): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId: TICKET,
    projectId: 'demo',
    projectRoot: '.',
    title: '监控测试',
    goal: '验证空闲判定与指标',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'IN_PROGRESS',
    stage: 'analysis',
    stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [],
    autonomy: 'manual',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    activeAssignmentId: ASSIGNMENT,
    dependsOn: [],
    links: [],
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
  }
}

function assignmentOf(): AssignmentRecord {
  return {
    assignmentId: ASSIGNMENT,
    ticketId: TICKET,
    attempt: 1,
    agentId: 'agent-developer',
    status: 'RUNNING',
    currentSessionId: SESSION,
    sessionIds: [SESSION],
    startedAt: NOW,
  }
}

function sessionOf(): SessionRecord {
  return {
    sessionId: SESSION,
    assignmentId: ASSIGNMENT,
    ticketId: TICKET,
    agentId: 'agent-developer',
    preset: 'development-engineer',
    status: 'RUNNING',
    startedAt: NOW,
    metrics: { messages: 0, toolCalls: 0 },
  }
}

describe('SessionMonitor（真实 Store/PolicyEngine，假定时器）', () => {
  let store: Store
  let policy: PolicyEngine
  let monitored: { ticketId: string; state: string }[]
  let monitor: SessionMonitor

  beforeEach(async () => {
    vi.useFakeTimers()
    store = new Store(memoryDomain() as never)
    policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })
    await store.putTicket(ticketOf())
    await store.putAssignment(assignmentOf())
    await store.putSession(sessionOf())
    policy.register({ sessionId: SESSION, ticketId: TICKET, assignmentId: ASSIGNMENT, agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' })
    monitored = []
    monitor = new SessionMonitor({
      store,
      policy,
      report: async input => { monitored.push({ ticketId: input.ticketId, state: input.state }) },
    })
  })

  afterEach(() => {
    monitor.close()
    vi.useRealTimers()
  })

  it('单次 idle 不判定，两次间隔 ≥5s 才补 blocked 汇报', async () => {
    monitor.noteAgentStatus(SESSION, 'idle')
    await vi.advanceTimersByTimeAsync(6000)
    expect(monitored).toHaveLength(0)

    monitor.noteAgentStatus(SESSION, 'idle')
    await vi.advanceTimersByTimeAsync(1600)
    expect(monitored).toEqual([{ ticketId: TICKET, state: 'blocked' }])
  })

  it('存在待审批时不补汇报', async () => {
    await store.putApproval({
      approvalId: 'ap-1', ticketId: TICKET, assignmentId: ASSIGNMENT, sessionId: SESSION,
      tool: 'dsh_superagent_git', operation: 'push', reason: '需要审批', status: 'pending', scope: 'once', createdAt: NOW,
    })
    monitor.noteAgentStatus(SESSION, 'idle')
    await vi.advanceTimersByTimeAsync(6000)
    monitor.noteAgentStatus(SESSION, 'idle')
    await vi.advanceTimersByTimeAsync(1600)
    expect(monitored).toHaveLength(0)
  })

  it('pairs allowlisted tool results across metric flushes without retaining payloads', async () => {
    monitor.noteSessionEvent(SESSION, { type: 'tool/call', seq: 10, data: { callId: 'vendor-id', name: 'dsh_superagent_test_asset', arguments: 'private-input' } })
    await vi.advanceTimersByTimeAsync(600)
    monitor.noteSessionEvent(SESSION, { type: 'tool/result', seq: 11, data: { message: { toolCallId: 'vendor-id', content: 'private-output' } } })
    monitor.noteSessionEvent(SESSION, { type: 'tool/result', seq: 12, data: { message: { toolCallId: 'orphan' } } })
    monitor.noteSessionEvent(SESSION, { type: 'tool/call', seq: 13, data: { callId: 'unknown', name: 'unknown-private-name' } })
    monitor.noteSessionEvent(SESSION, { type: 'tool/result', seq: 14, data: { message: { toolCallId: 'unknown' } } })
    await vi.advanceTimersByTimeAsync(600)
    expect(store.session(SESSION)?.toolEvidence).toEqual([
      { callSeq: 10, resultSeq: 11, tool: 'dsh_superagent_test_asset', outcome: 'returned' },
    ])
  })

  it('keeps only the latest 24 distinct paired results in storage', async () => {
    for (let index = 1; index <= 30; index++) {
      const callId = String(index)
      monitor.noteSessionEvent(SESSION, { type: 'tool/call', seq: index * 2, data: { callId, name: 'dsh_superagent_report' } })
      const event = { type: 'tool/result', seq: index * 2 + 1, data: { message: { toolCallId: callId, isError: true } } }
      monitor.noteSessionEvent(SESSION, event)
      monitor.noteSessionEvent(SESSION, event)
    }
    await vi.advanceTimersByTimeAsync(600)
    expect(store.session(SESSION)?.toolEvidence).toHaveLength(24)
    expect(store.session(SESSION)?.toolEvidence?.at(-1)).toEqual({ callSeq: 60, resultSeq: 61, tool: 'dsh_superagent_report', outcome: 'error' })
  })

  it('tool/message 事件合并为 500ms 一次会话指标', async () => {
    monitor.noteSessionEvent(SESSION, { type: 'tool/call' })
    monitor.noteSessionEvent(SESSION, { type: 'tool/call' })
    monitor.noteSessionEvent(SESSION, { type: 'message' })
    await vi.advanceTimersByTimeAsync(600)
    const session = store.session(SESSION)!
    expect(session.metrics).toMatchObject({ messages: 1, toolCalls: 2 })
  })
})
