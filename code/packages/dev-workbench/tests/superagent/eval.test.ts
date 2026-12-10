import { describe, expect, it } from 'vitest'
import { evaluate, type EvalInput } from '../../src/superagent/host/eval.ts'
import type { AssignmentRecord, ReportRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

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
  it('passes when every acceptance item has evidence', () => {
    const result = evaluate(input())
    expect(result.gate).toBe('PASS')
    expect(result.checks.find(c => c.name === 'acceptance-evidence')?.ok).toBe(true)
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
    const measuredRun = { taskId: 'run-1', projectId: 'p', sourceRevision: source, archiveComplete: true, effectivePass: true }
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
    const verified = { taskId: 'run-1', projectId: 'p', sourceRevision: formalSource, archiveComplete: true, effectivePass: true }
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
