import { describe, expect, it } from 'vitest'
import { buildWorkerPromptWithTrace } from '../../src/superagent/host/prompts.ts'
import { hashPromptText } from '../../src/superagent/host/promptPack.ts'
import { composeReviewerDispatch, REVIEW_INSTRUCTION } from '../../src/superagent/host/reviewPrompts.ts'
import { promptTraceSchema } from '../../src/superagent/host/schema.ts'
import { Dispatcher } from '../../src/superagent/host/dispatch.ts'
import type { DispatchDeps } from '../../src/superagent/host/dispatch.ts'
import type { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { AgentRecord, AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import { endStaleAssignments } from '../../src/superagent/host/recovery.ts'

/**
 * Dispatcher 准备阶段的失败补偿。
 *
 * 每个用例都在一个明确的持久化边界注入失败，然后断言最终状态与「不应发生的副作用」：
 * Ticket 不能停在「有活动 Assignment、没有可用 Session」，记录不能丢，重试不能产生重复分派。
 */

const NOW = '2026-12-01T00:00:00.000Z'
const WORKER = { agentId: 'worker', name: 'Worker', preset: 'worker', enabled: true, assignable: true, tags: [] as string[] }
const REVIEWER = { agentId: 'agent-requirement-reviewer', name: '需求审核 Agent', preset: 'requirement-reviewer', enabled: true, assignable: true, tags: ['review', 'requirements'] }
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
type Boundary = 'putAssignment' | 'updateTicket' | 'putSession' | 'updateAssignment' | 'acquire' | 'deliver'

function ticketOf(): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId: 'SA-T1', projectId: 'demo', projectRoot: 'C:/demo',
    title: '支付校验', goal: '补齐过期订单校验', kind: 'requirement', sourceKind: 'chat',
    status: 'READY', stage: 'analysis', stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [], autonomy: 'manual', priority: 'P2', mode: 'async', attempt: 0, maxAttempts: 3,
    dependsOn: [], revision: 1, createdBy: 'tester', createdAt: NOW, updatedAt: NOW, links: [],
  }
}

interface Harness {
  dispatcher: Dispatcher
  store: Store
  ticket: TicketRecord
  assignments: Map<string, AssignmentRecord>
  sessions: Map<string, SessionRecord>
  events: { type: string; message?: string }[]
  calls: Record<string, number>
}

function harness(
  failBoundary?: Boundary,
  failAtCall = 1,
  options: { agents?: AgentRecord[]; deliver?: DispatchDeps['deliver']; workerPrompt?: DispatchDeps['workerPrompt']; captureRequirements?: DispatchDeps['captureRequirements']; assertRequirements?: DispatchDeps['assertRequirements'] } = {},
): Harness {
  const agents = options.agents ?? [WORKER]
  const ticket = ticketOf()
  const assignments = new Map<string, AssignmentRecord>()
  const sessions = new Map<string, SessionRecord>()
  const events: { type: string; message?: string }[] = []
  const calls: Record<string, number> = {}
  const shouldFail = (boundary: Boundary) => {
    calls[boundary] = (calls[boundary] ?? 0) + 1
    return failBoundary === boundary && calls[boundary] === failAtCall
  }

  const store = {
    agents: () => agents,
    agent: (id: string) => agents.find(item => item.agentId === id),
    assignment: (id: string) => assignments.get(id),
    assignments: (ticketId: string) => [...assignments.values()].filter(item => item.ticketId === ticketId),
    isolations: () => [],
    policy: () => undefined,
    putAssignment: async (record: AssignmentRecord) => {
      if (shouldFail('putAssignment')) throw new Error('putAssignment failed')
      assignments.set(record.assignmentId, { ...record })
    },
    updateAssignment: async (id: string, update: (current: AssignmentRecord) => AssignmentRecord) => {
      if (shouldFail('updateAssignment')) throw new Error('updateAssignment failed')
      const current = assignments.get(id)
      if (!current) throw new Error(`missing assignment ${id}`)
      const next = update(current)
      assignments.set(id, next)
      return next
    },
    putSession: async (record: SessionRecord) => {
      if (shouldFail('putSession')) throw new Error('putSession failed')
      sessions.set(record.sessionId, { ...record })
    },
    updateSession: async (id: string, update: (current: SessionRecord) => SessionRecord) => {
      const current = sessions.get(id)
      if (!current) throw new Error(`missing session ${id}`)
      const next = update(current)
      sessions.set(id, next)
      return next
    },
    session: (id: string) => sessions.get(id),
    updateTicket: async (id: string, update: (current: TicketRecord) => TicketRecord) => {
      if (shouldFail('updateTicket')) throw new Error('updateTicket failed')
      const next = update(ticket)
      Object.assign(ticket, next)
      return next
    },
    ticket: () => ticket,
    appendEvent: async (_id: string, type: string, message?: string) => { events.push({ type, message }) },
  } as unknown as Store

  const deps: DispatchDeps = {
    store,
    policy: { register: () => undefined, defaultTicketPolicy: () => ({ permissionCeiling: 'workspace-write' }), effectiveCeiling: () => 'workspace-write' } as unknown as PolicyEngine,
    runtime: { ensureSession: async () => undefined, cancel: async () => undefined } as never,
    isolation: {
      acquire: async ({ sessionId, assignmentId }: { sessionId: string; assignmentId: string }) => {
        if (shouldFail('acquire')) throw new Error('isolation failed')
        return { isolationId: `iso-${assignmentId}`, executionRoot: `C:/demo/.iso/${sessionId}` }
      },
      release: async () => undefined,
      releaseForAssignment: async () => undefined,
    } as never,
    stops: {
      stop: async () => ({
        state: 'confirmed',
        outcome: { kind: 'confirmed', observation: { state: 'stopped', source: 'agents', epoch: 'test', at: NOW } },
      }),
    } as never,
    revalidate: async () => undefined,
    captureRequirements:options.captureRequirements,
    assertRequirements:options.assertRequirements,
    instruction: () => '执行',
    workerPrompt: options.workerPrompt ?? (() => ({
      text: '提示词',
      trace: { pack: 'worker', packVersion: 1, pluginVersion: 'test', composedHash: '0'.repeat(64), fragments: [] },
    })),
    timeoutMinutes: () => 30,
    writeArtifacts: async () => undefined,
    deliver: async (ticketId, sessionId, text, meta) => {
      if (options.deliver) return options.deliver(ticketId, sessionId, text, meta)
      if (shouldFail('deliver')) throw new Error('delivery failed')
      return undefined
    },
  }
  return { dispatcher: new Dispatcher(deps), store, ticket, assignments, sessions, events, calls }
}

function activeAssignments(harness: Harness): AssignmentRecord[] {
  return [...harness.assignments.values()].filter(item => ['DISPATCHING', 'RUNNING'].includes(item.status))
}

describe('Dispatcher 准备阶段的持久化失败补偿', () => {
  it('persists the immutable requirement scope before dispatch and rechecks before model delivery',async()=>{
    const scope={bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]}
    const seen:unknown[]=[];const h=harness(undefined,1,{captureRequirements:async()=>scope,assertRequirements:async(_ticket,assignment)=>{seen.push(assignment.requirementScope)}})
    await h.dispatcher.dispatch(h.ticket)
    expect(activeAssignments(h)[0].requirementScope).toEqual(scope);expect(seen.length).toBeGreaterThanOrEqual(1);expect(seen.every(value=>JSON.stringify(value)===JSON.stringify(scope))).toBe(true)
  })
  it('blocks a stale requirement scope before delivering the worker prompt, preserving the captured facts',async()=>{
    const scope={bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'a'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]}
    const h=harness(undefined,1,{captureRequirements:async()=>scope,assertRequirements:async()=>{throw new Error('requirement version changed')}})
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toThrow(/requirement version changed/)
    expect(h.calls.deliver).toBeUndefined();expect(activeAssignments(h)).toHaveLength(0);expect([...h.assignments.values()][0].requirementScope).toEqual(scope)
  })
  it('正常派发：一条活动分派、一条运行中的会话与开始事件', async () => {
    const h = harness()
    await h.dispatcher.dispatch(h.ticket)

    expect(h.ticket).toMatchObject({ status: 'IN_PROGRESS' })
    expect(activeAssignments(h)).toHaveLength(1)
    expect([...h.sessions.values()]).toMatchObject([{ status: 'RUNNING' }])
    const session = [...h.sessions.values()][0]
    expect(session.promptTrace).toMatchObject({ pack: 'worker', packVersion: 1, pluginVersion: 'test' })
    expect(session.promptTrace?.composedHash).toHaveLength(64)
    expect(h.events.map(item => item.type)).toEqual(['assignment.started'])
  })

  it('写 Assignment 失败：Ticket 从未被改动，不留活动分派', async () => {
    const h = harness('putAssignment')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()

    expect(h.ticket).toMatchObject({ status: 'READY' })
    expect(h.assignments.size).toBe(0)
    expect(h.sessions.size).toBe(0)
    expect(h.events.map(item => item.type)).toEqual(['assignment.failed'])
  })

  it('更新 Ticket 失败：已写入的 Assignment 被收口，Ticket 不停在 ASSIGNED', async () => {
    const h = harness('updateTicket')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()

    expect(h.ticket).not.toMatchObject({ status: 'ASSIGNED' })
    expect(h.ticket).toMatchObject({ status: 'READY' })
    expect(activeAssignments(h)).toHaveLength(0)
    expect([...h.assignments.values()]).toMatchObject([{ status: 'ENDED', endReason: 'FAILED' }])
  })

  it('写 Session 失败：Ticket 收口到 BLOCKED，不留「有分派无会话」的中间态', async () => {
    const h = harness('putSession')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()

    expect(h.ticket).toMatchObject({ status: 'BLOCKED' })
    expect(h.ticket.blockedReason).toContain('启动失败')
    expect(h.sessions.size).toBe(0)
    expect(activeAssignments(h)).toHaveLength(0)
    expect(h.events.map(item => item.type)).toEqual(['assignment.failed'])
  })

  it('关联 Session 到 Assignment 失败：同样收口到 BLOCKED', async () => {
    const h = harness('updateAssignment')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()

    expect(h.ticket).toMatchObject({ status: 'BLOCKED' })
    expect(activeAssignments(h)).toHaveLength(0)
    expect([...h.sessions.values()]).toMatchObject([{ status: 'FAILED' }])
  })

  it('隔离创建失败与投递失败：审计事实保留，不删除任何记录', async () => {
    for (const boundary of ['acquire', 'deliver'] as const) {
      const h = harness(boundary)
      await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()
      expect(h.ticket).toMatchObject({ status: 'BLOCKED' })
      expect(activeAssignments(h)).toHaveLength(0)
      // 失败事实留在事件流里，不靠删除记录掩盖。
      expect(h.events.map(item => item.type)).toEqual(['assignment.failed'])
      expect(h.assignments.size).toBe(1)
      expect(h.sessions.size).toBe(1)
    }
  })

  it('补偿后重试派发：不产生第二条活动分派，Ticket 回到可执行状态', async () => {
    const h = harness('putSession')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()
    expect(h.ticket).toMatchObject({ status: 'BLOCKED' })

    // 用户重试：Ticket 回到 READY，重新派发只新增一条分派。
    h.ticket.status = 'READY'
    await h.dispatcher.dispatch(h.ticket)

    expect(h.ticket).toMatchObject({ status: 'IN_PROGRESS' })
    expect(activeAssignments(h)).toHaveLength(1)
    expect(h.assignments.size).toBe(2)
    expect([...h.sessions.values()].filter(item => item.status === 'RUNNING')).toHaveLength(1)
  })

  it('补偿是幂等的：重复失败不会把已结束的分派改成运行中', async () => {
    const h = harness('deliver')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()
    const settled = [...h.assignments.values()][0]!

    // 再次走一遍同一 Assignment 的补偿路径（模拟重放）：状态保持 ENDED。
    await h.dispatcher.dispatch(h.ticket).catch(() => undefined)
    const after = [...h.assignments.values()].find(item => item.assignmentId === settled.assignmentId)!
    expect(after).toMatchObject({ status: 'ENDED', endReason: 'FAILED' })
  })
})

describe('宿主重启对未完成派发的收口', () => {
  it('endStaleAssignments 结束 DISPATCHING 分派并中断 STARTING 会话', async () => {
    const h = harness('deliver')
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toBeTruthy()
    // 构造「宿主在投递阶段崩溃」的现场：分派回到 DISPATCHING、会话仍在 STARTING。
    const assignment = [...h.assignments.values()][0]!
    await h.store.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'DISPATCHING', endedAt: undefined, endReason: undefined }))
    const sessionId = assignment.currentSessionId!
    await h.store.updateSession(sessionId, current => ({ ...current, status: 'STARTING', endedAt: undefined }))

    const interrupted = await endStaleAssignments({
      tickets: () => [h.ticket],
      assignments: () => [...h.assignments.values()],
      updateAssignment: async (id, update) => {
        const current = h.assignments.get(id)!
        const next = update(current)
        h.assignments.set(id, next)
        return next
      },
      updateSession: h.store.updateSession,
    }, new Date().toISOString())

    expect(interrupted).toEqual([assignment.assignmentId])
    expect(h.assignments.get(assignment.assignmentId)).toMatchObject({ status: 'ENDED', endReason: 'INTERRUPTED' })
    expect((h.sessions.get(sessionId))).toMatchObject({ status: 'INTERRUPTED' })
    // 恢复只收口运行中的记录，审计事实（分派与会话）都保留。
    expect(h.assignments.size).toBe(1)
    expect(h.sessions.size).toBe(1)
  })
})

describe('派发提交标记与所有权', () => {
  const UUID_SUFFIX = /^sa-worker-SA-T1-1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

  function endedAssignmentOf(attempt: number): AssignmentRecord {
    return {
      assignmentId: `asg-SA-T1-${attempt}`,
      ticketId: 'SA-T1',
      agentId: 'worker',
      stage: 'analysis',
      instruction: '执行',
      expectedOutput: '汇报',
      status: 'ENDED',
      sessionIds: [],
      attempt,
      createdAt: NOW,
      endedAt: NOW,
      endReason: 'FAILED',
    }
  }

  it.each(['agent-requirement-reviewer', 'agent-code-reviewer'])('retries explicit requirement review in analysis using the requirement reviewer, prior agent %s', async priorAgent => {
    const codeReviewer = { ...REVIEWER, agentId: 'agent-code-reviewer', preset: 'code-reviewer' }
    const h = harness(undefined, 1, { agents: [REVIEWER, codeReviewer] })
    const prior: AssignmentRecord = { ...endedAssignmentOf(1), agentId: priorAgent, role: 'review', stepId: 'step-review', sessionIds: ['sa-old'], currentSessionId: 'sa-old' }
    h.assignments.set(prior.assignmentId, prior)
    h.sessions.set('sa-old', { sessionId: 'sa-old', assignmentId: prior.assignmentId, ticketId: h.ticket.ticketId, agentId: priorAgent, preset: priorAgent === REVIEWER.agentId ? REVIEWER.preset : codeReviewer.preset, status: 'INTERRUPTED', startedAt: NOW, endedAt: NOW, metrics: { messages: 0, toolCalls: 0 } })
    Object.assign(h.ticket, { status: 'BLOCKED', attempt: 1, activeAssignmentId: prior.assignmentId, activeStepId: 'step-review', plan: [{ id: 'step-review', title: 'requirement review', stage: 'analysis', agentId: REVIEWER.agentId, instruction: 'review exact requirement version', role: 'review', reviewTarget: 'requirement', status: 'PASSED' }] })
    await h.dispatcher.relaunch(h.ticket, prior, 'new-session')
    const fresh = [...h.sessions.values()].find(x => x.status === 'RUNNING')!
    expect(fresh).toMatchObject({ agentId: REVIEWER.agentId, preset: REVIEWER.preset })
    expect(h.assignments.get(prior.assignmentId)).toMatchObject({ agentId: REVIEWER.agentId, role: 'review', stepId: 'step-review' })
    expect(h.sessions.get('sa-old')).toMatchObject({ agentId: priorAgent, status: 'INTERRUPTED' })
  })

  it('审核派发接受 REVIEW 状态的 Ticket', async () => {
    const h = harness(undefined, 1, { agents: [REVIEWER] })
    h.ticket.status = 'REVIEW'
    h.ticket.stage = 'requirements'
    h.ticket.activeStepId = 'step-review'
    h.ticket.plan = [{
      id: 'step-review', title: '需求审核', stage: 'requirements', agentId: REVIEWER.agentId,
      instruction: '审核需求', role: 'review', reviewTarget: 'requirement', status: 'PENDING',
    }]

    await h.dispatcher.dispatch(h.ticket)

    expect(h.ticket).toMatchObject({ status: 'IN_PROGRESS', activeStepId: 'step-review' })
    expect(activeAssignments(h)).toMatchObject([{ role: 'review', agentId: REVIEWER.agentId, status: 'RUNNING' }])
  })

  it('attempt 取 Ticket 与历史 Assignment 的最大值加一', async () => {
    const h = harness()
    h.ticket.attempt = 1
    h.assignments.set('asg-SA-T1-3', endedAssignmentOf(3))

    await h.dispatcher.dispatch(h.ticket)

    expect(activeAssignments(h)).toMatchObject([{ assignmentId: 'asg-SA-T1-4', attempt: 4, status: 'RUNNING' }])
    expect(h.ticket).toMatchObject({ attempt: 4, status: 'IN_PROGRESS' })
  })

  it('每次启动使用独立的 UUID Session ID', async () => {
    const h = harness()
    await h.dispatcher.dispatch(h.ticket)

    const sessionId = [...h.sessions.keys()][0]!
    expect(sessionId).toMatch(UUID_SUFFIX)
  })

  it('最后的 Assignment RUNNING 提交失败时整体收口，不留下运行中的分派', async () => {
    // updateAssignment 依次用于 Session 关联、隔离信息与最终 RUNNING 提交，让第三次失败。
    const h = harness('updateAssignment', 3)
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toThrow('updateAssignment failed')

    expect(h.ticket).toMatchObject({ status: 'BLOCKED' })
    expect(activeAssignments(h)).toHaveLength(0)
    expect([...h.assignments.values()]).toMatchObject([{ status: 'ENDED', endReason: 'FAILED' }])
    expect([...h.sessions.values()]).toMatchObject([{ status: 'FAILED' }])
  })

  it('派发所有权转移后，补偿不覆盖新 Assignment 与 Ticket', async () => {
    let h: Harness
    h = harness(undefined, 1, {
      deliver: async ticketId => {
        const newer: AssignmentRecord = {
          assignmentId: 'asg-SA-T1-later', ticketId, agentId: 'worker', stage: 'analysis',
          instruction: '接管执行', expectedOutput: '汇报', status: 'DISPATCHING',
          sessionIds: [], attempt: 2, createdAt: NOW,
        }
        h.assignments.set(newer.assignmentId, newer)
        await h.store.updateTicket(ticketId, current => ({
          ...current, status: 'ASSIGNED', activeAssignmentId: newer.assignmentId, attempt: 2,
        }))
        throw new Error('old delivery failed after ownership changed')
      },
    })

    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toThrow('old delivery failed after ownership changed')

    expect(h.ticket).toMatchObject({ status: 'ASSIGNED', activeAssignmentId: 'asg-SA-T1-later', attempt: 2 })
    expect(h.assignments.get('asg-SA-T1-1')?.status).toBe('ENDED')
    expect(h.assignments.get('asg-SA-T1-later')?.status).toBe('DISPATCHING')
  })

  it('重试准备写入失败时只收口本次 Session，保留原分派审计', async () => {
    const h = harness('updateTicket', 1)
    const prior = endedAssignmentOf(1)
    h.assignments.set(prior.assignmentId, prior)
    h.sessions.set('sa-old', {
      sessionId: 'sa-old', assignmentId: prior.assignmentId, ticketId: 'SA-T1', agentId: 'worker',
      preset: 'worker', status: 'FAILED', startedAt: NOW, endedAt: NOW, metrics: { messages: 0, toolCalls: 0 },
    })
    h.ticket.status = 'BLOCKED'
    h.ticket.attempt = 1
    h.ticket.activeAssignmentId = prior.assignmentId

    await expect(h.dispatcher.relaunch(h.ticket, prior, 'resume')).rejects.toThrow('updateTicket failed')

    expect(h.assignments.get(prior.assignmentId)).toMatchObject({ status: 'ENDED', endReason: 'FAILED' })
    const sessions = [...h.sessions.values()]
    expect(sessions).toHaveLength(2)
    const fresh = sessions.find(item => item.sessionId !== 'sa-old')!
    expect(fresh).toMatchObject({ status: 'FAILED' })
    expect(fresh.sessionId).toMatch(/^sa-worker-SA-T1-2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(h.ticket).toMatchObject({ status: 'BLOCKED', activeAssignmentId: prior.assignmentId })
  })
})

describe('真实装配与 Dispatcher 持久化的交界', () => {
  it.each(['worker', 'reviewer'] as const)('记录 %s 首派和重试实际投递的版本', async kind => {
    const review = kind === 'reviewer'
    const delivered = new Map<string, string>()
    let revision = 1
    const teamText = () => `团队规则：\n- 测试规则版本 ${revision}。`
    const h = harness(undefined, 1, {
      agents: review ? [REVIEWER] : [WORKER],
      workerPrompt: (ticket, _assignmentId, agentName, mode, permission, executionRoot) => {
        const reviewPrompt = review ? composeReviewerDispatch('requirement', ticket.ticketId, REVIEW_INSTRUCTION.requirement) : undefined
        return buildWorkerPromptWithTrace({
          ticket, agentName, permission, mode, executionRoot,
          instruction: review ? REVIEW_INSTRUCTION.requirement : '执行',
          stagePlan: '验证', origin: 'fixture', imported: '', prior: '', repairBlock: '',
          reviewBlock: reviewPrompt?.text ?? '', reviewFragments: reviewPrompt?.fragments,
          teamRules: teamText(), teamRulesRevision: revision,
        })
      },
      deliver: async (_ticketId, sessionId, text) => {
        delivered.set(sessionId, text)
        if (delivered.size === 1) throw new Error('fixture transport failure')
        return undefined
      },
    })
    if (review) {
      h.ticket.status = 'REVIEW'
      h.ticket.stage = 'requirements'
      h.ticket.activeStepId = 'step-review'
      h.ticket.plan = [{
        id: 'step-review', title: '需求审核', stage: 'requirements', agentId: REVIEWER.agentId,
        instruction: REVIEW_INSTRUCTION.requirement, role: 'review', reviewTarget: 'requirement', status: 'PENDING',
      }]
    }
    const firstRuleHash = hashPromptText(teamText())
    await expect(h.dispatcher.dispatch(h.ticket)).rejects.toThrow('fixture transport failure')
    const prior = [...h.assignments.values()][0]!
    const first = [...h.sessions.values()][0]!
    expect(first.status).toBe('FAILED')
    revision = 2
    await h.dispatcher.relaunch(h.ticket, prior, 'resume')
    const final = [...h.sessions.values()].find(item => item.status === 'RUNNING')!
    expect(delivered.size).toBe(2)
    expect(final.sessionId).not.toBe(first.sessionId)

    for (const [session, ruleHash, expectedRevision] of [[first, firstRuleHash, 1], [final, hashPromptText(teamText()), 2]] as const) {
      const trace = promptTraceSchema.parse(JSON.parse(JSON.stringify(session.promptTrace)))
      expect(trace.teamRules).toEqual({ revision: expectedRevision, hash: ruleHash })
      expect(trace.composedHash).toBe(hashPromptText(delivered.get(session.sessionId)!))
      expect(delivered.get(session.sessionId)).toContain(`工作目录：${session.executionRoot}`)
      expect(delivered.get(session.sessionId)?.split('\n')).not.toContain(`工作目录：${h.ticket.projectRoot}`)
      expect(delivered.get(session.sessionId)).toContain("不可将项目工具返回的登记路径当作当前执行目录")
      expect(trace.fragments.some(fragment => fragment.id === 'workflow.reviewer.plan.requirement')).toBe(review)
      expect(JSON.stringify(trace)).not.toContain('测试规则版本')
    }
  })
})
