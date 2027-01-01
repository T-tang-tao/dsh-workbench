import { describe, expect, it } from 'vitest'
import { evaluate, type EvalInput } from '../../src/superagent/host/eval.ts'
import type { AssignmentRecord, EvalRecord, ReportRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis',
  sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'analysis',
  stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }, { acId: 'AC-2', text: 'b', status: 'pending' }],
  plan: [{ id: 's1', title: 'x', stage: 'analysis', agentId: 'agent-product', instruction: 'i' }],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  ...over,
})

const assignment: AssignmentRecord = {
  assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stage: 'analysis', instruction: 'i',
  expectedOutput: 'o', status: 'RUNNING', sessionIds: ['s1'], currentSessionId: 's1', attempt: 1, createdAt: '2026-11-03T00:00:00.000Z',
}
const session: SessionRecord = { sessionId: 's1', assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', preset: 'x', status: 'SUCCEEDED', startedAt: '2026-11-03T00:00:00.000Z' }
const report = (over: Partial<ReportRecord> = {}): ReportRecord => ({
  reportId: 'r1', ticketId: 'SA-1', assignmentId: 'asg-1', sessionId: 's1', state: 'ready', summary: 'done',
  evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: 'x' }, { acId: 'AC-2', kind: 'file', locator: 'README.md', note: 'y' }],
  deliverables: [], unresolved: [], createdAt: '2026-11-03T00:00:00.000Z', ...over,
})
const input = (over: Partial<EvalInput> = {}): EvalInput => ({
  ticket: ticket(), assignment, report: report(), session, pendingApproval: false, policyVersion: 1, expectedPolicyVersion: 1, runs: [], ...over,
})

describe('evaluate', () => {
  it('keeps an actually passing run but blocks current-version acceptance until trusted assignment proof covers the AC',()=>{
    const source={root:'/p',commit:'a'.repeat(40)},scope={bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'b'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]}
    const boundAssignment={...assignment,stage:'testing' as const,requirementScope:scope}
    const testTicket=ticket({stage:'testing',acceptance:[{acId:'AC-1',text:'a',status:'pending'}]})
    const testReport=report({evidence:[{acId:'AC-1',kind:'test',locator:'run:bound-run',note:'pass'}]})
    const run={taskId:'bound-run',projectId:'p',status:'completed',sourceRevision:source,archiveComplete:true,effectivePass:true,environment:{id:'test',revision:'c'.repeat(64)},passedCases:[{caseId:'case-1',acceptanceCriteria:['AC-1'],requirementIds:['REQ-1']}]}
    const assess=(candidate:typeof run & Partial<import('../../src/shared/ports.ts').WorkbenchRun>)=>evaluate(input({ticket:testTicket,assignment:boundAssignment,report:testReport,formalSource:source,runs:[candidate]}))
    const manual=assess(run);expect(manual.formalQuality.status).toBe('passed');expect(manual.checks.find(c=>c.name==='formal-test')?.ok).toBe(false)
    const exact=assess({...run,requirementExecution:{ticketId:'SA-1',assignmentId:'asg-1',scope,verified:true}})
    expect(exact.checks.find(c=>c.name==='formal-test')?.ok).toBe(true);expect(exact.formalQuality.records[0].requirementVersions).toEqual(scope.bindings)
  })

  it('preserves original formal assignment provenance when delivery reuses an exact prior run',()=>{
    const source={root:'/p/retired-lease',commit:'a'.repeat(40)},scope={bindings:[{requirementId:'REQ-1',versionId:'V1',contentHash:'b'.repeat(64),acIds:['AC-1']}],unboundRequirementIds:[]}
    const prior={...assignment,stage:'testing',status:'ENDED',endReason:'COMPLETED',requirementScope:scope} as AssignmentRecord
    const delivery={...assignment,assignmentId:'asg-delivery',stage:'delivery',requirementScope:scope} as AssignmentRecord
    const formal={taskId:'bound-run',projectId:'p',status:'completed',sourceRevision:source,archiveComplete:true,effectivePass:true,environment:{id:'test',revision:'c'.repeat(64)},passedCases:[{caseId:'case-1',acceptanceCriteria:['AC-1'],requirementIds:['REQ-1']}],requirementExecution:{ticketId:'SA-1',assignmentId:'asg-1',scope,verified:true}}
    const priorEval={evalId:'eval-formal',ticketId:'SA-1',assignmentId:'asg-1',stage:'testing',gate:'PASS',formalQuality:{source:'workbench-run',status:'passed',sourceCommit:source.commit,sourceRevision:source,versionEvidenceComplete:true,records:[{locator:'run:bound-run',status:'passed',acIds:['AC-1'],requirementVersions:scope.bindings}]}} as EvalRecord
    const base=input({ticket:ticket({stage:'delivery',acceptance:[{acId:'AC-1',text:'a',status:'pending'}]}),assignment:delivery,session:{...session,assignmentId:delivery.assignmentId},report:report({assignmentId:delivery.assignmentId,evidence:[{acId:'AC-1',kind:'test',locator:'run:bound-run',note:'prior formal'}]}),formalSource:source,runs:[formal]})
    expect(evaluate(base).checks.find(c=>c.name==='formal-test')?.ok).toBe(false)
    const proven=evaluate({...base,priorFormalEvidence:{evaluation:priorEval,assignment:prior}})
    expect(proven.checks.find(c=>c.name==='formal-test')?.ok).toBe(true)
    expect(proven.formalQuality.records[0]).toMatchObject({sourceAssignmentId:'asg-1',sourceEvalId:'eval-formal',requirementVersions:scope.bindings})
    expect(evaluate({...base,priorFormalEvidence:{evaluation:priorEval,assignment:prior},ticket:{...base.ticket,stage:'testing'}}).checks.find(c=>c.name==='formal-test')?.ok).toBe(false)
  })

  it('rejects a passing formal run that executed a case for a different AC', () => {
    const source = { root: '/p', commit: 'a'.repeat(40) }
    const run = { taskId: 'formal-run', projectId: 'p', sourceRevision: source, archiveComplete: true, effectivePass: true,
      passedCases: [{ caseId: 'case-2', acceptanceCriteria: ['AC-2'], requirementIds: ['REQ-2'] }] }
    const testTicket = ticket({ stage: 'testing', acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }] })
    const testReport = report({ evidence: [{ acId: 'AC-1', kind: 'test', locator: 'run:formal-run', note: 'pass' }] })
    const assess = (candidate: EvalInput['runs'][number]) =>
      evaluate(input({ ticket: testTicket, report: testReport, formalSource: source, runs: [candidate] }))
    expect(assess(run).formalQuality.status).toBe('missing')
    expect(assess(run).gate).not.toBe('PASS')
    const correct = { ...run, passedCases: [{ caseId: 'case-1', acceptanceCriteria: ['AC-1'], requirementIds: ['REQ-1'] }] }
    expect(assess(correct).formalQuality).toMatchObject({ status: 'passed', records: [{ locator: 'run:formal-run', status: 'passed', acIds: ['AC-1'] }] })
  })

  it('binds formal no-Git runs to the exact directory source without inventing a Git commit', () => {
    const source = { root: '/p', kind: 'directory' as const, digest: 'a'.repeat(64) }
    const run = { taskId: 'directory-run', projectId: 'p', sourceRevision: source, archiveComplete: true, effectivePass: true, passedCases: [{ caseId: 'verified', acceptanceCriteria: ['AC-1','AC-2'], requirementIds: ['REQ'] }] }
    const testTicket = ticket({ stage: 'testing' })
    const testReport = report({ evidence: [
      { acId: 'AC-1', kind: 'test', locator: 'run:directory-run', note: 'formal' },
      { acId: 'AC-2', kind: 'test', locator: 'run:directory-run', note: 'formal' },
    ] })
    const assess = (candidate: EvalInput['runs'][number]) =>
      evaluate(input({ ticket: testTicket, report: testReport, formalSource: source, runs: [candidate] }))
    expect(assess(run).formalQuality).toMatchObject({ status: 'passed', sourceRevision: source })
    expect(assess(run).formalQuality).not.toHaveProperty('sourceCommit')
    expect(assess({ ...run, sourceRevision: { ...source, digest: 'b'.repeat(64) } }).formalQuality.status).toBe('stale')
    expect(assess({ ...run, sourceRevision: { ...source, root: '/other' } }).formalQuality.status).toBe('missing')
    expect(assess({ ...run, sourceRevision: { root: source.root, commit: 'a'.repeat(64) } }).formalQuality.status).toBe('missing')
    expect(assess({ ...run, archiveComplete: false }).formalQuality.status).toBe('missing')
  })

  it('rejects an older draft even when its requirement ID is registered', () => {
    const result = evaluate(input({
      ticket: ticket({ stage: 'requirements' }),
      assignment: { ...assignment, stage: 'requirements' },
      report: report({ deliverables: ['workspace/docs/requirements.yaml'] }),
      deliverableAssets: [{ assetKind: 'requirement', assetId: 'LOGIN-REQ-001', assetVersionId: 'rv-old' }],
      registeredRequirementVersions: new Map([['LOGIN-REQ-001', 'rv-current']]),
    }))
    expect(result.gate).not.toBe('PASS')
  })

  it('rejects a requirements report that only declares an unregistered draft ID', () => {
    const result = evaluate(input({
      ticket: ticket({ stage: 'requirements' }),
      assignment: { ...assignment, stage: 'requirements' },
      report: report({ deliverables: ['workspace/docs/requirements.yaml'] }),
      deliverableAssets: [{ assetKind: 'requirement', assetId: 'LOGIN-REQ-001' }],
    }))
    expect(result.checks.find(c => c.name === 'requirement-registration')?.ok).toBe(false)
    expect(result.gate).not.toBe('PASS')
  })


  it('only accepts IDs verified against the project requirement ledger', () => {
    const base = input({
      ticket: ticket({ stage: 'requirements' }),
      assignment: { ...assignment, stage: 'requirements' },
      report: report({ deliverables: ['workspace/docs/requirements.yaml'] }),
      deliverableAssets: [{ assetKind: 'requirement', assetId: 'LOGIN-REQ-001', assetVersionId: 'rv-current' }],
    })
    expect(evaluate({ ...base, registeredRequirementVersions: new Map([['OTHER-REQ-001', 'rv-current']]) }).gate).not.toBe('PASS')
    expect(evaluate({ ...base, registeredRequirementVersions: new Map([['LOGIN-REQ-001', 'rv-current']]) }).gate).toBe('PASS')
  })

  it('passes when every acceptance item has evidence', () => {
    const result = evaluate(input())
    expect(result.gate).toBe('PASS')
    expect(result.checks.find(c => c.name === 'acceptance-evidence')?.ok).toBe(true)
  })

  it('treats declared local test definitions as code evidence before the testing stage', () => {
    const called = report({
      deliverables: ['code/tests/test_login.py', 'code/server/app.py'],
      evidence: [
        { acId: 'AC-1', kind: 'test', locator: 'code/tests/test_login.py::LoginFlowTest::test_ac01', note: 'source definition' },
        { acId: 'AC-2', kind: 'file', locator: 'code/server/app.py', note: 'implementation' },
      ],
    })
    const dev = evaluate(input({ ticket: ticket({ stage: 'development' }), report: called, directoryDefinitions: ['code/tests/test_login.py'] }))
    expect(dev.checks.find(c => c.name === 'formal-test')?.ok).toBe(true)
    expect(dev.formalQuality).toMatchObject({ status: 'not-run', source: 'none' })
    const testing = evaluate(input({ ticket: ticket({ stage: 'testing' }), report: called }))
    expect(testing.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    const missing = evaluate(input({ ticket: ticket({ stage: 'development' }), report: { ...called, deliverables: ['code/server/app.py'] } }))
    expect(missing.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    const claim = evaluate(input({
      ticket: ticket({ stage: 'development' }),
      directoryDefinitions: ['code/tests/test_login.py'],
      report: { ...called, evidence: [...called.evidence, { acId: 'AC-1', kind: 'test', locator: 'run:missing', note: 'formal claim' }] },
    }))
    expect(claim.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
  })

  it('binds automation review to test assets and retains the commit check for mixed work', () => {
    const revision = 'a'.repeat(64)
    const reviewer = { ...assignment, role: 'review' as const, stage: 'development' as const }
    const reviewed = {
      reviewId: 'rv', ticketId: 'SA-1', assignmentId: reviewer.assignmentId, sessionId: session.sessionId,
      stage: 'development' as const, reviewerAgentId: 'agent-code-reviewer', targetKind: 'code' as const,
      result: 'PASS' as const, summary: '通过', findings: [], round: 1, createdAt: session.startedAt,
      artifactRevision: revision,
    }
    const assess = (over: Partial<EvalInput>) => evaluate(input({
      ticket: ticket({ kind: 'automation', stage: 'development' }), assignment: reviewer,
      requiredReviews: ['code'], reviews: [reviewed],
      testAssetReview: { revision, requiresCommit: false }, ...over,
    }))
    expect(assess({}).gate).toBe('PASS')
    expect(assess({ testAssetReview: { revision: 'b'.repeat(64), requiresCommit: false } }).gate).not.toBe('PASS')
    expect(assess({ testAssetReview: { requiresCommit: false } }).gate).not.toBe('PASS')
    expect(assess({ testAssetReview: { revision, requiresCommit: true }, headCommit: 'head' }).gate).not.toBe('PASS')
    expect(assess({
      testAssetReview: { revision, requiresCommit: true }, reviews: [{ ...reviewed, commit: 'head' }], headCommit: 'head',
    }).gate).toBe('PASS')
  })
  it('is incomplete when evidence is missing', () => {
    const result = evaluate(input({ report: report({ evidence: [{ acId: 'AC-1', kind: 'file', locator: 'x', note: 'x' }] }) }))
    expect(result.gate).toBe('INCOMPLETE')
    expect(result.checks.find(c => c.name === 'acceptance-evidence')?.ok).toBe(false)
  })

  it('fails when the worker reports unresolved problems', () => {
    const result = evaluate(input({ report: report({ unresolved: ['blocked'] }) }))
    expect(result.gate).toBe('FAIL')
  })

  it('fails when the session ended unsuccessfully', () => {
    const result = evaluate(input({ session: { ...session, status: 'FAILED' } }))
    expect(result.gate).toBe('FAIL')
  })

  it('requires verified structured evidence only for the assigned deep development step', () => {
    const devTicket = ticket({ stage: 'development', plan: [
      { id: 'deep', title: '深度审视', stage: 'development', agentId: 'agent-dev', instruction: 'review', role: 'execute', engineeringMode: 'deep' },
    ] })
    const deepAssignment: AssignmentRecord = { ...assignment, stage: 'development', role: 'execute', stepId: 'deep' }
    const baseReport = report({ deliverables: ['README.md'] })
    const check = (over: Partial<EvalInput>) => evaluate(input({ ticket: devTicket, assignment: deepAssignment, report: baseReport, ...over }))
      .checks.find(item => item.name === 'deep-engineering-evidence')
    expect(check({})?.ok).toBe(false)
    expect(check({ assignment: { ...deepAssignment, stepId: 'ordinary' } })).toBeUndefined()
    expect(check({ assignment: { ...deepAssignment, role: 'review' } })).toBeUndefined()
    const withEvidence = { ...baseReport, engineeringReport: {
      scope: '开发阶段', findings: [], tradeoffs: '保留签名', remainingRisks: '真实环境留待验收',
      evidenceLocators: ['README.md'], performance: { status: 'not-measured' as const, reason: '无基线' },
    } }
    expect(check({ report: withEvidence })?.ok).toBe(false)
    expect(check({ report: withEvidence, engineeringEvidence: { files: ['README.md'] } })?.ok).toBe(true)

    const sameRun = 'run:run-1'
    const measured = {
      ...withEvidence,
      evidence: [...withEvidence.evidence, { acId: 'AC-1', kind: 'test', locator: sameRun, note: 'a' }],
      engineeringReport: { ...withEvidence.engineeringReport,
        evidenceLocators: [sameRun],
        performance: { status: 'measured' as const, unit: 'ms', environment: 'isolated', baseline: 2, candidate: 1, baselineRun: sameRun, candidateRun: sameRun },
      },
    }
    const source = { root: '/p', commit: 'a'.repeat(40) }
    const measuredRun = { taskId: 'run-1', projectId: 'p', sourceRevision: source, archiveComplete: true, effectivePass: true, passedCases: [{ caseId: 'verified', acceptanceCriteria: ['AC-1','AC-2'], requirementIds: ['REQ'] }] }
    expect(check({ report: measured, formalSource: source, runs: [measuredRun] })?.ok).toBe(false)
    const environment = { id: 'test', revision: 'e'.repeat(64) }
    const prior = { ...measuredRun, taskId: 'prior', sourceRevision: { ...source, commit: 'b'.repeat(40) }, environment }
    const latest = { ...measuredRun, environment }
    const comparison = {
      ...measured,
      evidence: [...measured.evidence, { acId: 'AC-1', kind: 'test', locator: 'run:prior', note: '基线' }],
      engineeringReport: {
        ...measured.engineeringReport,
        evidenceLocators: [sameRun, 'run:prior'],
        performance: { ...measured.engineeringReport.performance, baselineRun: 'run:prior' },
      },
    }
    expect(check({ report: comparison, formalSource: source, runs: [prior, latest] })?.ok).toBe(true)
    expect(check({ report: comparison, formalSource: source, runs: [{ ...prior, environment: { ...environment, revision: 'f'.repeat(64) } }, latest] })?.ok).toBe(false)
    expect(check({ report: comparison, formalSource: source, runs: [{ ...prior, sourceRevision: source }, latest] })?.ok).toBe(false)
  })

  it('recognizes test evidence outside testing without relying on note keywords', () => {
    const r = report({ evidence: [...report().evidence, { acId: 'AC-1', kind: 'test', locator: 'missing.xml', note: 'ok' }] })
    expect(evaluate(input({ report: r })).checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
  })

  it('does not let a passing run or dev artifacts mask a second invalid formal reference', () => {
    const r = report({ evidence: [
      ...report().evidence,
      { acId: 'AC-1', kind: 'test', locator: 'run:good', note: 'ok' },
      { acId: 'AC-2', kind: 'test', locator: 'run:missing', note: 'ok' },
      { acId: 'AC-2', kind: 'file', locator: 'run:', note: 'ok' },
    ] })
    const result = evaluate(input({
      report: r,
      runs: [{ taskId: 'good', archiveComplete: true, effectivePass: true }],
      devTestEvidence: { tests: 1, failures: 0, errors: 0, exitCode: 0, artifacts: ['junit.xml', 'run.txt'] },
    }))
    expect(result.gate).toBe('INCOMPLETE')
    expect(result.checks.find(c => c.name === 'formal-test')?.detail).toContain('run:missing')
  })

  it('does not accept a test claim without a formal passing run', () => {
    const testTicket = ticket({ stage: 'testing', acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }] })
    const testReport = report({
      evidence: [{ acId: 'AC-1', kind: 'test', locator: 'run:run-1', note: '测试通过' }],
      deliverables: ['report.md'],
    })
    const missing = evaluate(input({ ticket: testTicket, report: testReport, runs: [] }))
    expect(missing.gate).toBe('INCOMPLETE')
    expect(missing.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    const formalSource = { root: '/p', commit: 'a'.repeat(40) }
    const verified = { taskId: 'run-1', projectId: 'p', sourceRevision: formalSource, archiveComplete: true, effectivePass: true, passedCases: [{ caseId: 'verified', acceptanceCriteria: ['AC-1'], requirementIds: ['REQ'] }] }
    const evaluateRun = (run: EvalInput['runs'][number]) =>
      evaluate(input({ ticket: testTicket, report: testReport, formalSource, runs: [run] }))
    const passed = evaluateRun(verified)
    expect(evaluateRun({ ...verified, projectId: 'other' }).gate).toBe('INCOMPLETE')
    expect(evaluateRun({ ...verified, sourceRevision: { ...formalSource, commit: 'b'.repeat(40) } }).gate).toBe('INCOMPLETE')
    expect(evaluateRun({ ...verified, sourceRevision: { ...formalSource, root: '/other' } }).gate).toBe('INCOMPLETE')
    expect(evaluateRun({ taskId: 'run-1', projectId: 'p', archiveComplete: true, effectivePass: true }).gate).toBe('INCOMPLETE')
    expect(evaluateRun(verified).formalQuality.status).toBe('passed')
    expect(evaluateRun({ ...verified, environmentOverride: true }).formalQuality.status).toBe('blocked')
    expect(evaluateRun({ ...verified, status: 'failed' }).formalQuality.status).toBe('failed')
    expect(evaluateRun({ ...verified, status: 'running' }).formalQuality.status).toBe('not-run')
    expect(evaluateRun({ ...verified, sourceRevision: { ...formalSource, commit: 'b'.repeat(40) } }).formalQuality.status).toBe('stale')
    expect(evaluateRun({ ...verified, projectId: 'other' }).formalQuality.status).toBe('missing')
    expect(passed.gate).toBe('PASS')
    expect(passed.checks.find(c => c.name === 'formal-test')?.detail).toContain('来源：正式运行')
  })
})

describe('测试证据双轨：开发侧等效证据（F18）', () => {
  const devTicket = ticket({ stage: 'testing', acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }] })
  const devReport = report({
    evidence: [
      { acId: 'AC-1', kind: 'file', locator: 'reports/reg/pytest-full-stdout.log', note: 'pytest 原始输出' },
      { acId: 'AC-1', kind: 'file', locator: 'reports/reg/run-meta.txt', note: '退出码 0' },
    ],
    deliverables: ['docs/功能模块/回归验收报告.md'],
  })
  const devEvidence = (over: Record<string, unknown> = {}) => ({
    tests: 163, failures: 0, errors: 0, exitCode: 0,
    artifacts: ['reports/reg/pytest-full-stdout.log', 'reports/reg/run-meta.txt'],
    summaryFile: 'reports/reg/pytest-full-stdout.log', command: 'python -m pytest', ...over,
  })

  it('证据充分时通过并标注来源为开发侧', () => {
    const result = evaluate(input({ ticket: devTicket, report: devReport, devTestEvidence: devEvidence() }))
    const check = result.checks.find(c => c.name === 'formal-test')
    expect(check?.ok).toBe(true)
    expect(check?.detail).toContain('来源：开发侧')
    expect(check?.detail).toContain('163')
    expect(result.formalQuality).toMatchObject({ status: 'missing', source: 'development-side' })
    expect(result.gate).toBe('PASS')
  })

  it('有失败或错误时拒绝放行', () => {
    const failed = evaluate(input({ ticket: devTicket, report: devReport, devTestEvidence: devEvidence({ failures: 2 }) }))
    expect(failed.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    expect(failed.gate).toBe('INCOMPLETE')
  })

  it('缺退出码或证据不足两份时拒绝，并写明缺哪一项', () => {
    const noExit = evaluate(input({ ticket: devTicket, report: devReport, devTestEvidence: devEvidence({ exitCode: undefined }) }))
    expect(noExit.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    expect(noExit.checks.find(c => c.name === 'formal-test')?.detail).toContain('没有退出码')

    const oneFile = evaluate(input({
      ticket: devTicket, report: devReport,
      devTestEvidence: devEvidence({ artifacts: ['reports/reg/pytest-full-stdout.log'] }),
    }))
    expect(oneFile.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    expect(oneFile.checks.find(c => c.name === 'formal-test')?.detail).toContain('证据文件只有 1 份')
  })

  it('没有正式运行也没有开发侧证据时仍然拒绝', () => {
    const result = evaluate(input({ ticket: devTicket, report: devReport, runs: [] }))
    expect(result.checks.find(c => c.name === 'formal-test')?.ok).toBe(false)
    expect(result.checks.find(c => c.name === 'formal-test')?.detail).toContain('没有可解析的开发侧证据')
  })
})

describe('交付汇总审核的 AC 覆盖门禁', () => {
  const HEAD = 'head1'
  const deliveryTicket = (): TicketRecord => ticket({
    stage: 'delivery',
    acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }, { acId: 'AC-2', text: 'b', status: 'pending' }],
    plan: [{
      id: 'step-delivery-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer',
      instruction: 'i', role: 'review', reviewTarget: 'integration', status: 'PENDING',
    }],
  })
  const integration = (over: Record<string, unknown> = {}) => ({
    reviewId: 'rv-int', ticketId: 'SA-1', assignmentId: 'asg-1', sessionId: 's1', stage: 'delivery' as const,
    reviewerAgentId: 'agent-code-reviewer', targetKind: 'integration' as const, result: 'PASS' as const,
    summary: '通过', findings: [], round: 1, commit: HEAD,
    coverage: [{ acId: 'AC-1', status: 'covered' as const }, { acId: 'AC-2', status: 'covered' as const }],
    createdAt: '2026-11-05T00:00:00.000Z', ...over,
  })
  const reviewInput = (over: Record<string, unknown> = {}) => input({
    ticket: deliveryTicket(),
    assignment: { ...assignment, stage: 'delivery', role: 'review', agentId: 'agent-code-reviewer' },
    requiredReviews: ['integration'],
    reviews: [integration(over)],
    headCommit: HEAD,
  })

  it('binds integration to the dispatched directory, current source and exact reviewer session', () => {
    const source = { root: '/p', kind: 'directory' as const, digest: 'a'.repeat(64) }
    const base = { ...reviewInput({ commit: undefined, artifactRevision: source.digest }),
      headCommit: undefined, formalSource: source, session: { ...session, integrationDirectory: source } }
    expect(evaluate(base).gate).toBe('PASS')
    for (const change of [
      { formalSource: undefined }, { formalSource: { ...source, digest: 'b'.repeat(64) } },
      { formalSource: { ...source, root: '/other' } }, { headCommit: HEAD }, { session },
      { session: { ...base.session, sessionId: 'other' } },
      { reviews: [integration({ commit: undefined })] },
      { reviews: [integration({ commit: undefined, artifactRevision: 'b'.repeat(64) })] },
      { reviews: [integration({ artifactRevision: source.digest })] },
    ]) expect(evaluate({ ...base, ...change }).gate).not.toBe('PASS')
  })

  it('汇总审核通过、绑定当前提交且每条 AC 都 covered 时通过', () => {
    const result = evaluate(reviewInput())
    expect(result.checks.find(c => c.name === 'integration-review')?.ok).toBe(true)
    expect(result.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(true)
    expect(result.checks.find(c => c.name === 'integration-commit')?.ok).toBe(true)
    expect(result.gate).toBe('PASS')
  })

  it('缺汇总审核、结论非 PASS 或 AC 未全覆盖时拒绝放行', () => {
    const missing = evaluate(input({
      ticket: deliveryTicket(),
      assignment: { ...assignment, stage: 'delivery', role: 'review', agentId: 'agent-code-reviewer' },
      requiredReviews: ['integration'], reviews: [], headCommit: HEAD,
    }))
    expect(missing.checks.find(c => c.name === 'integration-review')?.ok).toBe(false)
    expect(missing.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(false)

    const needsFix = evaluate(reviewInput({ result: 'NEEDS_FIX' }))
    expect(needsFix.checks.find(c => c.name === 'integration-review')?.ok).toBe(false)

    const partial = evaluate(reviewInput({ coverage: [{ acId: 'AC-1', status: 'covered' }, { acId: 'AC-2', status: 'partial' }] }))
    expect(partial.checks.find(c => c.name === 'integration-coverage')?.ok).toBe(false)
    expect(partial.gate).toBe('INCOMPLETE')
  })

  it('汇总审核对应旧提交时拒绝放行', () => {
    const stale = evaluate(reviewInput({ commit: 'old999' }))
    expect(stale.checks.find(c => c.name === 'integration-commit')?.ok).toBe(false)
    expect(stale.gate).toBe('INCOMPLETE')
  })
})


describe('multi-step testing evidence', () => {
  const makeStep = (id: string, dependsOn: string[] = []) => ({ id, title: id, stage: 'testing' as const, role: 'execute' as const,
    agentId: 'agent-tester', instruction: 'test', dependsOn })
  const planned = ticket({ stage: 'testing', plan: [makeStep('design'), makeStep('scripts', ['design']), makeStep('archive', ['scripts'])] })
  const testedReport = report({ deliverables: ['workspace/docs/test-plan.md'] })
  it('accepts preparation without pretending it is the terminal test run', () => {
    const result = evaluate(input({ ticket: planned, assignment: { ...assignment, stage: 'testing', stepId: 'design' }, report: testedReport }))
    expect(result.gate).toBe('PASS')
    expect(result.formalQuality.status).toBe('not-run')
  })
  it('accepts standalone functional case design without a formal run, but never a fake run claim',()=>{
    const design=ticket({kind:'test-design',stage:'testing',plan:[makeStep('design')]})
    const a={...assignment,stage:'testing' as const,stepId:'design'}
    const result=evaluate(input({ticket:design,assignment:a,report:testedReport}))
    expect(result.gate).toBe('PASS')
    expect(result.formalQuality.status).toBe('not-run')
    const claimed=evaluate(input({ticket:design,assignment:a,
      report:{...testedReport,evidence:[...testedReport.evidence,{acId:'AC-1',kind:'test',locator:'run:missing',note:''}]}}))
    expect(claimed.checks.find(c=>c.name==='formal-test')?.ok).toBe(false)
    const formal=evaluate(input({ticket:{...design,kind:'test-run'},assignment:a,report:testedReport}))
    expect(formal.checks.find(c=>c.name==='formal-test')?.ok).toBe(false)
  })
  it('still requires evidence from the terminal step, a detached step, or an explicit run claim', () => {
    const archive = evaluate(input({ ticket: planned, assignment: { ...assignment, stage: 'testing', stepId: 'archive' }, report: testedReport }))
    expect(archive.checks.find(check => check.name === 'formal-test')?.ok).toBe(false)
    const detached = evaluate(input({ ticket: { ...planned, plan: [...planned.plan, makeStep('detached')] },
      assignment: { ...assignment, stage: 'testing', stepId: 'design' }, report: testedReport }))
    expect(detached.checks.find(check => check.name === 'formal-test')?.ok).toBe(false)
    const claimed = evaluate(input({ ticket: planned, assignment: { ...assignment, stage: 'testing', stepId: 'design' },
      report: { ...testedReport, evidence: [...testedReport.evidence, { acId: 'AC-1', kind: 'test', locator: 'run:missing', note: '' }] } }))
    expect(claimed.checks.find(check => check.name === 'formal-test')?.ok).toBe(false)
  })
})

describe('residual-risk-declared check', () => {
  it('records declared non-empty residual risks without failing the eval gate', () => {
    const result = evaluate(input({
      report: report({
        residualRiskDeclared: true,
        residualRisks: [
          { id: 'R-1', statement: '未压测 10k 并发', impact: '高负载可能延迟', severity: 'medium' },
          { id: 'R-2', statement: '使用本地回退缓存', impact: '重启后缓存清空', mitigation: '下迭代接持久化' },
        ],
      }),
    }))
    expect(result.gate).toBe('PASS')
    const check = result.checks.find(c => c.name === 'residual-risk-declared')
    expect(check?.ok).toBe(true)
    expect(check?.detail).toContain('2 条')
  })

  it('distinguishes explicit empty declaration from undeclared legacy reports', () => {
    const explicitNone = evaluate(input({
      report: report({ residualRiskDeclared: true, residualRisks: [] }),
    }))
    expect(explicitNone.gate).toBe('PASS')
    const noneCheck = explicitNone.checks.find(c => c.name === 'residual-risk-declared')
    expect(noneCheck?.ok).toBe(true)
    expect(noneCheck?.detail).toContain('明确声明无残余风险')

    const legacy = evaluate(input({ report: report() }))
    expect(legacy.gate).toBe('PASS')
    const legacyCheck = legacy.checks.find(c => c.name === 'residual-risk-declared')
    expect(legacyCheck?.ok).toBe(true)
    expect(legacyCheck?.detail).toContain('未声明')
  })
})

describe('reviewer-distinct check (#301)', () => {
  const codeReviewBase = {
    reviewId: 'rev-1',
    ticketId: 'SA-1',
    assignmentId: 'asg-1',
    sessionId: 's1',
    stage: 'development' as const,
    reviewerAgentId: 'agent-code-reviewer',
    targetKind: 'code' as const,
    result: 'PASS' as const,
    summary: 'looks good',
    findings: [],
    commit: 'a'.repeat(40),
    round: 1,
    createdAt: '2026-12-31T00:05:00.000Z',
  }
  const reviewInput = (over: Partial<EvalInput> = {}) => input({
    ticket: ticket({ stage: 'development', stages: [{ name: 'development', status: 'RUNNING' }] }),
    assignment: { ...assignment, stage: 'development', role: 'review' },
    requiredReviews: ['code'],
    headCommit: 'a'.repeat(40),
    reviews: [codeReviewBase],
    ...over,
  })

  it('keeps gate PASS when reviewerDistinctModel is disabled even if models match or are unrecorded', () => {
    const sameOff = evaluate(reviewInput({
      reviewerDistinctModel: false,
      executorModelId: 'deepseek/deepseek-reasoner',
      reviews: [{ ...codeReviewBase, modelId: 'deepseek/deepseek-reasoner' }],
    }))
    expect(sameOff.gate).toBe('PASS')
    expect(sameOff.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(true)

    const missingOff = evaluate(reviewInput({ reviewerDistinctModel: false }))
    expect(missingOff.gate).toBe('PASS')
    expect(missingOff.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(true)
  })

  it('blocks PASS (INCOMPLETE) when reviewerDistinctModel=true and models are identical or missing', () => {
    const sameOn = evaluate(reviewInput({
      reviewerDistinctModel: true,
      executorModelId: 'DeepSeek/DeepSeek-Reasoner',
      reviews: [{ ...codeReviewBase, modelId: ' deepseek/deepseek-reasoner ' }],
    }))
    expect(sameOn.gate).toBe('INCOMPLETE')
    const sameCheck = sameOn.checks.find(c => c.name === 'reviewer-distinct')
    expect(sameCheck?.ok).toBe(false)
    expect(sameCheck?.detail).toContain('deepseek/deepseek-reasoner')

    const missingOn = evaluate(reviewInput({
      reviewerDistinctModel: true,
      executorModelId: 'deepseek/deepseek-reasoner',
      reviews: [{ ...codeReviewBase, modelId: undefined }],
    }))
    expect(missingOn.gate).toBe('INCOMPLETE')
    expect(missingOn.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(false)
  })

  it('does not claim model independence from a previous assignment or session review', () => {
    for (const prior of [{ assignmentId: 'prior-assignment' }, { sessionId: 'prior-session' }]) {
      const result = evaluate(reviewInput({
        reviewerDistinctModel: true,
        executorModelId: 'deepseek/deepseek-reasoner',
        reviews: [{ ...codeReviewBase, ...prior, modelId: 'anthropic/claude-opus-4' }],
      }))
      expect(result.gate).toBe('INCOMPLETE')
      expect(result.reviewerModelId).toBeUndefined()
    }
  })

  it('passes and records executorModelId & reviewerModelId when reviewerDistinctModel=true and models differ', () => {
    const distinct = evaluate(reviewInput({
      reviewerDistinctModel: true,
      executorModelId: 'deepseek/deepseek-reasoner',
      reviews: [{ ...codeReviewBase, modelId: 'anthropic/claude-opus-4' }],
    }))
    expect(distinct.gate).toBe('PASS')
    expect(distinct.checks.find(c => c.name === 'reviewer-distinct')?.ok).toBe(true)
    expect(distinct.executorModelId).toBe('deepseek/deepseek-reasoner')
    expect(distinct.reviewerModelId).toBe('anthropic/claude-opus-4')
  })
})
