import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SEEDS } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { RunEvidence } from '../../src/superagent/host/eval.ts'
import type { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { AssignmentRecord, PolicyRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'
import type { ReleasesView } from '../../src/shared/api.ts'
import { sourceRevision } from '../../src/shared/source-revision.ts'
import { formalTestingEvaluationForReport } from '../../src/superagent/host/testing-step.ts'

vi.setConfig({ testTimeout: 30_000 })

const NOW = '2026-11-05T00:00:00.000Z'
const SESSION = 'sa-worker-attribution'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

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

/** 一个 Assignment 干完整阶段：计划里三条执行步骤，只有第一条真正派发过。 */
function ticketFor(root: string, plan: TicketRecord['plan']): TicketRecord {
  return {
    ticketId: 'SA-ATTR',
    projectId: 'demo',
    projectRoot: root,
    title: '验收决策不被未派发的步骤挡住',
    goal: '一次汇报覆盖整阶段时，验收决策必须能落地',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'IN_PROGRESS',
    stage: 'testing',
    stages: [
      { name: 'analysis', status: 'PASSED' },
      { name: 'testing', status: 'RUNNING', assignmentId: 'asg-attr' },
      { name: 'delivery', status: 'PENDING' },
    ],
    acceptance: [{ acId: 'AC-1', text: '测试证据可解析', status: 'pending' }],
    plan,
    autonomy: 'confirm',
    priority: 'P2',
    mode: 'async',
    attempt: 1,
    maxAttempts: 3,
    dependsOn: [],
    activeAssignmentId: 'asg-attr',
    activeStepId: 'step-run',
    revision: 1,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
  }
}

const assignmentFor = (ticket: TicketRecord): AssignmentRecord => ({
  assignmentId: 'asg-attr', ticketId: ticket.ticketId, agentId: 'agent-tester', stage: 'testing', stepId: 'step-run',
  role: 'test', instruction: '跑测试', expectedOutput: 'report', status: 'RUNNING',
  sessionIds: [SESSION], currentSessionId: SESSION, attempt: 1, createdAt: NOW,
})

const sessionFor = (ticket: TicketRecord): SessionRecord => ({
  sessionId: SESSION, assignmentId: 'asg-attr', ticketId: ticket.ticketId, agentId: 'agent-tester',
  preset: 'tester', status: 'RUNNING', startedAt: NOW, metrics: { messages: 0, toolCalls: 0 },
})

describe('阶段步骤归集与验收决策（F19）', () => {
  let root = ''
  let store: Store
  let service: SuperagentService
  let formalRun: RunEvidence | undefined
  let registeredSource = ''
  let versionLedger: ReleasesView | undefined
  let onRunRead: (() => Promise<void>) | undefined
  const identities = new Map<string, { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }>()

  const boot = async (plan: TicketRecord['plan']) => {
    store = new Store(memoryDomain() as never)
    identities.clear()
    formalRun = undefined
    registeredSource = root
    versionLedger = undefined
    onRunRead = undefined
    for (const agent of AGENT_SEEDS) await store.putAgent(agent)
    const runtime = {
      attachExisting: async () => ({ ok: true, reason: '' }),
      ensureSession: async (options: { sessionId: string }) => ({ id: options.sessionId }),
      prompt: async () => undefined,
      cancel: async () => undefined,
    } as unknown as Runtime
    const workbench = {
      available: () => true, projects: async () => [], project: async () => ({ id: 'demo', name: 'Demo', projectRoot: root, sourceCheckoutPath: registeredSource }),
      releaseTargetSnapshot: async () => versionLedger ?? ({projectId:'demo',errors:[],releases:[]} as unknown as ReleasesView),
      assets: async () => ({}), run: async () => { await onRunRead?.(); return formalRun },
    } as unknown as WorkbenchPort
    const policy = {
      identity: (sessionId: string) => identities.get(sessionId),
      register: (identity: { sessionId: string; ticketId: string; assignmentId: string; agentId: string; role: 'worker'; preset: string }) => {
        identities.set(identity.sessionId, identity)
      },
      block: async () => undefined,
      policyVersion: () => 1,
      effectiveCeiling: () => 'workspace-write',
      defaultTicketPolicy: (value: TicketRecord): PolicyRecord => ({
        policyId: `policy-${value.ticketId}-1`, ticketId: value.ticketId, projectId: value.projectId,
        permissionCeiling: 'workspace-write', allowedTools: [], deniedTools: [], allowedCommands: [], deniedCommands: [],
        writes: [value.projectRoot], network: false, version: 1, createdAt: NOW,
      }),
    } as unknown as PolicyEngine
    service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' }, runtime, workbench, policy })

    const ticket = ticketFor(root, plan)
    await store.putTicket(ticket)
    await store.putAssignment(assignmentFor(ticket))
    await store.putSession(sessionFor(ticket))
    identities.set(SESSION, { sessionId: SESSION, ticketId: ticket.ticketId, assignmentId: 'asg-attr', agentId: 'agent-tester', role: 'worker', preset: 'tester' })
    return ticket
  }

  /** workspace 内落一份可解析的开发侧证据：junit 摘要 + 带退出码的运行清单。 */
  const seedEvidence = async () => {
    const dir = join(root, 'workspace', 'reports', 'reg')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'pytest-stdout.log'), '163 passed in 9.93s', 'utf8')
    await writeFile(join(dir, 'run-meta.txt'), 'R1|python -m pytest|exit=0|wall_s=12.6', 'utf8')
  }

  const report = (ticketId: string) => service.report({
    ticketId,
    requestId: 'req-1',
    state: 'ready',
    summary: '跑完测试并出报告',
    evidence: [
      { acId: 'AC-1', kind: 'file', locator: 'reports/reg/pytest-stdout.log', note: 'pytest 原始输出' },
      { acId: 'AC-1', kind: 'file', locator: 'reports/reg/run-meta.txt', note: '退出码 0' },
    ],
    deliverables: ['workspace/reports/reg/回归验收报告.md'],
    unresolved: [],
  }, SESSION)

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-attribution-'))
    git(root, ['init', '-b', 'main'])
    git(root, ['config', 'user.name', 'SuperAgent Test'])
    git(root, ['config', 'user.email', 'sa-test@example.com'])
    git(root, ['config', 'commit.gpgsign', 'false'])
    await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'initial'])
    await seedEvidence()
  })
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })

  it('一次汇报通过 Eval 后，同阶段未派发的执行步骤一并记为完成，验收可以落地', async () => {
    await boot([
      { id: 'step-run', title: '跑 pytest', stage: 'testing', agentId: 'agent-tester', instruction: '跑测试', role: 'test', status: 'RUNNING' },
      { id: 'step-report', title: '出验收报告', stage: 'testing', agentId: 'agent-tester', instruction: '写报告', role: 'test' },
      { id: 'step-defects', title: '建缺陷', stage: 'testing', agentId: 'agent-tester', instruction: '建缺陷', role: 'test' },
      { id: 'step-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer', instruction: '审交付', role: 'review' },
    ])

    await report('SA-ATTR')

    const afterReport = store.ticket('SA-ATTR')!
    expect(afterReport.status).toBe('REVIEW')
    const statusOf = (id: string) => afterReport.plan.find(step => step.id === id)?.status ?? 'PENDING'
    expect(statusOf('step-run')).toBe('PASSED')
    expect(statusOf('step-report')).toBe('PASSED')
    expect(statusOf('step-defects')).toBe('PASSED')
    // 交付阶段的审核步骤不在本阶段，也不参与归集
    expect(statusOf('step-review')).toBe('PENDING')
    const attributed = store.events('SA-ATTR').filter(event => event.type === 'ticket.steps-attributed')
    expect(attributed).toHaveLength(1)
    expect(attributed[0].message).toContain('出验收报告')
    expect(attributed[0].message).toContain('建缺陷')

    const decided = await service.decideTicket('SA-ATTR', 'PASS', 'dogfood 演练')
    expect(decided.stage).toBe('delivery')
    const afterDecision = store.ticket('SA-ATTR')!
    expect(afterDecision.stages.find(stage => stage.name === 'testing')?.status).toBe('PASSED')
    const acceptedAt = afterDecision.stages.find(stage => stage.name === 'testing')?.acceptedAt
    expect(acceptedAt).toEqual(expect.any(String))
    expect(afterDecision.stages.find(stage => stage.name === 'delivery')?.enteredAt).toBe(acceptedAt)
    expect(afterDecision.status).toBe('READY')
  })

  it('审核步骤不参与归集：它没跑过时验收仍然被挡住并给出原因', async () => {
    await boot([
      { id: 'step-run', title: '跑 pytest', stage: 'testing', agentId: 'agent-tester', instruction: '跑测试', role: 'test', status: 'RUNNING' },
      { id: 'step-test-review', title: '测试阶段评审', stage: 'testing', agentId: 'agent-code-reviewer', instruction: '看测试结论', role: 'review', status: 'PENDING' },
    ])

    await report('SA-ATTR')

    const afterReport = store.ticket('SA-ATTR')!
    expect(afterReport.plan.find(step => step.id === 'step-test-review')?.status).toBe('PENDING')
    expect(store.events('SA-ATTR').filter(event => event.type === 'ticket.steps-attributed')).toHaveLength(0)
    await expect(service.decideTicket('SA-ATTR', 'PASS', '')).rejects.toThrow('本阶段还有未完成的计划步骤：测试阶段评审')
  })

  it.each(['PENDING', 'SKIPPED'] as const)('测试准备 PASS 不能代替正式归档步骤（%s）', async (status) => {
    await boot([
      { id: 'step-run', title: '准备测试', stage: 'testing', agentId: 'agent-tester', instruction: '准备测试', role: 'test', status: 'RUNNING' },
      { id: 'step-formal', title: '正式运行并归档', stage: 'testing', agentId: 'agent-tester', instruction: '正式运行', role: 'test', dependsOn: ['step-run'], status: 'PENDING' },
    ])
    await report('SA-ATTR')
    expect(store.ticket('SA-ATTR')?.status).toBe('REVIEW')
    await store.updateTicket('SA-ATTR', current => ({ ...current, plan: current.plan.map(step => step.id === 'step-formal' ? { ...step, status } : step) }))
    await expect(service.decideTicket('SA-ATTR', 'PASS', '')).rejects.toThrow(/正式测试/)
    expect(store.ticket('SA-ATTR')?.stage).toBe('testing')
  })

  it('rejects a formal step marked passed without its own evaluation', async () => {
    await boot([
      { id: 'step-run', title: 'prepare', stage: 'testing', agentId: 'agent-tester', instruction: 'prepare', role: 'test', status: 'RUNNING' },
      { id: 'step-formal', title: 'archive', stage: 'testing', agentId: 'agent-tester', instruction: 'formal run', role: 'test', dependsOn: ['step-run'], status: 'PENDING' },
    ])
    await report('SA-ATTR')
    await store.updateTicket('SA-ATTR', current => ({ ...current, plan: current.plan.map(step => step.id === 'step-formal' ? { ...step, status: 'PASSED' } : step) }))
    await expect(service.decideTicket('SA-ATTR', 'PASS', '')).rejects.toThrow(/正式测试/)
  })

  it.each(['valid', 'dirty', 'failed', 'raced'] as const)('formal archive must still match the current source and run (%s)', async (state) => {
    const ticket = await boot([
      { id: 'step-run', title: 'prepare', stage: 'testing', agentId: 'agent-tester', instruction: 'prepare', role: 'test', status: 'RUNNING' },
      { id: 'step-formal', title: 'archive', stage: 'testing', agentId: 'agent-tester', instruction: 'formal run', role: 'test', dependsOn: ['step-run'], status: 'PENDING' },
    ])
    await report('SA-ATTR')
    git(root, ['add', '-A']); git(root, ['commit', '-m', 'fixture evidence'])
    const commit = git(root, ['rev-parse', 'HEAD'])
    formalRun = { taskId: 'formal-1', projectId: ticket.projectId, status: 'passed', archiveComplete: true, effectivePass: true, sourceRevision: { root, commit }, passedCases: [{ caseId: 'formal-case', acceptanceCriteria: ticket.acceptance.map(item => item.acId), requirementIds: ['REQ'] }] }
    await store.putAssignment({ ...assignmentFor(ticket), assignmentId: 'asg-formal', stepId: 'step-formal', status: 'ENDED', endReason: 'COMPLETED', createdAt: '2026-12-23T00:00:00Z' })
    await store.putEval({ evalId: 'eval-formal', ticketId: ticket.ticketId, assignmentId: 'asg-formal', stage: 'testing', gate: 'PASS', checks: [], summary: 'formal run', createdAt: '2026-12-23T19:00:00Z', formalQuality: { status: 'passed', source: 'workbench-run', sourceCommit: commit, records: [{ locator: 'run:formal-1', status: 'passed', acIds: ticket.acceptance.map(item => item.acId) }] } })
    await store.updateTicket(ticket.ticketId, current => ({ ...current, latestEvalId: 'eval-formal', links: [{ kind: 'run', id: 'formal-1', title: 'formal run' }], plan: current.plan.map(step => step.id === 'step-formal' ? { ...step, status: 'PASSED' } : step) }))
    if (state === 'dirty') await writeFile(join(root, 'README.md'), 'changed after evaluation', 'utf8')
    if (state === 'failed') formalRun = { ...formalRun, status: 'failed', effectivePass: false }
    if (state === 'raced') onRunRead = async () => { await store.updateTicket(ticket.ticketId, current => ({ ...current, revision: current.revision + 1 })) }
    if (state === 'valid') {
      await expect(service.decideTicket(ticket.ticketId, 'PASS', '')).resolves.toMatchObject({ stage: 'delivery' })
    } else {
      await expect(service.decideTicket(ticket.ticketId, 'PASS', '')).rejects.toThrow(state === 'raced' ? /状态已变化/ : /正式测试/)
      expect(store.ticket(ticket.ticketId)?.stage).toBe('testing')
    }
  })

  it.each(['asset-only','lease-owned'] as const)('version development-side evidence is read only from the assigned source lease (%s)',async state=>{
    const ticket=await boot([{id:'step-run',title:'selftest',stage:'testing',agentId:'agent-tester',instruction:'test',role:'test',status:'RUNNING'}])
    const source=join(root,'code'),checkout=join(root,'execution')
    await mkdir(source);git(source,['init','-b','main']);git(source,['config','user.name','Fixture']);git(source,['config','user.email','fixture@example.test']);git(source,['config','commit.gpgsign','false']);await writeFile(join(source,'README.md'),'fixture');git(source,['add','.']);git(source,['commit','-m','seed'])
    const commit=git(source,['rev-parse','HEAD']);git(source,['branch','release/example']);git(source,['remote','add','origin','https://github.com/fixture/source.git']);git(source,['update-ref','refs/remotes/origin/release/example',commit]);git(source,['worktree','add','--detach',checkout,commit])
    registeredSource=source;versionLedger={projectId:'demo',revision:1,errors:[],git:{available:true,repos:[{kind:['code'],root:source}]},releases:[{releaseId:'V1',status:'active',repository:'fixture/source',repositoryStatus:'confirmed',owner:'owner',targetBranch:'release/example',baselineBranch:'main',requirements:[{requirementId:'REQ',targetBranch:'release/example'}]}]} as unknown as ReleasesView
    const versionTarget={releaseId:'V1',ledgerRevision:1,repository:'fixture/source',owner:'owner',integrationBranch:'release/example',finalTarget:'main',initialBaseCommit:commit,requirementIds:['REQ']}
    await store.updateTicket(ticket.ticketId,current=>({...current,versionTarget,links:[{kind:'requirement',id:'REQ',title:'req'}]}))
    await store.updateAssignment('asg-attr',row=>({...row,isolationId:'iso-test'}));await store.updateSession(SESSION,row=>({...row,isolationId:'iso-test',executionRoot:checkout}))
    await store.putIsolation({isolationId:'iso-test',ticketId:ticket.ticketId,assignmentId:'asg-attr',sessionId:SESSION,projectRoot:root,repoRoot:source,executionRoot:checkout,worktreePath:checkout,seedCommit:commit,gitRepository:'fixture/source',dataRoot:join(root,'data'),reportRoot:join(root,'reports'),env:{},intent:'test',mode:'worktree',status:'leased',cleanup:'on-complete',createdAt:NOW})
    if(state==='lease-owned'){const dir=join(checkout,'workspace','reports','reg');await mkdir(dir,{recursive:true});await writeFile(join(dir,'pytest-stdout.log'),'163 passed in 9.93s');await writeFile(join(dir,'run-meta.txt'),'R1|python -m pytest|exit=0|wall_s=12.6')}
    await report(ticket.ticketId)
    const evaluation=store.eval(store.ticket(ticket.ticketId)!.latestEvalId!)!
    expect(evaluation.checks.find(row=>row.name==='formal-test')?.ok).toBe(state==='lease-owned')
    expect(evaluation.formalQuality?.source).toBe(state==='lease-owned'?'development-side':'none')
    expect(evaluation.formalQuality?.status).not.toBe('passed')
  })

  it.each(['valid','changed','original','unconfirmed'] as const)('rechecks retired version worktree proof against the current registered task ref (%s)',async state=>{
    const ticket=await boot([
      {id:'step-run',title:'prepare',stage:'testing',agentId:'agent-tester',instruction:'prepare',role:'test',status:'RUNNING'},
      {id:'step-formal',title:'archive',stage:'testing',agentId:'agent-tester',instruction:'run',role:'test',dependsOn:['step-run'],status:'PENDING'},
    ])
    await report(ticket.ticketId)
    const source=join(root,'code'),checkout=join(root,'retired-lease')
    await mkdir(source);git(source,['init','-b','main']);git(source,['config','user.name','Fixture']);git(source,['config','user.email','fixture@example.test']);git(source,['config','commit.gpgsign','false'])
    await writeFile(join(source,'README.md'),'original');git(source,['add','.']);git(source,['commit','-m','main']);const original=git(source,['rev-parse','HEAD'])
    git(source,['switch','-c','release/example']);await writeFile(join(source,'README.md'),'version');git(source,['commit','-am','version']);const commit=git(source,['rev-parse','HEAD'])
    git(source,['switch','main']);git(source,['remote','add','origin','https://github.com/fixture/source.git']);git(source,['update-ref','refs/remotes/origin/release/example',commit]);git(source,['branch','sa/sa-attr',commit])
    git(source,['worktree','add','--detach',checkout,commit]);const actual=(await sourceRevision({checkoutPath:checkout,projectRoot:root}))!
    expect(actual).toMatchObject({commit});expect(commit).not.toBe(original);git(source,['worktree','remove',checkout])
    registeredSource=source
    versionLedger={projectId:'demo',revision:1,errors:[],git:{available:true,repos:[{kind:['code'],root:source}]},releases:[{releaseId:'V1',status:'active',repository:'fixture/source',repositoryStatus:'confirmed',owner:'owner',targetBranch:'release/example',baselineBranch:'main',requirements:[{requirementId:'REQ',targetBranch:'release/example'}]}]} as unknown as ReleasesView
    const versionTarget={releaseId:'V1',ledgerRevision:1,repository:'fixture/source',owner:'owner',integrationBranch:'release/example',finalTarget:'main',initialBaseCommit:commit,requirementIds:['REQ']}
    const sourceProof=state==='original'?{root:source,commit}:actual
    formalRun={taskId:'formal-version',projectId:'demo',status:'passed',archiveComplete:true,effectivePass:true,sourceRevision:sourceProof,passedCases:[{caseId:'formal-case',acceptanceCriteria:['AC-1'],requirementIds:['REQ']}]}
    await store.putAssignment({...assignmentFor(ticket),assignmentId:'asg-formal',stepId:'step-formal',status:'ENDED',endReason:'COMPLETED',currentSessionId:'formal-session',sessionIds:['formal-session'],isolationId:'iso-formal',createdAt:'2026-12-23T00:00:00Z'})
    await store.putSession({...sessionFor(ticket),sessionId:'formal-session',assignmentId:'asg-formal',status:'SUCCEEDED',isolationId:'iso-formal',executionRoot:checkout})
    await store.putIsolation({isolationId:'iso-formal',ticketId:ticket.ticketId,assignmentId:'asg-formal',sessionId:'formal-session',projectRoot:root,repoRoot:source,executionRoot:checkout,worktreePath:checkout,seedCommit:commit,gitRepository:'fixture/source',dataRoot:join(root,'data'),reportRoot:join(root,'reports'),env:{},intent:'test',mode:'worktree',status:state==='unconfirmed'?'leased':'released',cleanup:'on-complete',createdAt:NOW,releasedAt:state==='unconfirmed'?undefined:NOW,stop:state==='unconfirmed'?undefined:{state:'stop-confirmed',requestedAt:NOW,confirmedAt:NOW,requestedBy:'recovery',reason:'fixture'}})
    await store.putEval({evalId:'eval-formal-version',ticketId:ticket.ticketId,assignmentId:'asg-formal',stage:'testing',gate:'PASS',checks:[],summary:'formal version run',createdAt:NOW,formalQuality:{status:'passed',source:'workbench-run',sourceCommit:commit,sourceRevision:sourceProof,records:[{locator:'run:formal-version',status:'passed',acIds:['AC-1']}]}})
    await store.updateTicket(ticket.ticketId,current=>({...current,versionTarget,latestEvalId:'eval-formal-version',links:[{kind:'requirement',id:'REQ',title:'req'},{kind:'run',id:'formal-version',title:'formal'}],plan:current.plan.map(step=>step.id==='step-formal'?{...step,status:'PASSED'}:step)}))
    if(state==='changed'){git(source,['switch','sa/sa-attr']);await writeFile(join(source,'README.md'),'advanced');git(source,['commit','-am','changed']);git(source,['switch','main'])}
    if(state==='valid'){
      await expect(service.decideTicket(ticket.ticketId,'PASS','')).resolves.toMatchObject({stage:'delivery'})
      const delivered=store.ticket(ticket.ticketId)!
      expect(formalTestingEvaluationForReport(delivered,store.assignments(ticket.ticketId),store.evals(ticket.ticketId),['run:formal-version'])?.evalId).toBe('eval-formal-version')
      expect(formalTestingEvaluationForReport(delivered,store.assignments(ticket.ticketId),store.evals(ticket.ticketId),['run:formal-version','run:other'])).toBeUndefined()
      expect(formalTestingEvaluationForReport(delivered,store.assignments(ticket.ticketId),store.evals(ticket.ticketId),[])).toBeUndefined()
    }
    else{await expect(service.decideTicket(ticket.ticketId,'PASS','')).rejects.toThrow(/正式测试/);expect(store.ticket(ticket.ticketId)?.stage).toBe('testing')}
  })

  it('rejects a passing evaluation from a prior stage', async () => {
    await boot([{ id: 'step-run', title: 'test', stage: 'testing', agentId: 'agent-tester', instruction: 'test', role: 'test' }])
    await report('SA-ATTR')
    const evaluation = store.eval(store.ticket('SA-ATTR')!.latestEvalId!)!
    await store.putEval({ ...evaluation, stage: 'development' })
    await expect(service.decideTicket('SA-ATTR', 'PASS', '')).rejects.toThrow(/当前任务阶段/)
  })

  it('历史记录里遗留的未派发执行步骤不再挡住验收（F19 里 SA-002 的实际形态）', async () => {
    await boot([
      { id: 'step-run', title: '跑 pytest', stage: 'testing', agentId: 'agent-tester', instruction: '跑测试', role: 'test', status: 'PASSED' },
      { id: 'step-report', title: '出验收报告', stage: 'testing', agentId: 'agent-tester', instruction: '写报告', role: 'test', status: 'PENDING' },
      { id: 'step-defects', title: '建缺陷', stage: 'testing', agentId: 'agent-tester', instruction: '建缺陷', role: 'test', status: 'PENDING' },
    ])

    await report('SA-ATTR')
    // 汇报归集会补齐；这里把它改回旧记录的样子，验证门禁本身也不再被它们挡住
    await store.updateTicket('SA-ATTR', current => ({
      ...current,
      plan: current.plan.map(step => ['step-report', 'step-defects'].includes(step.id) ? { ...step, status: 'PENDING' as const } : step),
    }))

    const decided = await service.decideTicket('SA-ATTR', 'PASS', 'dogfood 演练')
    expect(decided.stage).toBe('delivery')
  })
})