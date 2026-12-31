import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { decisionIntentHash } from '../../src/superagent/host/human-decision.ts'
import type { PolicyEngine, SessionIdentity } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, PolicyRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-12-31T00:00:00.000Z'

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
      delete: async (key: string) => rows.delete(key),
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

function makeHarness(projectRoot: string) {
  const domain = memoryDomain()
  const store = new Store(domain as never)
  const identities = new Map<string, SessionIdentity>()
  const runtime = {
    attachExisting: async () => ({ ok: true, reason: '' }),
    ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
    prompt: async () => undefined,
    cancel: async () => ({ stopped: true }),
    stop: async () => ({ kind: 'confirmed', observation: { state: 'stopped', source: 'cancel-ack', epoch: 'e1', at: NOW } }),
    hostEpoch: 'e1',
  } as unknown as Runtime
  const workbench = {
    available: () => true,
    projects: async () => [{ id: 'demo', name: 'Demo', projectRoot }],
    project: async () => ({ id: 'demo', name: 'Demo', projectRoot }),
    assets: async () => ({}),
    run: async () => undefined,
  } as unknown as WorkbenchPort
  const policy = {
    identity: (sessionId: string) => identities.get(sessionId),
    register: (identity: SessionIdentity) => identities.set(identity.sessionId, identity),
    block: async () => undefined,
    check: () => undefined,
    policyVersion: () => 1,
    effectiveCeiling: () => 'workspace-write',
    bumpPolicy: async () => 2,
    defaultTicketPolicy: (ticket: TicketRecord): PolicyRecord => ({
      policyId: `policy-${ticket.ticketId}-1`,
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      permissionCeiling: 'workspace-write',
      allowedTools: [],
      deniedTools: [],
      allowedCommands: [],
      deniedCommands: [],
      writes: [ticket.projectRoot],
      network: false,
      version: 1,
      createdAt: NOW,
    }),
  } as unknown as PolicyEngine
  const service = new SuperagentService({
    store,
    config: { ...DEFAULT_CONFIG },
    runtime,
    workbench,
    policy,
    assertDecisionOwner: () => undefined,
  })
  return { store, service, identities }
}

async function seedRunningTicket(
  store: Store,
  identities: Map<string, SessionIdentity>,
  projectRoot: string,
  over: Partial<TicketRecord> = {},
) {
  const ticketId = over.ticketId ?? 'SA-300'
  const assignmentId = 'asg-1'
  const sessionId = 'sa-worker-1'
  const ticket: TicketRecord = {
    ticketId,
    projectId: 'demo',
    projectRoot,
    title: 'Residual risk ticket',
    goal: 'Deliver feature',
    kind: 'analysis',
    sourceKind: 'chat',
    status: 'IN_PROGRESS',
    stage: 'analysis',
    stages: [{ name: 'analysis', status: 'RUNNING', assignmentId }],
    acceptance: [{ acId: 'AC-1', text: 'works', status: 'pending' }],
    plan: [{ id: 'step-ana', title: '分析', stage: 'analysis', agentId: 'agent-product', instruction: '分析', role: 'execute', status: 'RUNNING' }],
    autonomy: 'confirm',
    priority: 'P1',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    activeAssignmentId: assignmentId,
    activeStepId: 'step-ana',
    revision: 1,
    createdBy: 'owner',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
    ...over,
  }
  const assignment: AssignmentRecord = {
    assignmentId,
    ticketId,
    agentId: 'agent-product',
    stage: ticket.stage,
    stepId: ticket.activeStepId,
    role: 'execute',
    instruction: 'do work',
    expectedOutput: 'report',
    status: 'RUNNING',
    sessionIds: [sessionId],
    currentSessionId: sessionId,
    attempt: 1,
    createdAt: NOW,
    startedAt: NOW,
  }
  const session: SessionRecord = {
    sessionId,
    assignmentId,
    ticketId,
    agentId: 'agent-product',
    preset: 'requirement-engineer',
    status: 'RUNNING',
    startedAt: NOW,
    hostEpoch: 'e1',
  }
  await store.putTicket(ticket)
  await store.putAssignment(assignment)
  await store.putSession(session)
  await store.putPolicy({
    policyId: `policy-${ticketId}-1`,
    ticketId,
    projectId: 'demo',
    permissionCeiling: 'workspace-write',
    allowedTools: [],
    deniedTools: [],
    allowedCommands: [],
    deniedCommands: [],
    writes: [projectRoot],
    network: false,
    version: 1,
    createdAt: NOW,
  })
  identities.set(sessionId, {
    sessionId,
    ticketId,
    assignmentId,
    agentId: 'agent-product',
    role: 'worker',
    preset: 'requirement-engineer',
  })
  return { ticketId, assignmentId, sessionId }
}

describe('SuperagentService residual risks & informed final acceptance (#300)', () => {
  let projectRoot = ''

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'sa-residual-risks-'))
  })

  afterEach(async () => {
    if (projectRoot) await rm(projectRoot, { recursive: true, force: true })
  })

  it('persists residualRisks & residualRiskDeclared, rejects duplicate risk ids, and does not set passBlocker', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot)

    await expect(service.report({
      ticketId,
      state: 'ready',
      summary: 'dup',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [
        { id: 'R-1', statement: 'a', impact: 'b' },
        { id: 'R-1', statement: 'c', impact: 'd' },
      ],
      requestId: 'req-dup',
    }, sessionId)).rejects.toThrow(/重复/)

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'done with risk',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [
        { id: 'R-1', statement: '未压测高并发', impact: '峰值可能抖动', mitigation: '下迭代补压测', severity: 'medium' },
      ],
      requestId: 'req-ok',
    }, sessionId)

    const detail = await service.ticketWithDelivery(ticketId)
    expect(detail.ticket.status).toBe('REVIEW')
    expect(detail.passBlocker).toBeUndefined()
    expect(detail.reports[0].residualRiskDeclared).toBe(true)
    expect(detail.reports[0].residualRisks).toHaveLength(1)
    expect(detail.pendingResidualRisks).toHaveLength(1)
    expect(detail.pendingResidualRisks![0].riskKey).toBe(`report-${ticketId}-req-ok:R-1`)
  })

  it('blocks auto-completion even when requireFinalAcceptance=false if pending residual risks exist', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    await service.setProjectPolicy('demo', { autonomy: 'auto', requireFinalAcceptance: false })
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot, { autonomy: 'auto' })

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'auto mode with residual risk',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [{ id: 'R-AUTO', statement: '仅在 Windows 验证', impact: 'Linux 路径待查', severity: 'low' }],
      requestId: 'req-auto',
    }, sessionId)

    const detail = service.ticket(ticketId)
    expect(detail.ticket.status).toBe('REVIEW')
    expect(detail.events.some(e => e.type === 'ticket.auto-gated' && e.message.includes('残余风险'))).toBe(true)
  })

  it('enforces per-risk accept on final PASS, persists receipt + idempotent event, and rejects conflicting replay', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot)

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'done',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [
        { id: 'R-1', statement: '风险1', impact: '影响1', severity: 'low' },
        { id: 'R-2', statement: '风险2', impact: '影响2', severity: 'high' },
      ],
      requestId: 'req-r',
    }, sessionId)

    const detail = await service.ticketWithDelivery(ticketId)
    const ctx = detail.decisionContext!
    const [k1, k2] = detail.pendingResidualRisks!.map(r => r.riskKey)

    await expect(service.decideTicketV2({
      ticketId, requestId: 'dec-missing', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS',
    })).rejects.toMatchObject({ code: 'DECISION_GATE' })

    await expect(service.decideTicketV2({
      ticketId, requestId: 'dec-partial', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS',
      riskDecisions: [{ riskKey: k1, action: 'accept' }],
    })).rejects.toMatchObject({ code: 'DECISION_GATE' })

    await expect(service.decideTicketV2({
      ticketId, requestId: 'dec-reject', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS',
      riskDecisions: [
        { riskKey: k1, action: 'accept' },
        { riskKey: k2, action: 'escalate-unresolved' },
      ],
    })).rejects.toMatchObject({ code: 'DECISION_GATE' })

    const passInput = {
      ticketId,
      requestId: 'dec-pass',
      expectedRevision: ctx.revision,
      contextHash: ctx.contextHash,
      decision: 'PASS' as const,
      note: '知情确认通过',
      riskDecisions: [
        { riskKey: k1, action: 'accept' as const, note: '可接受' },
        { riskKey: k2, action: 'accept' as const },
      ],
    }
    const res = await service.decideTicketV2(passInput)
    expect(res.ticket.status).toBe('COMPLETED')
    expect(res.receipt.riskDecisions).toHaveLength(2)

    const replay = await service.decideTicketV2(passInput)
    expect(replay.receipt.requestId).toBe('dec-pass')

    await expect(service.decideTicketV2({
      ...passInput,
      riskDecisions: [
        { riskKey: k1, action: 'accept', note: '篡改备注' },
        { riskKey: k2, action: 'accept' },
      ],
    })).rejects.toMatchObject({ code: 'DECISION_REQUEST_CONFLICT' })

    const riskEvents = store.events(ticketId).filter(e => e.type === 'ticket.residual-risk-decided')
    expect(riskEvents).toHaveLength(1)
    expect(riskEvents[0].message).toContain('[R-1]')
    expect(riskEvents[0].message).toContain('[R-2]')
  })

  it('escalates residual risks to BLOCKED rework on INCOMPLETE and clears them after rework declares empty', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot)

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'attempt 1',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [{ id: 'R-ESC', statement: '未处理断网重试', impact: '会丢数据', severity: 'high' }],
      requestId: 'req-1',
    }, sessionId)

    const detail1 = await service.ticketWithDelivery(ticketId)
    const ctx1 = detail1.decisionContext!
    const riskKey = detail1.pendingResidualRisks![0].riskKey

    const reworkRes = await service.decideTicketV2({
      ticketId,
      requestId: 'dec-esc',
      expectedRevision: ctx1.revision,
      contextHash: ctx1.contextHash,
      decision: 'INCOMPLETE',
      riskDecisions: [{ riskKey, action: 'escalate-unresolved', note: '上线前必须补重试' }],
    })
    expect(reworkRes.ticket.status).toBe('BLOCKED')
    expect(reworkRes.ticket.blockedReason).toContain('[R-ESC]')
    expect(reworkRes.ticket.blockedReason).toContain('未处理断网重试')
    expect(reworkRes.receipt.riskDecisions?.[0].action).toBe('escalate-unresolved')

    // Rework attempt 2 declares residualRisks: []
    const asg2Id = 'asg-2'
    const ses2Id = 'sa-worker-2'
    await store.putAssignment({
      assignmentId: asg2Id, ticketId, agentId: 'agent-product', stage: 'analysis', stepId: 'step-ana', role: 'execute',
      instruction: 'fix', expectedOutput: 'report', status: 'RUNNING', sessionIds: [ses2Id], currentSessionId: ses2Id,
      attempt: 2, createdAt: '2026-12-31T00:10:00.000Z', startedAt: '2026-12-31T00:10:00.000Z',
    })
    await store.putSession({
      sessionId: ses2Id, assignmentId: asg2Id, ticketId, agentId: 'agent-product', preset: 'requirement-engineer',
      status: 'RUNNING', startedAt: '2026-12-31T00:10:00.000Z', hostEpoch: 'e1',
    })
    identities.set(ses2Id, {
      sessionId: ses2Id, ticketId, assignmentId: asg2Id, agentId: 'agent-product', role: 'worker', preset: 'requirement-engineer',
    })
    await store.updateTicket(ticketId, cur => ({
      ...cur, status: 'IN_PROGRESS', activeAssignmentId: asg2Id, attempt: 2, blockedReason: undefined, revision: cur.revision + 1,
    }))

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'attempt 2 fixed',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'retry added' }],
      residualRisks: [],
      requestId: 'req-2',
    }, ses2Id)

    const detail2 = await service.ticketWithDelivery(ticketId)
    expect(detail2.pendingResidualRisks).toEqual([])
    const ctx2 = detail2.decisionContext!
    const finalRes = await service.decideTicketV2({
      ticketId, requestId: 'dec-final', expectedRevision: ctx2.revision, contextHash: ctx2.contextHash, decision: 'PASS',
    })
    expect(finalRes.ticket.status).toBe('COMPLETED')
  })

  it('remains compatible with legacy undeclared reports and preserves legacy decisionIntentHash when riskDecisions omitted', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot)

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'legacy report',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      requestId: 'req-legacy',
    }, sessionId)

    const detail = await service.ticketWithDelivery(ticketId)
    expect(detail.reports[0].residualRiskDeclared).toBeUndefined()
    expect(detail.pendingResidualRisks).toEqual([])
    const ctx = detail.decisionContext!

    const hashWithout = decisionIntentHash({
      ticketId, requestId: 'r1', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS', note: '',
    })
    const hashWithEmpty = decisionIntentHash({
      ticketId, requestId: 'r1', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS', note: '', riskDecisions: [],
    })
    expect(hashWithEmpty).toBe(hashWithout)

    const res = await service.decideTicketV2({
      ticketId, requestId: 'dec-legacy', expectedRevision: ctx.revision, contextHash: ctx.contextHash, decision: 'PASS',
    })
    expect(res.ticket.status).toBe('COMPLETED')
  })

  it('recovers missing ticket.residual-risk-decided event on replay when crash occurs after ticket.decided', async () => {
    const { store, service, identities } = makeHarness(projectRoot)
    const { ticketId, sessionId } = await seedRunningTicket(store, identities, projectRoot)

    await service.report({
      ticketId,
      state: 'ready',
      summary: 'done with risk',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'a.ts', note: 'ok' }],
      residualRisks: [{ id: 'R-CRASH', statement: '模拟中断恢复', impact: '事件补齐', severity: 'low' }],
      requestId: 'req-crash',
    }, sessionId)

    const detail = await service.ticketWithDelivery(ticketId)
    const ctx = detail.decisionContext!
    const riskKey = detail.pendingResidualRisks![0].riskKey
    const passInput = {
      ticketId,
      requestId: 'dec-crash',
      expectedRevision: ctx.revision,
      contextHash: ctx.contextHash,
      decision: 'PASS' as const,
      riskDecisions: [{ riskKey, action: 'accept' as const }],
    }
    await service.decideTicketV2(passInput)
    const receipt = store.ticket(ticketId)!.humanDecisionReceipts!.find(r => r.requestId === 'dec-crash')!
    // Simulate a crash after ticket.decided was written but before ticket.residual-risk-decided was written
    const riskEventId = `evt-${ticketId}-risk-decision-${receipt.intentHash}`
    await (store as unknown as { eventsTable: { delete(k: string): Promise<boolean> } }).eventsTable.delete(riskEventId)
    expect(store.events(ticketId).filter(e => e.type === 'ticket.residual-risk-decided')).toHaveLength(0)

    // Replaying putHumanDecisionEventOnce / decideTicketV2 must recover the missing risk event
    await service.decideTicketV2(passInput)
    expect(store.events(ticketId).filter(e => e.type === 'ticket.residual-risk-decided')).toHaveLength(1)
  })
})
