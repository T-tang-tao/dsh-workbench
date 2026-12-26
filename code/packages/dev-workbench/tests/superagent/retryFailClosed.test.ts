import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime, StopOutcome } from '../../src/superagent/host/runtime.ts'
import type {
  AssignmentRecord, IsolationRecord, SessionRecord, StageName, StageRecord, TicketRecord,
} from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

const NOW = '2026-12-06T00:00:00.000Z'
const STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']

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

function ticketOf(projectRoot: string): TicketRecord {
  const stages: StageRecord[] = STAGES.map((name, index) => ({ name, status: index === 0 ? 'READY' : 'PENDING' }))
  return {
    ticketId: 'SA-RETRY-FC',
    projectId: 'demo',
    projectRoot,
    title: '失败关闭重试',
    goal: '验证重试前确认旧执行停止',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'BLOCKED',
    stage: 'analysis',
    stages,
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [],
    autonomy: 'manual',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
    activeAssignmentId: 'asg-old',
  }
}

function assignmentOf(): AssignmentRecord {
  return {
    assignmentId: 'asg-old',
    ticketId: 'SA-RETRY-FC',
    agentId: 'agent-developer',
    stage: 'analysis',
    role: 'execute',
    instruction: '执行',
    expectedOutput: 'report',
    status: 'ENDED',
    endReason: 'FAILED',
    endedAt: NOW,
    sessionIds: ['sa-old'],
    currentSessionId: 'sa-old',
    attempt: 1,
    createdAt: NOW,
  }
}

function sessionOf(): SessionRecord {
  return {
    sessionId: 'sa-old',
    assignmentId: 'asg-old',
    ticketId: 'SA-RETRY-FC',
    agentId: 'agent-developer',
    preset: 'development-engineer',
    status: 'FAILED',
    startedAt: NOW,
    endedAt: NOW,
    metrics: { messages: 0, toolCalls: 0 },
  }
}

function isolationOf(root: string): IsolationRecord {
  return {
    isolationId: 'iso-old',
    ticketId: 'SA-RETRY-FC',
    assignmentId: 'asg-old',
    sessionId: 'sa-old',
    projectRoot: root,
    executionRoot: join(root, 'tmp', 'old'),
    dataRoot: join(root, 'tmp', 'old', 'data'),
    reportRoot: join(root, 'tmp', 'old', 'reports'),
    env: {},
    intent: 'write',
    mode: 'directory',
    status: 'leased',
    cleanup: 'on-complete',
    createdAt: NOW,
  }
}

describe('retry fail-closed', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let ensureCalls: string[]
  let stopOutcome: StopOutcome
  let releaseError: Error | undefined
  let ensureError: Error | undefined
  let checkpointPaths: string[]
  let config: typeof DEFAULT_CONFIG

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-retry-fc-'))
    store = new Store(memoryDomain() as never)
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    ensureCalls = []
    stopOutcome = {
      kind: 'confirmed',
      observation: { state: 'stopped', source: 'agents', epoch: 'test', at: NOW },
    }
    releaseError = undefined
    ensureError = undefined
    checkpointPaths = ['code/tests/test_login.py']

    config = { ...DEFAULT_CONFIG, maxConcurrentWorkers: 3, artifactsSubdir: '.dev-workbench/superagent' }
    const project = { id: 'demo', name: 'Demo', projectRoot: root }
    const workbench = {
      available: () => true,
      projects: async () => [project],
      project: async () => project,
      assets: async () => ({}),
      run: async () => undefined,
    } as unknown as WorkbenchPort
    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => {
        ensureCalls.push(options.sessionId)
        if (ensureError) throw ensureError
        return { id: options.sessionId }
      },
      prompt: async () => undefined,
      cancel: async () => undefined,
      stop: async () => stopOutcome,
    } as unknown as Runtime
    const isolation = {
      acquire: async (request: { ticketId: string; assignmentId: string; sessionId: string }) => {
        const record: IsolationRecord = { ...isolationOf(root), isolationId: `iso-${request.sessionId}`, sessionId: request.sessionId, assignmentId: request.assignmentId, status: 'leased' }
        await store.putIsolation(record)
        return record
      },
      release: async (isolationId: string) => {
        if (releaseError) throw releaseError
        return store.updateIsolation(isolationId, current => ({ ...current, status: 'released', releasedAt: NOW }))
      },
      releaseForAssignment: async () => undefined,
      reconcile: async () => undefined,
      directoryCheckpointPaths: async () => checkpointPaths,
    }
    service = new SuperagentService({
      store,
      config,
      runtime,
      workbench,
      policy: new PolicyEngine(store, config),
      isolation: isolation as never,
    })
  })

  afterEach(async () => {
    service.close()
    await rm(root, { recursive: true, force: true })
  })

  async function seed(): Promise<void> {
    await store.putTicket(ticketOf(root))
    await store.putAssignment(assignmentOf())
    await store.putSession(sessionOf())
    await store.putIsolation(isolationOf(root))
  }

  it('refuses ordinary development before creating an attempt in strict mode without an isolated executor', async () => {
    config.strictNativeToolScope = true
    const ticket = ticketOf(root)
    const id = ticket.ticketId
    await store.putTicket({ ...ticket, status: 'READY', stage: 'development', attempt: 0, activeAssignmentId: undefined,
      stages: ticket.stages.map(stage => ({ ...stage, status: stage.name === 'requirements' || stage.name === 'design' ? 'PASSED' : stage.name === 'development' ? 'READY' : 'PENDING' })),
      plan: [{ id: 'dev', title: 'Development', stage: 'development', role: 'execute', agentId: 'agent-developer', instruction: 'Implement and self-test', status: 'PENDING' }],
    })
    await expect(service.startTicket(id)).rejects.toThrow(/严格工具范围.*受限执行器/)
    expect(store.ticket(id)).toMatchObject({ status: 'READY', attempt: 0 })
    expect(store.assignments(id)).toEqual([])
    expect(store.sessions(id)).toEqual([])
    expect(store.isolations(id)).toEqual([])
    expect(ensureCalls).toEqual([])
  })

  it.each(['new-session', 'reassign', 'resume'] as const)('refuses %s before altering a retained development lease in strict mode', async mode => {
    config.strictNativeToolScope = true
    await seed()
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, ticket => ({ ...ticket, stage: 'development', activeStepId: 'dev',
      stages: ticket.stages.map(stage => ({ ...stage, status: stage.name === 'requirements' || stage.name === 'design' ? 'PASSED' : stage.name === 'development' ? 'FAILED' : 'PENDING' })),
      plan: [{ id: 'dev', title: 'Development', stage: 'development', role: 'execute', agentId: 'agent-developer', instruction: 'Implement and self-test', status: 'FAILED' }],
    }))
    await store.updateAssignment('asg-old', assignment => ({ ...assignment, stage: 'development', stepId: 'dev' }))
    const oldTicket = store.ticket(id)
    const oldAssignment = store.assignment('asg-old')
    const oldSession = store.session('sa-old')
    const oldLease = store.isolation('iso-old')
    await expect(service.retryTicket(id, mode)).rejects.toThrow(/严格工具范围.*受限执行器/)
    expect(store.ticket(id)).toEqual(oldTicket)
    expect(store.assignment('asg-old')).toEqual(oldAssignment)
    expect(store.session('sa-old')).toEqual(oldSession)
    expect(store.isolation('iso-old')).toEqual(oldLease)
    expect(ensureCalls).toEqual([])
  })

  it('clears a persisted development queue request instead of dispatching under strict mode', async () => {
    config.strictNativeToolScope = true
    const ticket = ticketOf(root)
    const id = ticket.ticketId
    await store.putTicket({ ...ticket, status: 'READY', stage: 'development', attempt: 0, activeAssignmentId: undefined, queuedAt: NOW,
      stages: ticket.stages.map(stage => ({ ...stage, status: stage.name === 'requirements' || stage.name === 'design' ? 'PASSED' : stage.name === 'development' ? 'READY' : 'PENDING' })),
      plan: [{ id: 'dev', title: 'Development', stage: 'development', role: 'execute', agentId: 'agent-developer', instruction: 'Implement and self-test', status: 'PENDING' }],
    })
    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()
    expect(store.ticket(id)).toMatchObject({ status: 'BLOCKED', attempt: 0, blockedReason: expect.stringMatching(/受限执行器/) })
    expect(store.ticket(id)?.queuedAt).toBeUndefined()
    expect(store.assignments(id)).toEqual([])
    expect(store.sessions(id)).toEqual([])
    expect(store.isolations(id)).toEqual([])
    expect(ensureCalls).toEqual([])
  })

  async function seedRecheck(locator = 'code/tests/test_login.py::test_login'): Promise<void> {
    const ticket = ticketOf(root)
    const id = ticket.ticketId
    await store.putTicket({
      ...ticket, stage: 'development', latestEvalId: 'old-eval',
      activeStepId: 'produce', blockedReason: 'formal-test',
      plan: [
        { id: 'produce', title: 'Develop', stage: 'development', role: 'execute', agentId: 'agent-developer', instruction: 'Implement', status: 'FAILED' },
        { id: 'review', title: 'Independent review', stage: 'development', role: 'review', agentId: 'agent-code-reviewer', instruction: 'Review', status: 'PENDING' },
      ],
      stages: ticket.stages.map(stage => stage.name === 'development' ? { ...stage, status: 'FAILED' } : stage),
    })
    await store.putAssignment({ ...assignmentOf(), stage: 'development', stepId: 'produce', endReason: 'COMPLETED', isolationId: 'iso-old' })
    await store.putSession({ ...sessionOf(), status: 'SUCCEEDED' })
    await store.putIsolation({ ...isolationOf(root), status: 'released' })
    await store.putReport({ reportId: 'old-report', ticketId: id, assignmentId: 'asg-old', sessionId: 'sa-old', state: 'ready',
      summary: 'Implementation handed over', deliverables: ['code/tests/test_login.py'], unresolved: [], createdAt: NOW,
      evidence: [{ acId: 'AC-1', kind: 'test', locator, note: 'test definition' }],
    })
    await store.putEval({ evalId: 'old-eval', ticketId: id, assignmentId: 'asg-old', stage: 'development', gate: 'INCOMPLETE',
      checks: [{ name: 'formal-test', ok: false, detail: 'No execution proof' }], summary: 'formal-test', createdAt: NOW,
    })
  }

  it('rechecks the original report without spawning a worker or approving independent review', async () => {
    await seedRecheck()
    const result = await service.recheckDirectoryStepReport('SA-RETRY-FC', 'old-eval')
    expect(result.status).toBe('REVIEW')
    const current = store.ticket('SA-RETRY-FC')!
    expect(current.plan.map(step => step.status)).toEqual(['PASSED', 'PENDING'])
    expect(store.eval(current.latestEvalId!)).toMatchObject({ gate: 'PASS', formalQuality: { status: 'not-run' } })
    expect(store.eval('old-eval')?.gate).toBe('INCOMPLETE')
    expect(ensureCalls).toEqual([])
    await expect(service.recheckDirectoryStepReport('SA-RETRY-FC', 'old-eval')).rejects.toThrow()
    expect(store.evals(current.ticketId)).toHaveLength(2)
    const detail = service.ticket(current.ticketId)
    expect(detail.eval?.gate).toBe('PASS')
    expect(detail.evalHistory).toMatchObject([{ evalId: 'old-eval', assignmentId: 'asg-old', gate: 'INCOMPLETE', checks: [{ name: 'formal-test', ok: false }] }])
  })

  it.each(['released', 'vanished after confirmed stop', 'still exists', 'not stopped', 'port may be held'])(
    'rechecks an existing test design without a formal run if cleanup is %s', async cleanup => {
    await seedRecheck()
    checkpointPaths = ['workspace/docs/test-plan.md']
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, item => ({
      ...item, stage: 'testing', plan: [
        { id: 'produce', title: 'Design tests', stage: 'testing', agentId: 'agent-tester', instruction: 'Design', status: 'FAILED' },
        { id: 'verify', title: 'Verify real run', stage: 'testing', agentId: 'agent-tester', instruction: 'Verify', dependsOn: ['produce'], status: 'PENDING' },
      ],
    }))
    await store.updateAssignment('asg-old', item => ({ ...item, stage: 'testing' }))
    await store.putReport({ ...store.report('old-report')!, deliverables: checkpointPaths,
      evidence: [{ acId: 'AC-1', kind: 'file', locator: checkpointPaths[0], note: 'design only' }],
    })
    await store.putEval({ ...store.eval('old-eval')!, stage: 'testing' })
    if (cleanup !== 'released') {
      const executionRoot = join(root, 'isolated-worker')
      if (cleanup === 'still exists') await mkdir(executionRoot)
      await store.updateIsolation('iso-old', item => ({
        ...item,
        executionRoot,
        status: 'failed',
        releasedAt: NOW,
        releaseReason: 'Windows EBUSY',
        port: cleanup === 'port may be held' ? 49152 : undefined,
        stop: cleanup === 'not stopped' ? undefined : {
          state: 'stop-confirmed', requestedAt: NOW, reason: 'ready', requestedBy: 'report', confirmedAt: NOW,
        },
      }))
    }
    if (!['released', 'vanished after confirmed stop'].includes(cleanup)) {
      await expect(service.recheckDirectoryStepReport(id, 'old-eval')).rejects.toThrow()
      expect(store.ticket(id)).toMatchObject({ status: 'BLOCKED', latestEvalId: 'old-eval' })
      expect(ensureCalls).toEqual([])
      return
    }
    const result = await service.recheckDirectoryStepReport(id, 'old-eval')
    expect(result.status).toBe('REVIEW')
    expect(store.ticket(id)?.plan.map(step => step.status)).toEqual(['PASSED', 'PENDING'])
    expect(store.eval(store.ticket(id)!.latestEvalId!)?.formalQuality?.status).toBe('not-run')
    expect(ensureCalls).toEqual([])
  })

  it.each(['run:missing', 'code/tests/wrong.py::test_login'])('rejects unverified evidence %s without changing the blocked ticket', async locator => {
    await seedRecheck(locator)
    await expect(service.recheckDirectoryStepReport('SA-RETRY-FC', 'old-eval')).rejects.toThrow()
    expect(store.ticket('SA-RETRY-FC')).toMatchObject({ status: 'BLOCKED', latestEvalId: 'old-eval' })
    expect(ensureCalls).toEqual([])
  })

  it('allows a later failed step its own bounded retry budget without resetting Ticket history', async () => {
    await seed()
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, item => ({ ...item, attempt: 3, stage: 'requirements', activeStepId: 'draft', plan: [
      { id: 'analysis', title: 'Analysis', stage: 'analysis', agentId: 'agent-product', instruction: 'Analyze', status: 'PASSED' },
      { id: 'draft', title: 'Draft', stage: 'requirements', agentId: 'agent-product', instruction: 'Draft', status: 'FAILED' },
    ] }))
    await store.putAssignment({ ...assignmentOf(), assignmentId: 'asg-analysis', stage: 'analysis', stepId: 'analysis', attempt: 1, createdAt: '2026-12-05T00:00:00.000Z', sessionIds: ['old-1', 'old-2'] })
    await store.updateAssignment('asg-old', item => ({ ...item, stage: 'requirements', stepId: 'draft', agentId: 'agent-product', attempt: 3 }))
    const retried = await service.retryTicket(id, 'new-session')
    expect(retried).toMatchObject({ attempt: 4, stepAttempt: 2, maxAttempts: 3 })
    expect(store.ticket(id)).toMatchObject({ status: 'IN_PROGRESS', attempt: 4, activeAssignmentId: 'asg-old' })
    expect(store.ticket(id)?.plan.map(step => step.status)).toEqual(['PASSED', 'RUNNING'])
    expect(store.ticket(id)?.stages.find(stage => stage.name === 'requirements')).toMatchObject({ status: 'RUNNING', assignmentId: 'asg-old' })
    expect(store.assignment('asg-old')?.sessionIds).toHaveLength(2)
    expect(store.assignment('asg-analysis')?.sessionIds).toEqual(['old-1', 'old-2'])
    const policy = new PolicyEngine(store, { ...DEFAULT_CONFIG, strictNativeToolScope: true })
    const assignment = store.assignment('asg-old')!
    await store.putPolicy(policy.defaultTicketPolicy(store.ticket(id)!))
    const sessionId = assignment.currentSessionId!
    policy.register({ sessionId, ticketId: id, assignmentId: assignment.assignmentId, agentId: 'agent-product', role: 'worker', preset: 'requirement-engineer' })
    const request = { projectId: 'demo', expectedRevision: 0, idempotencyKey: 'retry-draft', moduleId: 'todo', title: 'Draft' }
    expect(policy.check(sessionId, 'dsh_dev_create_requirement_draft', { request })).toBeUndefined()
    expect(policy.check(sessionId, 'dsh_dev_create_requirement_draft', { request: { ...request, projectId: 'other' } })?.hard).toBe(true)
    expect(policy.check(sessionId, 'dsh_dev_activate_requirement_version', { request })?.hard).toBe(true)
    const moduleRequest = { projectId: 'demo', moduleId: 'todo', status: 'draft', idempotencyKey: 'declare-todo' }
    expect(policy.check(sessionId, 'dsh_dev_module_create', { request: moduleRequest })?.hard).toBe(true)
    await store.updateTicket(id, item => ({ ...item, origin: { kind: 'requirement', id: 'REQ-1', title: 'Todo', moduleId: 'todo', revision: 'RV-REQ-1-0001' }, links: [{ kind: 'requirement', id: 'REQ-1', title: 'Todo' }] }))
    expect(policy.check(sessionId, 'dsh_dev_module_create', { request: moduleRequest })).toBeUndefined()
    const productDocRequest = { projectId: 'demo', moduleId: 'todo', requirementId: 'REQ-1',
      requirementVersionId: 'RV-REQ-1-0001', expectedRevision: 'missing', body: '## Product behavior' }
    expect(policy.check(sessionId, 'dsh_dev_create_product_doc_draft', productDocRequest)).toBeUndefined()
    const indexRequest = { projectId:'demo', moduleId:'todo', requirementId:'REQ-1',
      requirementVersionId:'RV-REQ-1-0001', expectedRevision:'missing', kind:'module-readme' }
    expect(policy.check(sessionId, 'dsh_dev_create_requirement_index_draft', indexRequest)).toBeUndefined()
    expect(policy.check(sessionId, 'dsh_dev_create_requirement_index_draft', { ...indexRequest, kind:'module-index' })).toBeUndefined()
    for (const invalid of [{ ...indexRequest, projectId:'other' }, { ...indexRequest, moduleId:'other' },
      { ...indexRequest, requirementVersionId:'RV-REQ-1-0002' }, { ...indexRequest, kind:'arbitrary' },
      { ...indexRequest, expectedRevision:'old' }, { ...indexRequest, body:'invented' }, { ...indexRequest, path:'elsewhere' }]) {
      expect(policy.check(sessionId, 'dsh_dev_create_requirement_index_draft', invalid)?.hard).toBe(true)
    }
    for (const invalid of [{ ...productDocRequest, projectId: 'other' }, { ...productDocRequest, moduleId: 'foreign' },
      { ...productDocRequest, requirementId: 'REQ-2' }, { ...productDocRequest, requirementVersionId: 'RV-REQ-1-0002' },
      { ...productDocRequest, expectedRevision: 'old' }, { ...productDocRequest, path: 'foreign/path' },
      { ...productDocRequest, status: 'active' }]) {
      expect(policy.check(sessionId, 'dsh_dev_create_product_doc_draft', invalid)?.hard).toBe(true)
    }
    for (const invalid of [{ ...moduleRequest, projectId: 'other' }, { ...moduleRequest, moduleId: 'foreign' }, { ...moduleRequest, status: 'active' }, { ...moduleRequest, docs: 'foreign/path' }, { ...moduleRequest, name: 'renamed' }, { ...moduleRequest, idempotencyKey: '' }]) {
      expect(policy.check(sessionId, 'dsh_dev_module_create', { request: invalid })?.hard).toBe(true)
    }
    expect(policy.check(sessionId, 'dsh_dev_entity_patch', { request: moduleRequest })?.hard).toBe(true)
    expect(policy.check(sessionId, 'dsh_dev_module_create', { request: { ...moduleRequest, docs: 'docs/功能模块/todo' } })).toBeUndefined()
    await store.updateTicket(id, item => ({ ...item, origin: { ...item.origin!, moduleId: undefined } }))
    expect(policy.check(sessionId, 'dsh_dev_module_create', { request: moduleRequest })?.hard).toBe(true)
    await store.updateTicket(id, item => ({ ...item, status: 'PAUSED', origin: { ...item.origin!, moduleId: 'todo' } }))
    expect(policy.check(sessionId, 'dsh_dev_module_create', { request: moduleRequest })?.hard).toBe(true)
    const functional = { projectId:'demo', moduleId:'todo', requirementId:'REQ-1',
      requirementVersionId:'RV-REQ-1-0001', action:'read' }
    expect(policy.check(sessionId,'dsh_dev_functional_case_draft',functional)?.hard).toBe(true)
    await store.updateTicket(id, item => ({ ...item, kind: 'test-design', status:'IN_PROGRESS',
      stage:'testing', activeStepId:'case-design', plan:[{ id:'case-design',title:'Cases',stage:'testing',
        agentId:'agent-tester',role:'execute',instruction:'Design cases',status:'RUNNING' }] }))
    await store.updateAssignment('asg-old', item => ({ ...item, stage:'testing', stepId:'case-design',
      agentId:'agent-tester',role:'execute',status:'RUNNING' }))
    policy.register({ sessionId, ticketId:id, assignmentId:assignment.assignmentId, agentId:'agent-tester',
      role:'worker',preset:'dev-workbench' })
    expect(policy.check(sessionId,'dsh_dev_functional_case_draft',functional)).toBeUndefined()
    const write = {...functional,action:'write',expectedRevision:'a'.repeat(64),cases:[{caseId:'demo_todo_01'}]}
    expect(policy.check(sessionId,'dsh_dev_functional_case_draft',write)).toBeUndefined()
    for(const invalid of [{...functional,projectId:'other'},{...functional,moduleId:'other'},
      {...functional,requirementVersionId:'RV-REQ-2-0001'},{...functional,action:'approve'},
      {...write,expectedRevision:'missing'},{...write,reviewed:true},{...write,path:'other.csv'}])
      expect(policy.check(sessionId,'dsh_dev_functional_case_draft',invalid)?.hard).toBe(true)
    expect(policy.check(sessionId,'dsh_dev_start_run',{projectId:'demo'})?.hard).toBe(true)
    await store.updateTicket(id,item=>({...item,status:'PAUSED'}))
    expect(policy.check(sessionId,'dsh_dev_functional_case_draft',write)?.hard).toBe(true)


  })

  it('returns the retry step and stage to FAILED when the replacement session fails to start', async () => {
    await seed()
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, item => ({ ...item, activeStepId: 'analysis', plan: [
      { id: 'analysis', title: 'Analysis', stage: 'analysis', agentId: 'agent-developer', instruction: 'Analyze', status: 'FAILED' },
    ], stages: item.stages.map(stage => stage.name === 'analysis' ? { ...stage, status: 'FAILED' } : stage) }))
    await store.updateAssignment('asg-old', item => ({ ...item, stepId: 'analysis' }))
    ensureError = new Error('replacement session start failed')
    await expect(service.retryTicket(id, 'new-session')).rejects.toThrow('replacement session start failed')
    expect(store.ticket(id)).toMatchObject({ status: 'BLOCKED' })
    expect(store.ticket(id)?.plan[0]?.status).toBe('FAILED')
    expect(store.ticket(id)?.stages[0]?.status).toBe('FAILED')
    expect(store.assignment('asg-old')?.status).toBe('ENDED')
    expect(store.isolations(id).every(row => row.status === 'released')).toBe(true)
  })

  it('counts prior assignments of the same step, but not an earlier step of the same stage', async () => {
    await seed()
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, item => ({ ...item, attempt: 7, activeStepId: 'draft', stage: 'requirements', plan: [
      { id: 'analysis', title: 'Earlier step', stage: 'requirements', agentId: 'agent-developer', instruction: 'Analyze', status: 'PASSED' },
      { id: 'draft', title: 'Draft', stage: 'requirements', agentId: 'agent-developer', instruction: 'Draft', status: 'FAILED' },
    ] }))
    await store.putAssignment({ ...assignmentOf(), assignmentId: 'asg-previous-step', stage: 'requirements', stepId: 'analysis', createdAt: '2026-12-03T00:00:00.000Z', sessionIds: ['other-1', 'other-2'] })
    await store.putAssignment({ ...assignmentOf(), assignmentId: 'asg-previous-draft', stage: 'requirements', stepId: 'draft', createdAt: '2026-12-04T00:00:00.000Z', sessionIds: ['draft-1'], currentSessionId: 'draft-1' })
    await store.updateAssignment('asg-old', item => ({ ...item, stage: 'requirements', stepId: 'draft', sessionIds: ['draft-2', 'sa-old'] }))
    await expect(service.retryTicket(id, 'reassign')).rejects.toThrow('当前步骤已达最大执行次数')
    expect(ensureCalls).toEqual([])
    expect(store.ticket(id)).toMatchObject({ status: 'BLOCKED', attempt: 7 })
  })

  it('still refuses a step that exhausted its own three attempts', async () => {
    await seed()
    const id = 'SA-RETRY-FC'
    await store.updateTicket(id, item => ({ ...item, attempt: 9, activeStepId: 'analysis', plan: [
      { id: 'analysis', title: 'Analysis', stage: 'analysis', agentId: 'agent-developer', instruction: 'Analyze', status: 'FAILED' },
    ] }))
    await store.updateAssignment('asg-old', item => ({ ...item, stepId: 'analysis', sessionIds: ['old-1', 'old-2', 'sa-old'] }))
    await expect(service.retryTicket(id, 'new-session')).rejects.toThrow('当前步骤已达最大执行次数')
    expect(ensureCalls).toEqual([])
    expect(store.ticket(id)).toMatchObject({ status: 'BLOCKED', attempt: 9 })
  })

  it('停止超时时不创建新 Session，Ticket 以 RETRY_STOP_UNCONFIRMED 阻塞', async () => {
    await seed()
    stopOutcome = { kind: 'timeout' }

    await expect(service.retryTicket('SA-RETRY-FC', 'new-session'))
      .rejects.toThrow('RETRY_STOP_UNCONFIRMED')

    expect(ensureCalls).toHaveLength(0)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(1)
    expect(store.ticket('SA-RETRY-FC')).toMatchObject({ status: 'BLOCKED' })
    expect(store.ticket('SA-RETRY-FC')?.blockedReason).toContain('RETRY_STOP_UNCONFIRMED')
    expect(store.events('SA-RETRY-FC').some(item => item.type === 'ticket.retry-blocked')).toBe(true)
    expect(store.assignment('asg-old')?.status).toBe('ENDED')
  })

  it('隔离释放抛错时同样失败关闭，保留隔离证据', async () => {
    await seed()
    releaseError = new Error('释放失败')

    await expect(service.retryTicket('SA-RETRY-FC', 'new-session'))
      .rejects.toThrow('RETRY_STOP_UNCONFIRMED')

    expect(ensureCalls).toHaveLength(0)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(1)
    expect(store.ticket('SA-RETRY-FC')?.blockedReason).toContain('RETRY_STOP_UNCONFIRMED')
    expect(store.isolation('iso-old')).toMatchObject({ status: 'leased', stop: { state: 'stop-confirmed' }, releaseReason: expect.stringContaining('释放失败') })
    expect(store.isolation('iso-old')?.releasedAt).toBeUndefined()
    expect(store.events('SA-RETRY-FC').some(item => item.type === 'isolation.cleanup-pending')).toBe(true)
    expect(store.assignment('asg-old')?.status).toBe('ENDED')
  })

  it('停止确认且旧隔离释放后正常创建新 Session', async () => {
    await seed()

    await service.retryTicket('SA-RETRY-FC', 'new-session')

    expect(ensureCalls).toHaveLength(1)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(2)
    expect(store.isolation('iso-old')?.status).toBe('released')
    expect(store.assignment('asg-old')).toMatchObject({ status: 'RUNNING' })
    expect(store.assignment('asg-old')?.currentSessionId).not.toBe('sa-old')
    expect(store.ticket('SA-RETRY-FC')?.status).toBe('IN_PROGRESS')
  })

  it('并发重试只创建一条新 Session', async () => {
    await seed()

    const results = await Promise.allSettled([
      service.retryTicket('SA-RETRY-FC', 'new-session'),
      service.retryTicket('SA-RETRY-FC', 'new-session'),
    ])

    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(ensureCalls).toHaveLength(1)
    expect(store.sessions('SA-RETRY-FC')).toHaveLength(2)
    expect(store.assignment('asg-old')?.status).toBe('RUNNING')
  })
})
