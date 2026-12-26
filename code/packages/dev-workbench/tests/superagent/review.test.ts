import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decideNext, findingsFingerprint, type DecideInput } from '../../src/superagent/host/autonomy.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { evaluate } from '../../src/superagent/host/eval.ts'
import type { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { DeliverableRecord, IsolationRecord, ReviewRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'
import type { ReleasesView } from '../../src/shared/api.ts'

vi.setConfig({ testTimeout: 30_000 })

const SESSION = 'sa-worker-review-test'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeTicket(over: Partial<TicketRecord> = {}): TicketRecord {
  return {
    ticketId: 'SA-REV', projectId: 'demo', projectRoot: '/tmp/none', title: 'review', goal: 'ship it',
    kind: 'requirement', sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'development',
    stages: [{ name: 'development', status: 'RUNNING' }],
    acceptance: [{ acId: 'AC-1', text: 'done', status: 'pending' }],
    plan: [
      { id: 'step-exec', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: '写代码', role: 'execute', status: 'PASSED' },
      { id: 'step-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审代码', role: 'review', status: 'RUNNING', dependsOn: ['step-exec'] },
    ],
    activeAssignmentId: 'asg-1', activeStepId: 'step-review',
    autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3,
    dependsOn: [], revision: 1, createdBy: 'tester', createdAt: 'x', updatedAt: 'x', links: [],
    ...over,
  }
}

const decide = (over: Partial<DecideInput> = {}): ReturnType<typeof decideNext> => decideNext({
  autonomy: 'auto', status: 'BLOCKED', pendingApprovals: 0, attempt: 1, maxAttempts: 3, ...over,
})

describe('autonomy decisions', () => {
  it('dispatches the next review step after a passing execute step', () => {
    expect(decide({ status: 'REVIEW', gate: 'PASS', nextStep: { id: 'step-review', role: 'review' } }).kind).toBe('DISPATCH')
  })

  it('continues to the next stage when no step is pending', () => {
    expect(decide({ status: 'REVIEW', gate: 'PASS' }).kind).toBe('CONTINUE')
  })

  it('repairs after a NEEDS_FIX review and blocks when retries run out', () => {
    expect(decide({ reviewOutcome: 'NEEDS_FIX', reviewRetries: 0, maxReviewRetries: 2 }).kind).toBe('REPAIR')
    expect(decide({ reviewOutcome: 'NEEDS_FIX', reviewRetries: 2, maxReviewRetries: 2 }).kind).toBe('BLOCK')
  })

  it('re-reviews when the review is missing or stale, and blocks at the attempt cap', () => {
    expect(decide({ lastRole: 'review', reviewOutcome: 'MISSING' }).kind).toBe('RE_REVIEW')
    expect(decide({ lastRole: 'review', reviewOutcome: 'STALE' }).kind).toBe('RE_REVIEW')
    expect(decide({ lastRole: 'review', reviewOutcome: 'MISSING', attempt: 3, maxAttempts: 3 }).kind).toBe('BLOCK')
  })

  it('never decides for manual mode or pending approvals', () => {
    expect(decide({ autonomy: 'manual' }).kind).toBe('NONE')
    expect(decide({ pendingApprovals: 1 }).kind).toBe('WAIT_APPROVAL')
  })

  it('stops auto-repair when the same blocking findings come back twice', () => {
    const finding = { severity: 'MAJOR', category: 'FUNCTIONAL', file: 'docs/a.md', line: 12, problem: '验收标准互相矛盾' }
    const same = { ...finding, problem: '  验收标准互相矛盾  ' }
    expect(findingsFingerprint([finding])).toBe(findingsFingerprint([same]))
    expect(findingsFingerprint([finding])).not.toBe(findingsFingerprint([{ ...finding, problem: '另一处问题' }]))
    expect(findingsFingerprint([{ ...finding, severity: 'MINOR' }])).toBe('')
    expect(decide({ reviewOutcome: 'NEEDS_FIX', reviewRetries: 1, maxReviewRetries: 2, repeatFindings: true }).kind).toBe('BLOCK')
    expect(decide({ reviewOutcome: 'NEEDS_FIX', reviewRetries: 1, maxReviewRetries: 2, repeatFindings: false }).kind).toBe('REPAIR')
  })
})

describe('eval review gates', () => {
  const assignment = {
    assignmentId: 'asg-1', ticketId: 'SA-REV', agentId: 'agent-code-reviewer', stage: 'development' as const,
    instruction: '审代码', expectedOutput: 'review', status: 'ENDED' as const, sessionIds: [SESSION],
    currentSessionId: SESSION, attempt: 1, createdAt: 'x', role: 'review' as const, stepId: 'step-review',
  }
  const session = {
    sessionId: SESSION, assignmentId: 'asg-1', ticketId: 'SA-REV', agentId: 'agent-code-reviewer',
    preset: 'code-reviewer', status: 'SUCCEEDED' as const, startedAt: 'x', metrics: { messages: 1, toolCalls: 1 },
  }
  const report = {
    reportId: 'r1', ticketId: 'SA-REV', assignmentId: 'asg-1', sessionId: SESSION, state: 'ready' as const,
    summary: '审核通过', evidence: [], deliverables: [], unresolved: [], createdAt: 'x',
  }
  const review = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
    reviewId: 'rv1', ticketId: 'SA-REV', assignmentId: 'asg-1', sessionId: SESSION, stage: 'development',
    reviewerAgentId: 'agent-code-reviewer', targetKind: 'code', result: 'PASS', summary: '通过',
    findings: [], round: 1, commit: 'abc123', createdAt: '2026-11-04T00:00:00.000Z', ...over,
  })
  const base = {
    ticket: makeTicket(), assignment, report, session, pendingApproval: false,
    policyVersion: 1, expectedPolicyVersion: 1, runs: [], requiredReviews: ['code' as const], headCommit: 'abc123',
  }

  it('passes only when the code review is PASS and bound to the current HEAD', () => {
    const result = evaluate({ ...base, reviews: [review()] })
    expect(result.gate).toBe('PASS')
  })

  it('is INCOMPLETE when the review is bound to an older commit', () => {
    const result = evaluate({ ...base, headCommit: 'def456', reviews: [review()] })
    expect(result.gate).toBe('INCOMPLETE')
    expect(result.checks.find(item => item.name === 'code-review-commit')?.ok).toBe(false)
  })

  it('rejects a PASS review that still carries blocking findings', () => {
    const result = evaluate({
      ...base,
      reviews: [review({ findings: [{ id: 'F1', severity: 'MAJOR', category: 'QUALITY', problem: '缺少错误处理' }] })],
    })
    expect(result.checks.find(item => item.name === 'code-review')?.ok).toBe(false)
    expect(result.gate).toBe('INCOMPLETE')
  })

  it('is INCOMPLETE when the review is missing, and keeps legacy tickets unaffected', () => {
    expect(evaluate({ ...base, reviews: [] }).gate).toBe('INCOMPLETE')
    expect(evaluate({ ...base, reviews: [], requiredReviews: [] }).gate).toBe('PASS')
  })
})

describe('submitReview', () => {
  let root = ''
  let ticket: TicketRecord
  let reviews: ReviewRecord[]
  let events: { type: string; message: string }[]
  let assignmentRole: 'execute' | 'review'
  let assignmentStatus: 'RUNNING' | 'ENDED'
  let assignmentAgentId: string
  let assignmentStage: TicketRecord['stage']
  let sessionStatus: 'RUNNING' | 'ENDED'
  let sessionAssignmentId: string
  let reviewerPreset: string
  let deliverables: DeliverableRecord[]
  let currentRequirementVersion: string | undefined
  let reviewLease:IsolationRecord|undefined,registeredSource:string|undefined,versionLedger:ReleasesView|undefined
  let integrationDirectory: import('../../src/shared/source-revision.ts').SourceRevision | undefined
  let requirementEval: import('../../src/superagent/host/schema.ts').EvalRecord | undefined

  function makeStore(): Store {
    return {
      ticket: () => ticket,
      updateTicket: async (_id: string, fn: (value: TicketRecord) => TicketRecord) => {
        ticket = fn(ticket)
        return ticket
      },
      assignment: () => ({
        assignmentId: 'asg-1', ticketId: ticket.ticketId, agentId: assignmentAgentId, stage: assignmentStage,
        instruction: '审代码', expectedOutput: 'review', status: assignmentStatus, sessionIds: [SESSION],
        currentSessionId: SESSION, attempt: 1, createdAt: 'x', role: assignmentRole,
        stepId: assignmentRole === 'review' ? 'step-review' : 'step-exec',
        requirementScope: requirementEval?.requirementScope, isolationId:reviewLease?.isolationId,
      }),
      session: () => ({
        sessionId: SESSION, assignmentId: sessionAssignmentId, ticketId: ticket.ticketId, integrationDirectory,
        agentId: assignmentAgentId, preset: reviewerPreset, status: sessionStatus, isolationId:reviewLease?.isolationId, executionRoot:reviewLease?.executionRoot,
      }),
      isolation:()=>reviewLease,
      putReview: async (value: ReviewRecord) => { reviews.push(value) },
      reviews: () => [...reviews],
      eval: () => requirementEval,
      evals: () => requirementEval ? [requirementEval] : [],
      approvals: () => [],
      config: () => undefined,
      settledReports: () => [],
      pendingReports: () => [],
      reports: () => [],
      deliverables: () => [...deliverables],
      appendEvent: async (_ticketId: string, type: string, message: string) => { events.push({ type, message }) },
    } as unknown as Store
  }

  function makeService(): SuperagentService {
    return new SuperagentService({
      store: makeStore(),
      config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
      runtime: {} as Runtime,
      workbench: { available:()=>true, releaseTargetSnapshot:async()=>versionLedger??({projectId:ticket.projectId,errors:[],releases:[]} as unknown as ReleasesView), registeredRequirement: async () => currentRequirementVersion, project:async()=>({id:ticket.projectId,projectRoot:ticket.projectRoot,name:'fixture',sourceCheckoutPath:registeredSource}),activeRequirementBinding:async (_projectId:string,requirementId:string)=>currentRequirementVersion?{requirementId,versionId:currentRequirementVersion,contentHash:'a'.repeat(64),acIds:['AC-1']}:undefined } as WorkbenchPort,
      policy: {
        identity: (sessionId: string) => sessionId === SESSION
          ? { sessionId, ticketId: ticket.ticketId, assignmentId: 'asg-1', agentId: assignmentAgentId, role: 'worker', preset: reviewerPreset }
          : undefined,
      } as unknown as PolicyEngine,
    })
  }

  const input = (over: Record<string, unknown> = {}) => ({
    ticketId: 'SA-REV', targetKind: 'code' as const, result: 'PASS' as const, summary: '通过',
    commit: git(root, ['rev-parse', 'HEAD']), findings: [], ...over,
  })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sa-review-'))
    git(root, ['init', '-b', 'main'])
    git(root, ['config', 'user.name', 'SuperAgent Test'])
    git(root, ['config', 'user.email', 'sa-test@example.com'])
    git(root, ['config', 'commit.gpgsign', 'false'])
    await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'initial'])
    ticket = makeTicket({ projectRoot: root })
    reviews = []
    events = []
    deliverables = []
    currentRequirementVersion = undefined
    integrationDirectory = undefined
    requirementEval = undefined
    reviewLease=undefined;registeredSource=undefined;versionLedger=undefined
    assignmentRole = 'review'
    assignmentStatus = 'RUNNING'
    assignmentAgentId = 'agent-code-reviewer'
    assignmentStage = 'development'
    sessionStatus = 'RUNNING'
    sessionAssignmentId = 'asg-1'
    reviewerPreset = 'code-reviewer'
  })

  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('reviews the exact clean version worktree, never original or dirty source',async()=>{
    const source=join(root,'code'),checkout=join(root,'review-lease');await mkdir(source)
    git(source,['init','-b','main']);git(source,['config','user.name','Fixture']);git(source,['config','user.email','fixture@example.test']);git(source,['config','commit.gpgsign','false'])
    await writeFile(join(source,'README.md'),'original');git(source,['add','.']);git(source,['commit','-m','original']);const original=git(source,['rev-parse','HEAD'])
    git(source,['switch','-c','release/example']);await writeFile(join(source,'README.md'),'version');git(source,['commit','-am','version']);const commit=git(source,['rev-parse','HEAD']);git(source,['switch','main'])
    git(source,['remote','add','origin','https://github.com/fixture/review.git']);git(source,['update-ref','refs/remotes/origin/release/example',commit]);git(source,['branch','sa/sa-rev',commit]);git(source,['worktree','add','--detach',checkout,commit])
    registeredSource=source
    versionLedger={projectId:'demo',revision:1,errors:[],git:{available:true,repos:[{kind:['code'],root:source}]},releases:[{releaseId:'V1',status:'active',repository:'fixture/review',repositoryStatus:'confirmed',owner:'owner',targetBranch:'release/example',baselineBranch:'main',requirements:[{requirementId:'REQ',targetBranch:'release/example'}]}]} as unknown as ReleasesView
    ticket={...ticket,links:[{kind:'requirement',id:'REQ',title:'req'}],versionTarget:{releaseId:'V1',ledgerRevision:1,repository:'fixture/review',owner:'owner',integrationBranch:'release/example',finalTarget:'main',initialBaseCommit:commit,requirementIds:['REQ']}}
    reviewLease={isolationId:'iso-review',ticketId:ticket.ticketId,assignmentId:'asg-1',sessionId:SESSION,projectRoot:root,repoRoot:source,executionRoot:checkout,worktreePath:checkout,seedCommit:commit,gitRepository:'fixture/review',dataRoot:join(root,'data'),reportRoot:join(root,'reports'),env:{},intent:'read',mode:'worktree',status:'leased',cleanup:'on-complete',createdAt:'x'}
    await expect(makeService().submitReview(input({commit:original}) as never,SESSION)).rejects.toThrow(/HEAD|Commit/)
    await writeFile(join(checkout,'README.md'),'dirty review copy')
    await expect(makeService().submitReview(input({commit}) as never,SESSION)).rejects.toThrow(/Commit/)
    expect(reviews).toHaveLength(0)
    git(checkout,['restore','README.md'])
    await expect(makeService().submitReview(input({commit}) as never,SESSION)).resolves.toMatchObject({result:'PASS',commit})
    expect(git(source,['rev-parse','HEAD'])).toBe(original)
  })

  it('binds a passing code review to the current commit', async () => {
    const view = await makeService().submitReview(input() as never, SESSION)
    expect(view.result).toBe('PASS')
    expect(view.round).toBe(1)
    expect(view.commit).toBe(git(root, ['rev-parse', 'HEAD']))
    expect(events.some(item => item.type === 'review.recorded')).toBe(true)
  })

  it('rejects a stale commit and a PASS with blocking findings', async () => {
    await expect(makeService().submitReview(input({ commit: 'deadbeef' }) as never, SESSION))
      .rejects.toThrow(/不是当前 HEAD/)
    await expect(makeService().submitReview(input({
      findings: [{ severity: 'BLOCKER', category: 'SECURITY', problem: '命令注入' }],
    }) as never, SESSION)).rejects.toThrow(/不能给出 PASS/)
  })

  it('rejects reviews from an execute assignment', async () => {
    assignmentRole = 'execute'
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/不是审核步骤/)
  })

  it('rejects a session that did not use the fixed requirement or code reviewer agent', async () => {
    assignmentAgentId = 'agent-developer'
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/错误的 Reviewer Agent/)
  })

  it('rejects a reviewer session with the wrong preset', async () => {
    reviewerPreset = 'development-engineer'
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/错误的审核 Preset/)
  })

  it('rejects a session that is no longer running', async () => {
    sessionStatus = 'ENDED'
    // 实时授权门先于审核专属校验生效，拒绝理由收敛到统一措辞。
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/已结束（ENDED），拒绝执行/)
  })

  it('rejects a session that belongs to another assignment', async () => {
    sessionAssignmentId = 'asg-other'
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/审核 Session 已过期或不是当前活动会话/)
  })

  it('rejects a review assignment that is no longer current', async () => {
    ticket = { ...ticket, activeAssignmentId: 'asg-newer' }
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/分派已被替换/)
  })

  it('rejects a review step that is no longer current', async () => {
    ticket = { ...ticket, activeStepId: 'step-newer' }
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/不是当前活动步骤/)
  })

  it('rejects a review whose assignment, step and ticket stages disagree', async () => {
    assignmentStage = 'analysis'
    await expect(makeService().submitReview(input() as never, SESSION))
      .rejects.toThrow(/阶段不一致/)
  })

  it('rejects a requirement review whose artifact was not delivered by this ticket', async () => {
    ticket = makeTicket({
      projectRoot: root,
      stage: 'requirements',
      stages: [{ name: 'requirements', status: 'RUNNING' }],
      plan: [
        { id: 'step-req', title: '写需求', stage: 'requirements', agentId: 'agent-requirement-engineer', instruction: '写需求', role: 'execute', status: 'PASSED' },
        { id: 'step-review', title: '需求审核', stage: 'requirements', agentId: 'agent-requirement-reviewer', instruction: '审需求', role: 'review', status: 'RUNNING' },
      ],
    })
    assignmentStage = 'requirements'
    assignmentAgentId = 'agent-requirement-reviewer'
    reviewerPreset = 'requirement-reviewer'
    const foreign = input({ targetKind: 'requirement', artifactKind: 'requirement', artifactId: 'DEV_WORKBENCH-FAKE-999' })
    await expect(makeService().submitReview(foreign as never, SESSION))
      .rejects.toThrow(/不是本任务单交付的资产/)

    deliverables = [{
      deliverableId: 'del-1', ticketId: 'SA-REV', assignmentId: 'asg-1', name: '需求正文', kind: 'requirement',
      version: 1, createdAt: 'x', assetKind: 'requirement', assetId: 'DEV_WORKBENCH-REQ-900',
    }]
    const own = input({ targetKind: 'requirement', artifactKind: 'requirement', artifactId: 'DEV_WORKBENCH-REQ-900' })
    const view = await makeService().submitReview(own as never, SESSION)
    expect(view.artifactId).toBe('DEV_WORKBENCH-REQ-900')
    expect(view.targetKind).toBe('requirement')
    // A newly version-bound draft cannot be reviewed against an older snapshot.
    deliverables[0].assetVersionId = 'rv-current'
    await expect(makeService().submitReview({ ...own, artifactRevision: 'rv-old' } as never, SESSION))
      .rejects.toThrow(/需求版本/)
    currentRequirementVersion = 'rv-current'
    const exact = await makeService().submitReview({ ...own, artifactRevision: 'rv-current' } as never, SESSION)
    expect(exact.artifactRevision).toBe('rv-current')
    currentRequirementVersion = 'rv-new'
    await expect(makeService().submitReview({ ...own, artifactRevision: 'rv-current' } as never, SESSION))
      .rejects.toThrow(/需求版本已变更/)
  })

  it('does not advance a verified requirement stage after its canonical version changes', async () => {
    ticket = makeTicket({
      projectRoot: root, stage: 'requirements', status: 'REVIEW', latestEvalId: 'eval-approval',
      stages: [{ name: 'requirements', status: 'REVIEW' }],
      plan: [],
    })
    requirementEval = {
      evalId: 'eval-approval', ticketId: ticket.ticketId, assignmentId: 'asg-1', stage: 'requirements',
      gate: 'PASS', checks: [], summary: 'ok', createdAt: '2026-12-11T00:00:00Z',
      verifiedRequirements: [{ requirementId: 'LOGIN-REQ-001', versionId: 'rv-reviewed' }],
    }
    currentRequirementVersion = 'rv-new'
    const service = makeService() as unknown as {
      advanceTicket(id: string, actor: 'human'): Promise<unknown>
    }
    Object.assign(service, { view: () => ({ status: ticket.status }) })
    const proof = requirementEval.verifiedRequirements
    requirementEval = { ...requirementEval, verifiedRequirements: undefined }
    await expect(service.advanceTicket(ticket.ticketId, 'human')).rejects.toThrow(/需求入库/)
    expect(ticket.status).toBe('REVIEW')
    requirementEval = { ...requirementEval, verifiedRequirements: proof }
    await expect(service.advanceTicket(ticket.ticketId, 'human')).rejects.toThrow(/需求版本已变更/)
    expect(ticket.status).toBe('REVIEW')
    currentRequirementVersion = 'rv-reviewed'
    await expect(service.advanceTicket(ticket.ticketId, 'human')).resolves.toMatchObject({ status: 'COMPLETED' })
  })


  it('issues an exact formal run scope only to the current Worker and rejects stale or foreign project binding',async()=>{
    ticket=makeTicket({projectRoot:root,stage:'testing',status:'IN_PROGRESS',links:[{kind:'requirement',id:'LOGIN-REQ-001',title:'fixture'}]})
    assignmentStage='testing';assignmentRole='execute';currentRequirementVersion='rv-current'
    const scope={bindings:[{requirementId:'LOGIN-REQ-001',versionId:'rv-current',contentHash:'a'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]}
    requirementEval={evalId:'scope-fixture',ticketId:ticket.ticketId,assignmentId:'asg-1',stage:'testing',gate:'PASS',checks:[],summary:'fixture',createdAt:'x',requirementScope:scope}
    const service=makeService()
    expect(await service.formalRunRequirementScope(SESSION,ticket.projectId,root)).toEqual({ticketId:ticket.ticketId,assignmentId:'asg-1',scope,verified:false})
    expect(await service.formalRunRequirementScope('foreign-session',ticket.projectId,root)).toBeUndefined()
    await expect(service.formalRunRequirementScope(SESSION,'foreign-project',root)).rejects.toThrow(/范围不一致/)
    currentRequirementVersion='rv-changed';await expect(service.formalRunRequirementScope(SESSION,ticket.projectId,root)).rejects.toThrow(/版本已变化/)
  })

  it('keeps a prior passed execution historical when the active requirement changes before human advancement',async()=>{
    ticket=makeTicket({projectRoot:root,stage:'development',status:'REVIEW',latestEvalId:'eval-approval',stages:[{name:'development',status:'REVIEW'}],plan:[],links:[{kind:'requirement',id:'LOGIN-REQ-001',title:'fixture'}]})
    requirementEval={evalId:'eval-approval',ticketId:ticket.ticketId,assignmentId:'asg-1',stage:'development',gate:'PASS',checks:[],summary:'ok',createdAt:'2026-12-11T00:00:00Z',requirementScope:{bindings:[{requirementId:'LOGIN-REQ-001',versionId:'rv-reviewed',contentHash:'a'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]},requirementScopeStatus:'current'}
    currentRequirementVersion='rv-new'
    const service=makeService() as unknown as {advanceTicket(id:string,actor:'human'):Promise<unknown>}
    await expect(service.advanceTicket(ticket.ticketId,'human')).rejects.toThrow(/需求生效版本已变化/)
    expect(ticket.status).toBe('REVIEW');expect(requirementEval.gate).toBe('PASS');expect(requirementEval.requirementScope?.bindings[0].versionId).toBe('rv-reviewed')
  })

  it('pins the real no-Git directory at dispatch and rejects drift in either copy', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'sa-directory-'))
    try {
      registeredSource = join(projectRoot, 'code')
      const copy = join(projectRoot, 'isolated')
      for (const dir of [registeredSource, join(copy, 'code')]) {
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'app.ts'), 'original')
      }
      assignmentStage = 'delivery'
      ticket = makeTicket({ projectRoot, stage: 'delivery', stages: [{ name: 'delivery', status: 'RUNNING' }],
        acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }],
        plan: [{ id: 'step-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer',
          instruction: '汇总审核', role: 'review', reviewTarget: 'integration', status: 'RUNNING' }] })
      reviewLease = { isolationId: 'iso', ticketId: ticket.ticketId, assignmentId: 'asg-1', sessionId: SESSION,
        projectRoot, executionRoot: copy, dataRoot: join(root, 'data'), reportRoot: join(root, 'reports'),
        env: {}, intent: 'read', mode: 'directory', status: 'leased', cleanup: 'on-complete', createdAt: 'x' }
      const service = makeService()
      const prompt = await service['workerPrompt'](ticket, 'asg-1', 'Reviewer', undefined, 'read', copy)
      integrationDirectory = prompt.integrationDirectory
      expect(integrationDirectory?.kind).toBe('directory')
      expect(prompt.text).toContain('artifactRevision=' + integrationDirectory?.digest)
      expect(prompt.text).not.toContain('commit="<当前 HEAD 的完整 SHA>"')
      const request = input({ targetKind: 'integration', commit: undefined, artifactRevision: integrationDirectory?.digest,
        coverage: [{ acId: 'AC-1', status: 'covered' }] })
      const submit = (over = {}) => service.submitReview({ ...request, ...over } as never, SESSION)
      await expect(submit({ commit: 'a'.repeat(40) })).rejects.toThrow(/目录摘要/)
      await expect(submit({ artifactRevision: 'b'.repeat(64) })).rejects.toThrow(/目录摘要/)
      await expect(submit({ coverage: [] })).rejects.toThrow(/覆盖|验收标准/)
      for (const dir of [registeredSource, join(copy, 'code')]) {
        await writeFile(join(dir, 'app.ts'), 'changed')
        await expect(submit()).rejects.toThrow(/目录摘要/)
        await writeFile(join(dir, 'app.ts'), 'original')
      }
      expect(reviews).toHaveLength(0)
      await submit()
      expect(reviews[0]?.artifactRevision).toBe(integrationDirectory?.digest)
      expect(reviews[0]?.commit).toBeUndefined()
      ticket = { ...ticket, status: 'REVIEW', latestEvalId: 'eval-directory' }
      requirementEval = { evalId: 'eval-directory', ticketId: ticket.ticketId, assignmentId: 'asg-1',
        stage: 'delivery', gate: 'PASS', summary: 'OK', checks: [], createdAt: 'x',
        reviewIds: [reviews[0]!.reviewId], integrationDirectory }
      await writeFile(join(registeredSource, 'app.ts'), 'modified after review')
      await expect(service['advanceTicket'](ticket.ticketId, 'human')).rejects.toThrow(/目录快照已变化/)
      expect(ticket.status).toBe('REVIEW')
    } finally { await rm(projectRoot, { recursive: true, force: true }) }
  })

  it('accepts an integration review only with a full AC coverage matrix', async () => {
    assignmentStage = 'delivery'
    ticket = makeTicket({
      projectRoot: root,
      stage: 'delivery',
      stages: [{ name: 'delivery', status: 'RUNNING' }],
      acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }, { acId: 'AC-2', text: 'b', status: 'pending' }],
      plan: [
        { id: 'step-deliver', title: '交付', stage: 'delivery', agentId: 'agent-developer', instruction: '交付', role: 'deliver', status: 'PASSED' },
        { id: 'step-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer', instruction: '汇总审核', role: 'review', reviewTarget: 'integration', status: 'RUNNING' },
      ],
    })
    const base = {
      targetKind: 'integration' as const,
      coverage: [{ acId: 'AC-1', status: 'covered' as const }, { acId: 'AC-2', status: 'covered' as const }],
    }
    const view = await makeService().submitReview(input(base) as never, SESSION)
    expect(view.targetKind).toBe('integration')
    expect(view.coverage).toHaveLength(2)
    expect(view.commit).toBe(git(root, ['rev-parse', 'HEAD']))

    await expect(makeService().submitReview(input({ ...base, coverage: [{ acId: 'AC-1', status: 'covered' }] }) as never, SESSION))
      .rejects.toThrow(/缺少以下验收标准/)
    await expect(makeService().submitReview(input({
      ...base,
      coverage: [{ acId: 'AC-1', status: 'covered' }, { acId: 'AC-2', status: 'uncovered' }],
    }) as never, SESSION)).rejects.toThrow(/不能给出 PASS/)
    await expect(makeService().submitReview(input({ ...base, commit: 'deadbeef' }) as never, SESSION))
      .rejects.toThrow(/不是当前 HEAD/)
  })

  it('rejects an integration review on a stage without an integration step', async () => {
    await expect(makeService().submitReview(input({ targetKind: 'integration' }) as never, SESSION))
      .rejects.toThrow(/只能提交 code 审核/)
  })
})
