import { execFileSync } from 'node:child_process'
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { ExecutionIsolationManager } from '../../src/superagent/host/isolation.ts'
import { sourceRevision } from '../../src/shared/source-revision.ts'
import { withCallerSession } from '../../src/superagent/host/call-session.ts'
import { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, SessionRecord, StageName, StageRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'

vi.setConfig({ testTimeout: 30_000 })

const NOW = '2026-11-05T00:00:00.000Z'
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

describe('等待对象、排队与策略版本（真实 Store/PolicyEngine + 假 Runtime）', () => {
  let root = ''
  let store: Store
  let policy: PolicyEngine
  let service: SuperagentService
  let prompts: { sessionId: string; text: string }[]
  let identities: Map<string, { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }>
  let cancelled: string[]
  let cancelFailure: Error | undefined

  function ticketOf(ticketId: string, overrides: Partial<TicketRecord> = {}): TicketRecord {
    const stages: StageRecord[] = STAGES.map((name, index) => ({
      name,
      status: index === 0 ? 'READY' : 'PENDING',
    }))
    return {
      ticketId,
      projectId: 'demo',
      projectRoot: root,
      title: `任务 ${ticketId}`,
      goal: '验证排队与等待对象',
      kind: 'requirement',
      sourceKind: 'chat',
      status: 'READY',
      stage: 'analysis',
      stages,
      acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
      plan: [],
      autonomy: 'manual',
      priority: 'P2',
      mode: 'async',
      attempt: 0,
      maxAttempts: 3,
      dependsOn: [],
      revision: 1,
      createdBy: 'tester',
      createdAt: NOW,
      updatedAt: NOW,
      links: [],
      ...overrides,
    }
  }

  function assignmentOf(ticketId: string, assignmentId: string, sessionId: string): AssignmentRecord {
    return {
      assignmentId,
      ticketId,
      agentId: 'agent-developer',
      stage: 'analysis',
      role: 'execute',
      instruction: '执行',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: [sessionId],
      currentSessionId: sessionId,
      attempt: 1,
      createdAt: NOW,
    }
  }

  function sessionOf(ticketId: string, assignmentId: string, sessionId: string): SessionRecord {
    return {
      sessionId,
      assignmentId,
      ticketId,
      agentId: 'agent-developer',
      preset: 'development-engineer',
      status: 'RUNNING',
      startedAt: NOW,
      metrics: { messages: 0, toolCalls: 0 },
    }
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-queue-'))
    store = new Store(memoryDomain() as never)
    identities = new Map()
    prompts = []
    cancelled = []
    cancelFailure = undefined
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    policy = new PolicyEngine(store, { ...DEFAULT_CONFIG })

    const runtime = {
      hostEpoch: 'fixture-receiver',
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async (sessionId: string, text: string) => { prompts.push({ sessionId, text }) },
      cancel: async (sessionId: string) => {
        cancelled.push(sessionId)
        if (cancelFailure) throw cancelFailure
      },
      stop: async (sessionId: string) => {
        cancelled.push(sessionId)
        return {
          kind: 'confirmed' as const,
          observation: { state: 'stopped' as const, source: 'agents' as const, epoch: 'test', at: NOW },
        }
      },
    } as unknown as Runtime

    const project = { id: 'demo', name: 'Demo', projectRoot: root, sourceCheckoutPath: root }
    const workbench = {
      available: () => true,
      projects: async () => [project],
      project: async () => project,
      assets: async () => ({}),
      run: async () => undefined,
    } as unknown as WorkbenchPort

    service = new SuperagentService({
      store,
      config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
      runtime,
      workbench,
      policy,
    })
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('captures the registered workspace and asset roots at real Worker dispatch, never from future lookups', async () => {
    const workbench = (service as unknown as {deps:{workbench:WorkbenchPort}}).deps.workbench
    let workspaceRoot = join(root,'workspace')
    const registeredRoot = workspaceRoot
    const projectPath = join(root,'assets')
    workbench.state = async () => ({workspaceRoot})
    workbench.project = async () => ({id:'demo',name:'Demo',projectRoot:root,projectPath})
    const id = 'SA-BOUND-SCOPE'
    await store.putTicket(ticketOf(id))
    const running = await service.startTicket(id)
    const assignment = store.assignment(running.activeAssignmentId!)!
    const sessionId = assignment.currentSessionId!
    expect(await service.workbenchProjectScope(sessionId)).toEqual({workspaceRoot:registeredRoot,projects:[{id:'demo',projectRoot:root,projectPath}]})
    workspaceRoot = join(root,'another-workspace')
    expect(await service.workbenchProjectScope(sessionId)).toEqual({workspaceRoot:registeredRoot,projects:[{id:'demo',projectRoot:root,projectPath}]})
    await store.updateTicket(id,current=>({...current,projectRoot:join(root,'replacement-root')}))
    expect(await service.workbenchProjectScope(sessionId)).toEqual({workspaceRoot:'',projects:[]})
  })

  it('pauses an idle READY ticket after resume without rewriting historical attempts or dispatching', async () => {
    const id = 'SA-IDLE-RESUME'
    await store.putTicket(ticketOf(id, { status: 'PAUSED', activeAssignmentId: 'asg-old', attempt: 3 }))
    const assignment = { ...assignmentOf(id, 'asg-old', 'session-old'), status: 'ENDED' as const, endReason: 'INTERRUPTED' as const, endedAt: NOW }
    const session = { ...sessionOf(id, 'asg-old', 'session-old'), status: 'INTERRUPTED' as const, endedAt: NOW }
    await store.putAssignment(assignment); await store.putSession(session)
    await service.resumeTicket(id)
    expect(store.ticket(id)?.status).toBe('READY')
    const before = store.ticket(id)!
    expect(await service.pauseTicket(id)).toMatchObject({ status: 'PAUSED', attempt: 3, revision: before.revision + 1 })
    expect(store.assignment('asg-old')).toEqual(assignment)
    expect(store.session('session-old')).toEqual(session)
    expect(store.ticket(id)?.queuedAt).toBeUndefined()
    expect(prompts).toEqual([]); expect(cancelled).toEqual([])
    expect(store.events(id).map(e => e.type)).toContain('ticket.paused')
  })

  it('rejects idle READY pause when queued or an assignment is not ended', async () => {
    await store.putTicket(ticketOf('SA-QUEUED-PAUSE', { queuedAt: NOW }))
    await expect(service.pauseTicket('SA-QUEUED-PAUSE')).rejects.toThrow()
    expect(store.ticket('SA-QUEUED-PAUSE')?.queuedAt).toBe(NOW)
    await store.putTicket(ticketOf('SA-ACTIVE-PAUSE'))
    await store.putAssignment(assignmentOf('SA-ACTIVE-PAUSE','asg-active','session-active'))
    await expect(service.pauseTicket('SA-ACTIVE-PAUSE')).rejects.toThrow()
    expect(store.assignment('asg-active')?.status).toBe('RUNNING')
    expect(prompts).toEqual([]); expect(cancelled).toEqual([])
  })

  it('reports quarantined terminal assignments as occupied global slots without claiming active workers', async () => {
    await store.putTicket(ticketOf('SA-OLD', { status: 'CANCELLED' }))
    await store.putAssignment({ ...assignmentOf('SA-OLD','asg-old','session-old'), status: 'ENDED', stop: { state: 'quarantined', requestedAt: NOW, reason: 'unknown stop', requestedBy: 'recovery' } })
    await store.putTicket(ticketOf('SA-NEW', { queuedAt: NOW }))
    expect((await service.board('demo')).health).toMatchObject({ workers: 0, occupiedWorkers: 1, maxWorkers: 1, queue: 1 })
    expect(prompts).toEqual([])
  })
  it('READY 未排队时等启动，排队后等槽位', async () => {
    await store.putTicket(ticketOf('SA-WAIT'))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('start')

    await store.updateTicket('SA-WAIT', current => ({ ...current, queuedAt: NOW }))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('queue')

    await store.updateTicket('SA-WAIT', current => ({ ...current, queuedAt: undefined, status: 'BLOCKED' }))
    expect(service.ticket('SA-WAIT').ticket.waitingOn).toBe('human')
  })

  it('前置 Ticket 未完成时不占用槽位，完成后才派发', async () => {
    await store.putTicket(ticketOf('SA-PREREQ', { status: 'REVIEW' }))
    await store.putTicket(ticketOf('SA-DEPENDENT', { dependsOn: ['SA-PREREQ'] }))
    await expect(service.startTicket('SA-DEPENDENT')).rejects.toThrow('SA-PREREQ 尚未完成')
    expect(store.assignments('SA-DEPENDENT')).toHaveLength(0)
    expect(store.ticket('SA-DEPENDENT')?.queuedAt).toBeUndefined()

    await store.updateTicket('SA-PREREQ', current => ({ ...current, status: 'COMPLETED' }))
    expect((await service.startTicket('SA-DEPENDENT')).status).toBe('IN_PROGRESS')
    expect(store.assignments('SA-DEPENDENT')).toHaveLength(1)
  })

  it('建单只允许绑定已存在的同项目前置 Ticket', async () => {
    await store.putTicket(ticketOf('SA-OTHER', { projectId: 'other' }))
    await store.putTicket(ticketOf('SA-PARENT'))
    const create = (dependsOn: string[]) => service.createTicket({ projectId: 'demo', title: '后续任务', goal: '检查依赖', dependsOn }, 'tester')
    await expect(create(['SA-OTHER'])).rejects.toThrow('不属于当前项目')
    await expect(create(['SA-MISSING'])).rejects.toThrow('不存在')
    await expect(create(['SA-PARENT', ' SA-PARENT '])).rejects.toThrow('不能重复')
    expect((await create(['SA-PARENT'])).dependsOn).toEqual(['SA-PARENT'])
  })

  it('projects recorded Prompt metadata but keeps uncited audit reads internal', async () => {
    await store.putTicket(ticketOf('SA-TRACE'))
    await store.putAssignment(assignmentOf('SA-TRACE', 'A-TRACE', 'S-TRACE'))
    const hash = 'a'.repeat(64)
    const trace = { pack: 'workbench', packVersion: 5, pluginVersion: '0.1.6', composedHash: hash, teamRules: { revision: 0, hash }, fragments: [] }
    await store.putSession({
      ...sessionOf('SA-TRACE', 'A-TRACE', 'S-TRACE'),
      promptTrace: trace,
      auditReads: [{ path: 'uncited.ts', locator: `uncited.ts@sha256:${hash}` }],
    })
    const session = service.ticket('SA-TRACE').sessions.find(item => item.sessionId === 'S-TRACE')
    expect(session?.promptTrace).toEqual(trace)
    expect(session).not.toHaveProperty('auditReads')
  })

  it('binds an audit report to the verified read of the approved file', async () => {
    await writeFile(join(root, 'main.ts'), 'export const value = 1')
    await expect(service.createTicket({ projectId: 'demo', title: '审计', goal: '核对', kind: 'technical-audit' }, 'ui')).rejects.toThrow('时间盒')
    const ticket = await service.createTicket({
      projectId: 'demo', title: '审计', goal: '核对', kind: 'technical-audit', autonomy: 'auto',
      technicalAudit: { paths: ['main.ts'], dimensions: ['模块边界'], timeboxMinutes: 15 },
    }, 'ui')
    expect(ticket).toMatchObject({ autonomy: 'manual', stage: 'analysis', status: 'READY' })
    const running = await service.startTicket(ticket.ticketId)
    const assignment = store.assignment(running.activeAssignmentId!)!
    const sessionId = assignment.currentSessionId!
    const isolation = store.isolation(assignment.isolationId!)!
    expect(isolation.intent).toBe('read')
    expect(store.session(sessionId)?.executionRoot).toBe(isolation.dataRoot)
    const result = await service.readTechnicalAuditFile('main.ts', sessionId)
    const report = { ticketId: ticket.ticketId, state: 'progress' as const, summary: '范围已核对' }
    await expect(service.report({ ...report, evidence: [{ acId: 'AC-AUDIT-1', kind: 'audit-file', locator: 'fake' }] }, sessionId))
      .rejects.toThrow('已核验读取')
    await expect(service.report({ ...report, evidence: [{ acId: 'AC-AUDIT-2', kind: 'audit-file', locator: result.locator }] }, sessionId))
      .rejects.toThrow('已核验读取')
    await expect(service.report({ ...report, deliverables: ['out.md'] }, sessionId)).rejects.toThrow('不允许提交项目产物')
    await expect(service.report({ ...report, evidence: [{ acId: 'AC-AUDIT-1', kind: 'audit-file', locator: result.locator }] }, sessionId))
      .resolves.toBeDefined()
  })

  it('preserves the queue timestamp of a blocked write and dispatches another project', async () => {
    const otherRoot = join(root, 'other-project')
    await mkdir(otherRoot)
    const workbench = (service as unknown as { deps: { workbench: WorkbenchPort } }).deps.workbench
    const first = await workbench.project('demo')
    if (!first) throw new Error('Missing demo fixture')
    const second = { ...first, id: 'second', name: 'Second', projectRoot: otherRoot, sourceCheckoutPath: otherRoot }
    workbench.projects = async () => [first, second]
    workbench.project = async id => [first, second].find(project => project.id === id)
    const leaseRoot = await mkdtemp(join(tmpdir(), 'sa-queue-lease-'))
    const manager = new ExecutionIsolationManager(store, { root: leaseRoot })
    const held = await manager.acquire({ ticketId: 'SA-HELD', assignmentId: 'old-assignment', sessionId: 'old-session', projectRoot: root, intent: 'write' })
    try {
      await store.putTicket(ticketOf('SA-SAME'))
      const queued = await service.startTicket('SA-SAME')
      expect(queued).toMatchObject({ status: 'READY', waitingOn: 'queue' })
      expect(queued.queuedAt).toBeTruthy()
      expect(store.assignments('SA-SAME')).toHaveLength(0)
      await store.putTicket(ticketOf('SA-DIFFERENT', { projectId: 'second', projectRoot: otherRoot, queuedAt: queued.queuedAt }))
      await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()
      expect(store.ticket('SA-SAME')?.queuedAt).toBe(queued.queuedAt)
      expect(store.assignments('SA-SAME')).toHaveLength(0)
      expect(store.ticket('SA-DIFFERENT')?.status).toBe('IN_PROGRESS')
    } finally {
      await manager.release(held.isolationId, 'test')
      await rm(leaseRoot, { recursive: true, force: true })
    }
  })

  it('dispatches two version tasks from a separate registered source without modifying assets or original refs', async () => {
    const source=join(root,'code');await mkdir(source);await writeFile(join(root,'asset-marker.txt'),'assets')
    const git=(...args:string[])=>execFileSync('git',args,{cwd:source,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.test')
    await writeFile(join(source,'README.md'),'fixture')
    git('add','.');git('commit','-m','seed');const originalSeed=git('rev-parse','HEAD')
    git('switch','-c','release/example');await writeFile(join(source,'README.md'),'isolated version');git('commit','-am','version seed');const seed=git('rev-parse','HEAD');git('switch','main')
    git('remote','add','origin','https://github.com/fixture/repo.git')
    git('update-ref','refs/remotes/origin/release/example',seed)
    const deps=(service as unknown as {deps:ConstructorParameters<typeof SuperagentService>[0]}).deps
    const ledger={projectId:'demo',revision:1,errors:[],git:{available:true,repos:[{root:source}]},releases:[{releaseId:'V1',status:'active',repository:'fixture/repo',repositoryStatus:'confirmed',owner:'owner',targetBranch:'release/example',baselineBranch:'main',requirements:[{requirementId:'REQ-1',targetBranch:'release/example'},{requirementId:'REQ-2',targetBranch:'release/example'}]}]}
    const leaseRoot=await mkdtemp(join(tmpdir(),'sa-scoped-queue-'))
    const manager=new ExecutionIsolationManager(store,{root:leaseRoot})
    const scoped=new SuperagentService({...deps,config:{...deps.config,maxConcurrentWorkers:2},isolation:manager,workbench:{...deps.workbench,project:async()=>({id:'demo',name:'Demo',projectRoot:root,sourceCheckoutPath:source}),releaseTargetSnapshot:async()=>ledger as never}})
    const version=(id:string)=>({releaseId:'V1',ledgerRevision:1,repository:'fixture/repo',integrationBranch:'release/example',finalTarget:'main',owner:'owner',requirementIds:[id],initialBaseCommit:seed})
    try {
      for(const [id,req] of [['SA-V1','REQ-1'],['SA-V2','REQ-2']]) await store.putTicket(ticketOf(id,{links:[{kind:'requirement',id:req,title:req}],versionTarget:version(req)}))
      await scoped.startTicket('SA-V1')
      await scoped.startTicket('SA-V2')
      expect(store.ticket('SA-V1')?.status).toBe('IN_PROGRESS')
      expect(store.ticket('SA-V2')?.status).toBe('IN_PROGRESS')
      const leases=store.isolations().filter(row=>row.status==='leased')
      expect(leases).toHaveLength(2)
      expect(leases.every(row=>row.repoRoot===source&&row.projectRoot===root)).toBe(true)
      expect(await readFile(join(root,'asset-marker.txt'),'utf8')).toBe('assets')
      expect(new Set(leases.map(row=>row.executionRoot)).size).toBe(2)
      expect(leases.map(row=>row.gitScope?.branch).sort()).toEqual(['sa/sa-v1','sa/sa-v2'])
      const lease=leases.find(row=>row.ticketId==='SA-V1')!,session=store.sessions('SA-V1').at(-1)!
      const actual=await scoped.formalRunSourceLocation(session.sessionId,'demo',root)
      expect(actual).toMatchObject({checkoutPath:lease.executionRoot,projectRoot:root})
      expect(await sourceRevision(actual)).toMatchObject({root:lease.executionRoot,commit:seed})
      expect((await sourceRevision({checkoutPath:source,projectRoot:root}))?.commit).toBe(originalSeed)
      expect(seed).not.toBe(originalSeed)
      await expect(scoped.formalRunSourceLocation(session.sessionId,'demo',join(root,'other'))).rejects.toThrow(/项目|scope/i)
      await store.updateIsolation(lease.isolationId,row=>({...row,stop:{state:'stop-pending',requestedAt:NOW,reason:'fixture',requestedBy:'recovery'}}))
      await expect(scoped.formalRunSourceLocation(session.sessionId,'demo',root)).rejects.toThrow()
      await store.updateIsolation(lease.isolationId,row=>({...row,stop:undefined}))
      expect(git('branch','--show-current')).toBe('main')
      expect(git('rev-parse','HEAD')).toBe(originalSeed)
      // Existing documented control artifacts live under .dev-workbench, not
      // the source tree. No tracked code or other untracked source may change.
      expect(git('status','--porcelain','--untracked-files=all').split('\n').filter(line=>line&&!line.startsWith('?? .dev-workbench/'))).toEqual([])
      expect(git('show','HEAD:README.md')).toBe('fixture')
      expect(prompts).toHaveLength(2)
    } finally {
      for(const id of ['SA-V1','SA-V2']) if(store.ticket(id)?.status==='IN_PROGRESS') await scoped.cancelTicket(id)
      await rm(leaseRoot,{recursive:true,force:true})
    }
  })

  it('requires a durable human version handoff receipt before dispatching a received checkpoint', async () => {
    const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    const remote=await mkdtemp(join(tmpdir(),'sa-handoff-remote-'))
    const bare=(...args:string[])=>execFileSync('git',args,{cwd:remote,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
    bare('init','--bare','-b','main');git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.test')
    await writeFile(join(root,'README.md'),'fixture');git('add','.');git('commit','-m','seed')
    git('branch','release/example');const seed=git('rev-parse','HEAD')
    git('config','url.'+remote.replaceAll('\\','/')+'.insteadOf','https://github.com/fixture/handoff.git')
    git('remote','add','origin','https://github.com/fixture/handoff.git');git('push','origin','main','release/example')
    git('switch','-c','sa/sa-handoff');await writeFile(join(root,'checkpoint.txt'),'handoff');git('add','.');git('commit','-m','checkpoint')
    const checkpoint=git('rev-parse','HEAD');git('push','origin','sa/sa-handoff');git('switch','main');git('branch','-D','sa/sa-handoff')
    const deps=(service as unknown as {deps:ConstructorParameters<typeof SuperagentService>[0]}).deps
    const ledger={projectId:'demo',revision:1,errors:[],git:{available:true,repos:[{root}]},releases:[{releaseId:'V1',status:'active',repository:'fixture/handoff',repositoryStatus:'confirmed',owner:'owner',targetBranch:'release/example',baselineBranch:'main',requirements:[{requirementId:'REQ-1',targetBranch:'release/example'}]}]}
    const isolatedRoot=await mkdtemp(join(tmpdir(),'sa-handoff-isolated-'))
    const manager=new ExecutionIsolationManager(store,{root:isolatedRoot})
    const scoped=new SuperagentService({...deps,isolation:manager,workbench:{...deps.workbench,releaseTargetSnapshot:async()=>ledger as never}})
    const id='SA-HANDOFF'
    await store.putTicket(ticketOf(id,{status:'BLOCKED',links:[{kind:'requirement',id:'REQ-1',title:'req'}],versionTarget:{releaseId:'V1',ledgerRevision:1,repository:'fixture/handoff',integrationBranch:'release/example',finalTarget:'main',owner:'owner',requirementIds:['REQ-1'],initialBaseCommit:seed}}))
    await store.putAssignment({...assignmentOf(id,'asg-old','old-remote-session'),status:'ENDED',endReason:'COMPLETED',endedAt:NOW})
    await store.putSession({...sessionOf(id,'asg-old','old-remote-session'),status:'SUCCEEDED',endedAt:NOW})
    const input={ticketId:id,expectedRevision:1,checkpoint,previousWriter:'old-device',receivingHost:'new-device',previousWriterStopped:true}
    try {
      await expect(withCallerSession('untrusted-worker',()=>scoped.confirmVersionHandoff(input))).rejects.toThrow(/仅用户/)
      await expect(scoped.confirmVersionHandoff({...input,previousWriterStopped:false})).rejects.toThrow(/停止|stopped/i)
      expect(store.ticket(id)?.versionHandoff).toBeUndefined()
      await expect(scoped.confirmVersionHandoff({...input,checkpoint:'f'.repeat(40)})).rejects.toThrow(/检查点/)
      const pending=store.ticket(id)!
      expect(pending.versionHandoff).toMatchObject({state:'pending',checkpoint:'f'.repeat(40)})
      expect(pending.status).toBe('BLOCKED')
      expect(scoped.ticket(id).ticket.nextAction?.label).toBe('确认远端交接检查点')
      await expect(scoped.retryTicket(id,'new-session')).rejects.toThrow(/交接待确认/)
      expect(prompts).toHaveLength(0)
      const revised={...input,expectedRevision:pending.revision}
      await expect(scoped.confirmVersionHandoff(revised)).rejects.toThrow(/不能静默/)
      const accepted=await scoped.confirmVersionHandoff({...revised,replacePending:true})
      expect(accepted.versionHandoff).toMatchObject({state:'confirmed',checkpoint,previousWriter:'old-device',receivingHost:'new-device'})
      expect(store.ticket(id)?.versionHandoff?.state).toBe('confirmed')
      expect(accepted.nextAction?.label).toBe('开始接手')
      expect(git('rev-parse','HEAD')).toBe(seed)
      expect(git('rev-parse','sa/sa-handoff')).toBe(checkpoint)
      expect(prompts).toHaveLength(0)
      await expect(scoped.confirmVersionHandoff(input)).rejects.toThrow(/revision|版本/i)
      bare('update-ref','refs/heads/sa/sa-handoff',seed)
      await expect(scoped.retryTicket(id,'new-session')).rejects.toThrow(/检查点/)
      expect(store.ticket(id)?.status).toBe('BLOCKED')
      expect(store.assignments(id)).toHaveLength(1)
      expect(prompts).toHaveLength(0)
      bare('update-ref','refs/heads/sa/sa-handoff',checkpoint)
      const started=await scoped.retryTicket(id,'new-session')
      expect(started.status).toBe('IN_PROGRESS')
      expect(store.isolations(id).find(row=>row.status==='leased')?.seedCommit).toBe(checkpoint)
      expect(prompts).toHaveLength(1)
      expect(cancelled).not.toContain('old-remote-session')
    } finally {
      if(store.ticket(id)?.status==='IN_PROGRESS') await scoped.cancelTicket(id)
      await rm(isolatedRoot,{recursive:true,force:true})
      await rm(remote,{recursive:true,force:true})
    }
  })

  it('preserves the original Assignment and selected mode for a queued retry', async () => {
    await store.putTicket(ticketOf('SA-WORKER', { status: 'IN_PROGRESS' }))
    await store.putAssignment(assignmentOf('SA-WORKER', 'asg-worker', 'sa-worker-busy'))
    await store.putTicket(ticketOf('SA-RETRY', { status: 'BLOCKED', activeAssignmentId: 'asg-original', attempt: 1 }))
    await store.putAssignment({
      ...assignmentOf('SA-RETRY', 'asg-original', 'unused'),
      status: 'ENDED', endReason: 'FAILED', sessionIds: [], currentSessionId: undefined,
    })

    const queued = await service.retryTicket('SA-RETRY', 'resume')
    expect(queued).toMatchObject({ status: 'BLOCKED', waitingOn: 'queue' })
    expect(store.ticket('SA-RETRY')?.queuedRetry).toEqual({ assignmentId: 'asg-original', mode: 'resume' })
    const enqueuedAt = store.ticket('SA-RETRY')?.queuedAt
    await store.updateAssignment('asg-worker', current => ({ ...current, status: 'ENDED', endReason: 'COMPLETED' }))
    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const latest = store.ticket('SA-RETRY')!
    expect(latest.activeAssignmentId).toBe('asg-original')
    expect(latest.queuedAt).toBeUndefined()
    expect(latest.queuedRetry).toBeUndefined()
    expect(store.assignments('SA-RETRY')).toHaveLength(1)
    expect(store.assignment('asg-original')?.dispatchTimings).toMatchObject([{ queuedAt: enqueuedAt }])
    expect(prompts.some(item => item.text.includes('重试（resume）'))).toBe(true)
  })

  it('槽位满时排队，出队后自动派发并清除 queuedAt', async () => {
    await store.putTicket(ticketOf('SA-OCC', { status: 'IN_PROGRESS' }))
    await store.putAssignment(assignmentOf('SA-OCC', 'asg-occ', 'sa-worker-occ'))
    await store.putSession(sessionOf('SA-OCC', 'asg-occ', 'sa-worker-occ'))

    await store.putTicket(ticketOf('SA-Q1'))
    await store.putTicket(ticketOf('SA-Q2'))

    const first = await service.startTicket('SA-Q1')
    expect(first.queuedAt).toBeTruthy()
    expect(first.waitingOn).toBe('queue')
    const second = await service.startTicket('SA-Q2')
    expect(second.queuedAt).toBeTruthy()

    const board = await service.board('demo')
    const positions = board.tickets
      .filter(item => ['SA-Q1', 'SA-Q2'].includes(item.ticket.ticketId))
      .map(item => item.queuePosition)
      .sort()
    expect(positions).toEqual([1, 2])

    await store.updateAssignment('asg-occ', current => ({ ...current, status: 'ENDED', endReason: 'COMPLETED', endedAt: NOW }))
    await store.updateSession('sa-worker-occ', current => ({ ...current, status: 'SUCCEEDED', endedAt: NOW }))

    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const started = store.ticket('SA-Q1')!
    expect(started.queuedAt).toBeUndefined()
    expect(['ASSIGNED', 'IN_PROGRESS']).toContain(started.status)
    expect(prompts.some(item => item.sessionId.startsWith('sa-worker-SA-Q1'))).toBe(true)
    expect(store.events('SA-Q1').some(item => item.type === 'assignment.started')).toBe(true)
    expect(store.assignments('SA-Q1')[0]?.dispatchTimings).toMatchObject([{ queuedAt: first.queuedAt }])
  })

  it('执行超时后结束记录、阻塞 Ticket、取消 Session 并让队列补位', async () => {
    await store.putTicket(ticketOf('SA-TIMEOUT', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-timeout', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-TIMEOUT', 'asg-timeout', 'sa-worker-timeout'),
      startedAt: '2026-11-05T00:00:00.000Z',
      deadlineAt: '2026-11-05T00:15:00.000Z',
    })
    await store.putSession(sessionOf('SA-TIMEOUT', 'asg-timeout', 'sa-worker-timeout'))
    await store.putTicket(ticketOf('SA-NEXT'))
    const queued = await service.startTicket('SA-NEXT')
    expect(queued.queuedAt).toBeTruthy()

    await (service as unknown as { expireAssignments(now: Date): Promise<void> })
      .expireAssignments(new Date('2026-11-05T00:16:00.000Z'))

    expect(store.assignment('asg-timeout')).toMatchObject({ status: 'ENDED', endReason: 'TIMEOUT' })
    expect(store.session('sa-worker-timeout')).toMatchObject({ status: 'TIMED_OUT' })
    expect(store.ticket('SA-TIMEOUT')).toMatchObject({ status: 'BLOCKED' })
    expect(store.ticket('SA-TIMEOUT')?.blockedReason).toContain('执行超时')
    expect(store.events('SA-TIMEOUT').some(item => item.type === 'assignment.timed-out')).toBe(true)
    expect(cancelled).toContain('sa-worker-timeout')
    expect(store.ticket('SA-NEXT')?.queuedAt).toBeUndefined()
    expect(['ASSIGNED', 'IN_PROGRESS']).toContain(store.ticket('SA-NEXT')?.status)
  })
  it('未到期 Assignment 保持运行', async () => {
    await store.putTicket(ticketOf('SA-NOT-DUE', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-not-due', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-NOT-DUE', 'asg-not-due', 'sa-worker-not-due'),
      deadlineAt: '2026-11-05T00:30:00.000Z',
    })
    await store.putSession(sessionOf('SA-NOT-DUE', 'asg-not-due', 'sa-worker-not-due'))

    await (service as unknown as { expireAssignments(now: Date, drain?: boolean): Promise<void> })
      .expireAssignments(new Date('2026-11-05T00:16:00.000Z'))

    expect(store.assignment('asg-not-due')?.status).toBe('RUNNING')
    expect(store.ticket('SA-NOT-DUE')?.status).toBe('IN_PROGRESS')
  })

  it('首次派发持久化按项目策略计算的 deadlineAt', async () => {
    await service.setProjectPolicy('demo', { timeoutMinutes: 7 })
    await store.putTicket(ticketOf('SA-DEADLINE'))

    const before = Date.now()
    await service.startTicket('SA-DEADLINE')
    const assignment = store.assignments('SA-DEADLINE').at(-1)!
    const deadline = Date.parse(assignment.deadlineAt ?? '')

    expect(assignment.status).toBe('RUNNING')
    expect(deadline).toBeGreaterThanOrEqual(before + 6 * 60_000)
    expect(deadline).toBeLessThan(Date.now() + 8 * 60_000)
  })

  it('重启恢复时先识别超时，不把到期 Assignment 标成普通中断', async () => {
    await store.putTicket(ticketOf('SA-EXPIRED-BOOT', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-expired-boot', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-EXPIRED-BOOT', 'asg-expired-boot', 'sa-worker-expired-boot'),
      deadlineAt: '2026-11-04T23:59:00.000Z',
    })
    await store.putSession(sessionOf('SA-EXPIRED-BOOT', 'asg-expired-boot', 'sa-worker-expired-boot'))

    await (service as unknown as { recover(): Promise<void> }).recover()

    expect(store.assignment('asg-expired-boot')).toMatchObject({ status: 'ENDED', endReason: 'TIMEOUT' })
    expect(store.session('sa-worker-expired-boot')?.status).toBe('TIMED_OUT')
    expect(store.ticket('SA-EXPIRED-BOOT')?.blockedReason).toContain('执行超时')
  })

  it('重试生成新的 deadlineAt 并清除旧终态', async () => {
    await service.setProjectPolicy('demo', { timeoutMinutes: 7 })
    await store.putTicket(ticketOf('SA-RETRY', { status: 'BLOCKED', attempt: 1, activeAssignmentId: 'asg-retry' }))
    await store.putAssignment({
      ...assignmentOf('SA-RETRY', 'asg-retry', 'sa-worker-retry'),
      status: 'ENDED',
      endReason: 'FAILED',
      endedAt: '2026-11-05T00:10:00.000Z',
      deadlineAt: '2026-11-05T00:10:00.000Z',
    })

    const before = Date.now()
    await service.retryTicket('SA-RETRY', 'new-session')
    const assignment = store.assignment('asg-retry')!
    const deadline = Date.parse(assignment.deadlineAt ?? '')

    expect(assignment).toMatchObject({ status: 'RUNNING' })
    expect(assignment.endedAt).toBeUndefined()
    expect(assignment.endReason).toBeUndefined()
    expect(deadline).toBeGreaterThanOrEqual(before + 6 * 60_000)
    expect(deadline).toBeLessThan(Date.now() + 8 * 60_000)
  })

  it('取消 Session 失败不阻塞超时终态', async () => {
    cancelFailure = new Error('cancel unavailable')
    await store.putTicket(ticketOf('SA-CANCEL-FAIL', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-cancel-fail', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-CANCEL-FAIL', 'asg-cancel-fail', 'sa-worker-cancel-fail'),
      deadlineAt: '2026-11-05T00:15:00.000Z',
    })
    await store.putSession(sessionOf('SA-CANCEL-FAIL', 'asg-cancel-fail', 'sa-worker-cancel-fail'))

    await (service as unknown as { expireAssignments(now: Date): Promise<void> })
      .expireAssignments(new Date('2026-11-05T00:16:00.000Z'))

    expect(store.assignment('asg-cancel-fail')).toMatchObject({ status: 'ENDED', endReason: 'TIMEOUT' })
    expect(store.ticket('SA-CANCEL-FAIL')?.status).toBe('BLOCKED')
    expect(cancelled).toContain('sa-worker-cancel-fail')
  })

  it('重复扫描不会重复写超时事件', async () => {
    await store.putTicket(ticketOf('SA-TWICE', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-twice', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-TWICE', 'asg-twice', 'sa-worker-twice'),
      deadlineAt: '2026-11-05T00:15:00.000Z',
    })
    await store.putSession(sessionOf('SA-TWICE', 'asg-twice', 'sa-worker-twice'))
    const expire = (service as unknown as { expireAssignments(now: Date): Promise<void> }).expireAssignments.bind(service)
    const now = new Date('2026-11-05T00:16:00.000Z')

    await expire(now)
    await expire(now)

    expect(store.events('SA-TWICE').filter(item => item.type === 'assignment.timed-out')).toHaveLength(1)
  })
  it('Ticket 超时状态写失败时不派发下一排队任务', async () => {
    await store.putTicket(ticketOf('SA-CLEANUP', {
      status: 'IN_PROGRESS', activeAssignmentId: 'asg-cleanup', attempt: 1,
    }))
    await store.putAssignment({
      ...assignmentOf('SA-CLEANUP', 'asg-cleanup', 'sa-worker-cleanup'),
      startedAt: '2026-11-05T00:00:00.000Z',
      deadlineAt: '2026-11-05T00:15:00.000Z',
    })
    await store.putSession(sessionOf('SA-CLEANUP', 'asg-cleanup', 'sa-worker-cleanup'))
    await store.putTicket(ticketOf('SA-NEXT-FAIL'))
    const queued = await service.startTicket('SA-NEXT-FAIL')
    expect(queued.queuedAt).toBeTruthy()

    const drain = vi.spyOn(service as unknown as { drainWorkerQueue(): Promise<void> }, 'drainWorkerQueue')
    vi.spyOn(store, 'updateTicket').mockRejectedValueOnce(new Error('ticket write failed'))

    await (service as unknown as { expireAssignments(now: Date): Promise<void> })
      .expireAssignments(new Date('2026-11-05T00:16:00.000Z'))

    expect(store.assignment('asg-cleanup')).toMatchObject({ status: 'ENDED', endReason: 'TIMEOUT' })
    expect(store.session('sa-worker-cleanup')).toMatchObject({ status: 'TIMED_OUT' })
    expect(store.events('SA-CLEANUP').some(item => item.type === 'ticket.timeout-cleanup-failed')).toBe(true)
    expect(drain).not.toHaveBeenCalled()
    expect(store.ticket('SA-NEXT-FAIL')?.queuedAt).toBeTruthy()
    expect(store.assignments('SA-NEXT-FAIL')).toHaveLength(0)
  })

  it('重复 requestId 只产生一条 Report；状态失效后拒绝并留事件', async () => {
    await store.putTicket(ticketOf('SA-REP', { status: 'IN_PROGRESS' }))
    await store.putAssignment(assignmentOf('SA-REP', 'asg-rep', 'sa-worker-rep'))
    await store.putSession(sessionOf('SA-REP', 'asg-rep', 'sa-worker-rep'))
    identities.set('sa-worker-rep', {
      sessionId: 'sa-worker-rep',
      ticketId: 'SA-REP',
      assignmentId: 'asg-rep',
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const originalIdentity = policy.identity.bind(policy)
    policy.identity = ((sessionId: string) => identities.get(sessionId) ?? originalIdentity(sessionId)) as never

    await service.report({ ticketId: 'SA-REP', state: 'progress', summary: '第一次', requestId: 'req-1' }, 'sa-worker-rep')
    await service.report({ ticketId: 'SA-REP', state: 'progress', summary: '第一次', requestId: 'req-1' }, 'sa-worker-rep')
    await expect(service.report({ ticketId: 'SA-REP', state: 'progress', summary: '第二次', requestId: 'req-1' }, 'sa-worker-rep')).rejects.toThrow('intent mismatch')
    expect(store.reports('SA-REP')).toHaveLength(1)

    await store.updateTicket('SA-REP', current => ({ ...current, status: 'BLOCKED' }))
    await expect(service.report({ ticketId: 'SA-REP', state: 'progress', summary: '迟到', requestId: 'req-2' }, 'sa-worker-rep'))
      .rejects.toThrow(/汇报被拒绝/)
    expect(store.events('SA-REP').some(item => item.type === 'report.rejected')).toBe(true)
  })

  it('策略变化递增版本并留事件，旧版本授权不再是当前依据', async () => {
    await store.putTicket(ticketOf('SA-POL'))
    const before = policy.policyVersion(store.ticket('SA-POL')!)
    expect(before).toBe(1)

    const after = await policy.bumpPolicy(store.ticket('SA-POL')!, '测试版本变更')
    expect(after).toBe(2)
    expect(policy.policyVersion(store.ticket('SA-POL')!)).toBe(2)
    expect(store.events('SA-POL').some(item => item.type === 'policy.updated')).toBe(true)

    await service.setProjectPolicy('demo', { autoCommit: false })
    expect(policy.policyVersion(store.ticket('SA-POL')!)).toBe(3)
  })
})
