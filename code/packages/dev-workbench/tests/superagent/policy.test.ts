import { describe, expect, it } from 'vitest'
import { ApprovalDesk } from '../../src/superagent/host/approvals.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { hostRemoteDenial, PolicyEngine } from '../../src/superagent/host/policy.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { ApprovalRecord, PolicyRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket: TicketRecord = {
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis', sourceKind: 'chat',
  status: 'IN_PROGRESS', stage: 'analysis', stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }], plan: [], autonomy: 'confirm', priority: 'P2',
  mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'o', createdAt: 'x', updatedAt: 'x', links: [],
}
const policy: PolicyRecord = {
  policyId: 'policy-SA-1-1', ticketId: 'SA-1', projectId: 'p', permissionCeiling: 'workspace-write',
  allowedTools: [], deniedTools: [], allowedCommands: [], deniedCommands: [], writes: ['/p'], network: false, version: 1, createdAt: 'x',
}
const store = { ticket: () => ticket, policy: () => policy, mandates: () => [] } as unknown as Store
const engine = new PolicyEngine(store, { ...DEFAULT_CONFIG })

describe('policy', () => {
  it('lets unrelated sessions pass', () => {
    expect(engine.check('other-session', 'dsh_dev_start_run', {})).toBeUndefined()
  })

  it('denies unregistered superagent sessions', () => {
    expect(engine.check('sa-worker-x', 'read_file', {})?.hard).toBe(true)
  })

  it('keeps the orchestrator read-only', () => {
    engine.register({ sessionId: 'sa-orch', ticketId: '', assignmentId: '', agentId: 'agent-orchestrator', role: 'orchestrator', preset: 'workbench-orchestrator', projectIds: ['p'] })
    expect(engine.check('sa-orch', 'dsh_dev_get_workspace', {})).toBeUndefined()
    expect(engine.check('sa-orch', 'dsh_dev_audit_project', {})).toBeUndefined()
    expect(engine.check('sa-orch', 'dsh_dev_create_defect', {})?.hard).toBe(true)
    expect(engine.check('sa-orch', 'dsh_dev_start_run', {})?.hard).toBe(true)
    expect(engine.check('sa-orch', 'dsh_superagent_ticket', { op: 'cancel' })).toBeUndefined()
  })

  it('revalidates bound Work project identities without expanding or rebinding the registered scope', async () => {
    const livePolicy = new PolicyEngine(store, DEFAULT_CONFIG)
    const p = {id:'p',projectRoot:'/p',projectPath:'/assets/p'}, q = {id:'q',projectRoot:'/q',projectPath:'/assets/q'}
    const workbenchScope = {workspaceRoot:'/workbench',projects:[p,q]}
    livePolicy.register({ sessionId:'sa-work-scope', ticketId:'', assignmentId:'', agentId:'agent-orchestrator', role:'orchestrator', preset:'workbench-orchestrator', workId:'work-1', projectIds:['p','q'], workbenchScope })
    livePolicy.register({ sessionId:'sa-worker-scope', ticketId:'SA-1', assignmentId:'A', agentId:'agent-product', role:'worker', preset:'requirement-engineer', workbenchScope:{workspaceRoot:'/workbench',projects:[p]} })
    livePolicy.register({ sessionId:'sa-worker-legacy', ticketId:'SA-1', assignmentId:'A', agentId:'agent-product', role:'worker', preset:'requirement-engineer' })
    let current: { workbenchWorkspaceRoot:string; projects: typeof p[]; archived:boolean } | undefined =
      {workbenchWorkspaceRoot:'/workbench',projects:[p,q],archived:false}
    const service = Object.assign(Object.create(SuperagentService.prototype), {deps:{policy:livePolicy,store,workControl:{context:async()=>current}}}) as SuperagentService
    expect(await service.workbenchProjectScope('sa-work-scope')).toEqual(workbenchScope)
    current={workbenchWorkspaceRoot:'/workbench',projects:[p,{id:'new',projectRoot:'/new',projectPath:'/assets/new'}],archived:false}
    expect(await service.workbenchProjectScope('sa-work-scope')).toEqual({workspaceRoot:'/workbench',projects:[p]})
    current={workbenchWorkspaceRoot:'/workbench',projects:[{...p,projectPath:'/different-assets'},q],archived:false}
    expect(await service.workbenchProjectScope('sa-work-scope')).toEqual({workspaceRoot:'/workbench',projects:[q]})
    current={workbenchWorkspaceRoot:'/other',projects:[p,q],archived:false}
    expect(await service.workbenchProjectScope('sa-work-scope')).toEqual({workspaceRoot:'',projects:[]})
    current={workbenchWorkspaceRoot:'/workbench',projects:[p],archived:true}
    expect(await service.workbenchProjectScope('sa-work-scope')).toEqual({workspaceRoot:'',projects:[]})
    current=undefined;expect(await service.workbenchProjectScope('sa-work-scope')).toEqual({workspaceRoot:'',projects:[]})
    expect(await service.workbenchProjectScope('sa-worker-scope')).toEqual({workspaceRoot:'/workbench',projects:[p]})
    expect(await service.workbenchProjectScope('sa-worker-legacy')).toEqual({workspaceRoot:'',projects:[]})
    expect(await service.workbenchProjectScope('professional')).toBeUndefined()
  })

  it('denies interactive and workbench-writing tools to workers', () => {
    engine.register({ sessionId: 'sa-worker', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent-product', role: 'worker', preset: 'requirement-engineer' })
    expect(engine.check('sa-worker', 'ask_user', {})?.hard).toBe(true)
    expect(engine.check('sa-worker', 'dsh_superagent_submit', {})?.hard).toBe(true)
    expect(engine.check('sa-worker', 'dsh_superagent_ticket', { op: 'cancel' })?.hard).toBe(true)
    expect(engine.check('sa-worker', 'dsh_dev_create_defect', {})?.hard).toBe(true)
    expect(engine.check('sa-worker', 'dsh_dev_audit_project', {})).toBeUndefined()
    expect(engine.check('sa-worker', 'read_file', {})).toBeUndefined()
  })

  it('enforces a hard audit allowlist even when workspace write is configured', () => {
    const audit: TicketRecord = { ...ticket, kind: 'technical-audit', technicalAudit: { paths: ['src/a.ts'], dimensions: ['模块边界'], timeboxMinutes: 20 } }
    const auditStore = { ticket: () => audit, policy: () => policy, mandates: () => [] } as unknown as Store
    const guard = new PolicyEngine(auditStore, { ...DEFAULT_CONFIG })
    guard.register({ sessionId: 'sa-audit', ticketId: audit.ticketId, assignmentId: 'A', agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' })
    expect(guard.check('sa-audit', 'dsh_superagent_audit_read', { path: 'src/a.ts' })).toBeUndefined()
    expect(guard.check('sa-audit', 'dsh_superagent_report', {})).toBeUndefined()
    for (const tool of ['bash', 'read_file', 'write_file', 'dsh_dev_start_run', 'dsh_superagent_git', 'dsh_dev_create_proposal', 'dsh_superagent_deliverable']) {
      expect(guard.check('sa-audit', tool, {})?.hard).toBe(true)
    }
  })

  it('allows the scoped test tool only for a confirmed testing development step', () => {
    const step = { id: 'test-dev', title: '测试自动化', instruction: '', stage: 'development' as const, agentId: 'agent-test-developer' }
    const scoped: TicketRecord = {
      ...ticket, kind: 'automation', stage: 'development', plan: [step],
      scenarioComposition: {
        entry: 'testing:automation-dev', resolverVersion: 1, workspaceIdentity: 'a', workspaceRevision: 0, projectRevision: 0,
        scenarioVersions: [], primaryScenarioIds: ['testing'], requiredScenarioIds: ['testing'],
        steps: [{ stepId: step.id, scenarioIds: ['testing'], agentId: step.agentId, preset: 'dev-workbench' }],
      },
    }
    const data = { ticket: () => scoped, assignment: () => ({ stepId: step.id }), policy: () => policy, mandates: () => [] } as unknown as Store
    const guard = new PolicyEngine(data, DEFAULT_CONFIG)
    guard.register({ sessionId: 'sa-test-dev', ticketId: scoped.ticketId, assignmentId: 'A', agentId: step.agentId, role: 'worker', preset: 'dev-workbench' })
    guard.register({ sessionId: 'sa-product-dev', ticketId: scoped.ticketId, assignmentId: 'B', agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' })
    expect(guard.check('sa-test-dev', 'dsh_superagent_test_asset', {})).toBeUndefined()
    expect(guard.check('sa-test-dev', 'dsh_superagent_report', {})).toBeUndefined()
    for (const tool of ['write_file', 'bash', 'dsh_superagent_git', 'dsh_dev_start_run']) {
      expect(guard.check('sa-test-dev', tool, {})?.hard).toBe(true)
    }
    expect(guard.check('sa-product-dev', 'dsh_superagent_test_asset', {})?.hard).toBe(true)
    scoped.scenarioComposition!.steps[0].scenarioIds = ['development']
    expect(guard.check('sa-test-dev', 'dsh_superagent_test_asset', {})?.hard).toBe(true)
  })

  it('denies hard commands', () => {
    engine.register({ sessionId: 'sa-worker2', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent-product', role: 'worker', preset: 'requirement-engineer' })
    expect(engine.check('sa-worker2', 'bash', { command: 'git push origin main' })?.hard).toBe(true)
  })

  it('limits the git tool to development and delivery workers', () => {
    engine.register({ sessionId: 'sa-worker3', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' })
    expect(engine.check('sa-worker3', 'dsh_superagent_git', { op: 'status' })?.hard).toBe(true)

    const devTicket: TicketRecord = { ...ticket, stage: 'development', stages: [{ name: 'development', status: 'RUNNING' }] }
    const devStore = { ticket: () => devTicket, policy: () => policy, mandates: () => [] } as unknown as Store
    const devEngine = new PolicyEngine(devStore, { ...DEFAULT_CONFIG })
    devEngine.register({ sessionId: 'sa-worker4', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' })
    expect(devEngine.check('sa-worker4', 'dsh_superagent_git', { op: 'status' })).toBeUndefined()
  })

  it('does not give the git tool to the orchestrator', () => {
    engine.register({ sessionId: 'sa-orch-git', ticketId: '', assignmentId: '', agentId: 'agent-orchestrator', role: 'orchestrator', preset: 'workbench-orchestrator' })
    expect(engine.check('sa-orch-git', 'dsh_superagent_git', { op: 'status' })?.hard).toBe(true)
  })

  it('lets a matching mandate override a soft policy denial', () => {
    const gatedPolicy: PolicyRecord = { ...policy, deniedTools: ['bash'] }
    const gatedStore = {
      ticket: () => ticket,
      policy: () => gatedPolicy,
      mandates: () => [{
        mandateId: 'mandate-bash', ticketId: 'SA-1', projectId: 'p', scope: 'session', operation: 'bash',
        policyVersion: 1, issuedAt: 'x', assignmentId: 'asg-approval', sessionId: 'sa-approved', agentId: 'agent-approved',
      }],
    } as unknown as Store
    const gated = new PolicyEngine(gatedStore, { ...DEFAULT_CONFIG })
    gated.register({ sessionId: 'sa-approved', ticketId: 'SA-1', assignmentId: 'asg-approval', agentId: 'agent-approved', role: 'worker', preset: 'development-engineer' })

    expect(gated.check('sa-approved', 'bash', {})).toBeUndefined()
  })

  it('does not reuse a mandate for another session or after expiry', () => {
    const gatedPolicy: PolicyRecord = { ...policy, deniedTools: ['bash'] }
    const gatedStore = {
      ticket: () => ticket,
      policy: () => gatedPolicy,
      mandates: () => [{
        mandateId: 'mandate-bash', ticketId: 'SA-1', projectId: 'p', scope: 'session', operation: 'bash',
        policyVersion: 1, issuedAt: 'x', expiresAt: '2000-01-01T00:00:00.000Z', assignmentId: 'asg-approval', sessionId: 'sa-approved', agentId: 'agent-approved',
      }],
    } as unknown as Store
    const gated = new PolicyEngine(gatedStore, { ...DEFAULT_CONFIG })
    gated.register({ sessionId: 'sa-other', ticketId: 'SA-1', assignmentId: 'asg-other', agentId: 'agent-other', role: 'worker', preset: 'development-engineer' })

    expect(gated.check('sa-other', 'bash', {})?.hard).toBe(false)
    expect(gated.check('sa-other', 'bash', {})?.reason).toContain('策略拒绝工具')
  })

  it('rejects direct Host Remote calls from agent sessions', () => {
    const identity = { sessionId: 'sa-worker-host', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent', role: 'worker' as const, preset: 'development-engineer' }

    expect(hostRemoteDenial(identity.sessionId, identity, 'decideApproval')?.hard).toBe(true)
    expect(hostRemoteDenial('unregistered-agent', undefined, 'setProjectPolicy')?.hard).toBe(true)
    expect(hostRemoteDenial(undefined, undefined, 'projectPolicy')).toBeUndefined()
  })
})

describe('approval expiry', () => {
  it('only one racing Git approval may grant and resume, even when a broad scope was requested', async () => {
    let current: ApprovalRecord = {
      approvalId: 'a', ticketId: ticket.ticketId, projectId: 'p', operation: 'git:push', policyVersion: 1,
      status: 'pending', scope: 'once', createdAt: 'x', tool: 'git', reason: 'push',
    }
    const grants: unknown[] = []
    let resumes = 0
    const desk = new ApprovalDesk({
      store: {
        approval: () => current,
        updateApproval: async (_: string, fn: (row: ApprovalRecord) => ApprovalRecord) => {
          await Promise.resolve()
          return current = fn(current)
        },
        putMandate: async (value: unknown) => { grants.push(value) },
        appendEvent: async () => {}, updateTicket: async () => ticket, approvals: () => [current],
      } as unknown as Store,
      policy: { policyVersion: () => 1 } as unknown as PolicyEngine,
      mustTicket: () => ticket, detail: () => ({} as never), deliver: async () => {},
      resume: async () => { resumes++ },
    })
    const approve = () => desk.decideApproval('a', true, 'ticket', 'owner')
    const results = await Promise.allSettled([approve(), approve(), desk.decideApproval('a', false, 'once', 'owner')])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(grants).toHaveLength(1)
    expect(grants[0]).toMatchObject({ scope: 'once' })
    expect(current).toMatchObject({ status: 'approved', decidedBy: 'owner', scope: 'once' })
    expect(resumes).toBe(1)
  })

  it('expires an approval when the policy version changed before decision', async () => {
    let approval: ApprovalRecord = {
      approvalId: 'approval-stale', ticketId: 'SA-1', projectId: 'p', assignmentId: 'asg-1', sessionId: 'sa-worker',
      agentId: 'agent', resource: '/p', policyVersion: 1, tool: 'bash', operation: 'bash', reason: 'needs approval',
      status: 'pending', scope: 'once', createdAt: 'x',
    }
    const events: string[] = []
    let blockedReason = ''
    const approvalStore = {
      approval: () => approval,
      updateApproval: async (_id: string, update: (value: ApprovalRecord) => ApprovalRecord) => { approval = update(approval); return approval },
      appendEvent: async (_ticketId: string, type: string, message: string) => { events.push(`${type}:${message}`) },
    } as unknown as Store
    const approvalPolicy = {
      policyVersion: () => 2,
      block: async (_ticketId: string, reason: string) => { blockedReason = reason },
    } as unknown as PolicyEngine
    const desk = new ApprovalDesk({
      store: approvalStore,
      policy: approvalPolicy,
      mustTicket: () => ticket,
      detail: () => ({} as never),
      deliver: async () => undefined,
    })

    await expect(desk.decideApproval('approval-stale', true, 'once', 'ui')).rejects.toThrow('审批已过期')
    expect(approval.status).toBe('expired')
    expect(events.some(item => item.startsWith('approval.expired:'))).toBe(true)
    expect(blockedReason).toContain('策略版本已变化')
  })
})

describe('blocking a ticket releases its worker', () => {
  it('ends the RUNNING assignment so the slot is not held while approval is pending', async () => {
    const target = { ...ticket }
    const assignments = [{
      assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stepId: 'step-1',
      status: 'RUNNING', currentSessionId: 'sess-1',
    }] as unknown as Record<string, unknown>[]
    const sessions = [{ sessionId: 'sess-1', ticketId: 'SA-1', status: 'RUNNING' }] as unknown as Record<string, unknown>[]
    const events: string[] = []
    const blockingStore = {
      ticket: (id: string) => (id === 'SA-1' ? target : undefined),
      policy: () => policy,
      mandates: () => [],
      tickets: () => [target],
      assignments: (ticketId: string) => assignments.filter(item => item.ticketId === ticketId),
      updateAssignment: async (id: string, update: (current: any) => any) => {
        const index = assignments.findIndex(item => item.assignmentId === id)
        assignments[index] = update(assignments[index])
      },
      updateSession: async (id: string, update: (current: any) => any) => {
        const index = sessions.findIndex(item => item.sessionId === id)
        sessions[index] = update(sessions[index])
      },
      updateTicket: async (_id: string, update: (current: any) => any) => {
        Object.assign(target, update(target))
      },
      appendEvent: async (_id: string, type: string) => { events.push(type) },
    } as unknown as Store
    const blocking = new PolicyEngine(blockingStore, { ...DEFAULT_CONFIG })
    await blocking.block('SA-1', '等待审批：命令被策略拒绝')

    expect(target.status).toBe('BLOCKED')
    expect(events).toContain('ticket.blocked')
    expect(assignments[0].status).toBe('ENDED')
    expect(assignments[0].endReason).toBe('INTERRUPTED')
    expect(sessions[0].status).toBe('INTERRUPTED')
  })

describe('approval scopes for commands', () => {
  const mandate = {
    mandateId: 'm-1', ticketId: 'SA-1', projectId: 'p', scope: 'ticket',
    operation: 'command:old command text', policyVersion: 1, issuedAt: 'x',
    basis: { kind: 'approval', approvalId: 'a-1', reason: '批准', at: 'x' },
  } as const
  const scopedStore = { ticket: () => ticket, policy: () => policy, mandates: () => [mandate] } as unknown as Store
  const scoped = new PolicyEngine(scopedStore, { ...DEFAULT_CONFIG })
  scoped.register({ sessionId: 'sa-worker-scope', ticketId: 'SA-1', assignmentId: 'asg-1', agentId: 'agent', role: 'worker', preset: 'dev-workbench' })

  it('lets a ticket-scoped approval cover later command text changes', () => {
    expect(scoped.check('sa-worker-scope', 'pwsh', { command: 'Set-Location x; python -m pytest -q' })).toBeUndefined()
  })
  it('allows pytest evidence commands without per-command approval', () => {
    expect(scoped.check('sa-worker-scope', 'pwsh', { command: 'python -m pytest --junitxml=workspace/reports/x.xml' })).toBeUndefined()
  })
})
})
