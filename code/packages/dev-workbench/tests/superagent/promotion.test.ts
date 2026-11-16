import { describe, expect, it } from 'vitest'
import { promotionBlockers } from '../../src/superagent/host/promotion.ts'
import { evaluate } from '../../src/superagent/host/eval.ts'
import type { EvalRecord, ReviewRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

const HEAD = 'aaa111'

function ticket(over: Partial<TicketRecord> = {}): TicketRecord {
  return {
    ticketId: 'SA-PROMO', projectId: 'demo', projectRoot: '/tmp/none', title: 'promotion', goal: 'ship',
    kind: 'requirement', sourceKind: 'chat', status: 'REVIEW', stage: 'delivery',
    stages: [
      { name: 'analysis', status: 'PASSED' },
      { name: 'requirements', status: 'PASSED' },
      { name: 'design', status: 'PASSED' },
      { name: 'development', status: 'PASSED' },
      { name: 'testing', status: 'PASSED' },
      { name: 'delivery', status: 'RUNNING' },
    ],
    acceptance: [{ acId: 'AC-1', text: 'done', status: 'pending' }],
    plan: [
      { id: 'step-dev', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: 'x', role: 'execute', status: 'PASSED' },
      { id: 'step-dev-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: 'x', role: 'review', status: 'PASSED' },
    ],
    autonomy: 'auto', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3,
    dependsOn: [], revision: 1, createdBy: 'tester', createdAt: 'x', updatedAt: 'x', links: [],
    ...over,
  }
}

function evalRecord(over: Partial<EvalRecord> = {}): EvalRecord {
  return {
    evalId: 'eval-1', ticketId: 'SA-PROMO', assignmentId: 'asg-1', gate: 'PASS', summary: '通过',
    checks: [{ name: 'ok', ok: true, detail: '' }], stage: 'testing', commit: HEAD, createdAt: '2026-11-05T00:00:00.000Z',
    ...over,
  }
}

function review(over: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    reviewId: 'rv1', ticketId: 'SA-PROMO', assignmentId: 'asg-2', sessionId: 'sa-1', stage: 'development',
    reviewerAgentId: 'agent-code-reviewer', targetKind: 'code', result: 'PASS', summary: '通过',
    findings: [], round: 1, commit: HEAD, createdAt: '2026-11-05T00:00:00.000Z', ...over,
  }
}

const blockers = (over: Partial<Parameters<typeof promotionBlockers>[0]> = {}) =>
  promotionBlockers({ ticket: ticket(), eval: evalRecord(), reviews: [review()], head: HEAD, action: '合并', ...over })

describe('推送与合并门禁', () => {
  it('当前版本验收通过且审核绑定同一 Commit 时放行', () => {
    expect(blockers()).toEqual([])
  })

  it('没有验收结论、验收未通过或验收对应旧 Commit 时拒绝', () => {
    expect(blockers({ eval: undefined })[0]).toMatch(/还没有验收结论/)
    expect(blockers({ eval: evalRecord({ gate: 'INCOMPLETE' }) })[0]).toMatch(/不是 PASS|INCOMPLETE/)
    expect(blockers({ eval: evalRecord({ commit: 'old999' }) })[0]).toMatch(/不一致/)
  })

  it('缺代码审核、审核未通过、仍有阻断问题或审核对应旧 Commit 时拒绝', () => {
    expect(blockers({ reviews: [] })[0]).toMatch(/缺少代码审核记录/)
    expect(blockers({ reviews: [review({ result: 'NEEDS_FIX' })] })[0]).toMatch(/NEEDS_FIX/)
    expect(blockers({ reviews: [review({ findings: [{ id: 'CR-1', severity: 'CRITICAL', category: 'SECURITY', problem: '注入' }] })] })[0])
      .toMatch(/阻断问题/)
    expect(blockers({ reviews: [review({ commit: 'old999' })] })[0]).toMatch(/不一致/)
  })

  it('没有代码审核步骤的历史任务不额外要求审核记录', () => {
    const legacy = ticket({ plan: [{ id: 'step-dev', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: 'x', role: 'execute', status: 'PASSED' }] })
    expect(blockers({ ticket: legacy, reviews: [] })).toEqual([])
  })
})

describe('交付汇总审核门禁', () => {
  const withIntegration = (): TicketRecord => ticket({
    stage: 'delivery',
    plan: [
      { id: 'step-dev', title: '实现', stage: 'development', agentId: 'agent-developer', instruction: 'x', role: 'execute', status: 'PASSED' },
      { id: 'step-dev-review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: 'x', role: 'review', status: 'PASSED' },
      { id: 'step-delivery', title: '交付', stage: 'delivery', agentId: 'agent-developer', instruction: 'x', role: 'deliver', status: 'PASSED' },
      { id: 'step-delivery-review', title: '交付汇总审核', stage: 'delivery', agentId: 'agent-code-reviewer', instruction: 'x', role: 'review', reviewTarget: 'integration', status: 'PENDING' },
    ],
  })
  const integration = (over: Partial<ReviewRecord> = {}): ReviewRecord => review({
    reviewId: 'rv-int', stage: 'delivery', targetKind: 'integration',
    coverage: [{ acId: 'AC-1', status: 'covered' }], ...over,
  })

  it('缺汇总审核、结论非 PASS、AC 未覆盖或绑定旧提交时拒绝', () => {
    expect(blockers({ ticket: withIntegration(), reviews: [review()] })[0]).toMatch(/缺少交付汇总审核记录/)
    expect(blockers({ ticket: withIntegration(), reviews: [review(), integration({ result: 'NEEDS_FIX' })] })[0]).toMatch(/交付汇总审核结论/)
    const partial = blockers({
      ticket: withIntegration(),
      reviews: [review(), integration({ coverage: [{ acId: 'AC-1', status: 'partial' }] })],
    })
    expect(partial.join('')).toMatch(/没有覆盖证据/)
    const stale = blockers({ ticket: withIntegration(), reviews: [review(), integration({ commit: 'old999' })] })
    expect(stale.join('')).toMatch(/不一致/)
  })

  it('汇总审核 PASS 且全部 AC 覆盖时放行', () => {
    expect(blockers({ ticket: withIntegration(), reviews: [review(), integration()] })).toEqual([])
  })

  it('没有汇总审核步骤的历史任务不额外要求汇总审核', () => {
    expect(blockers({ reviews: [review()] })).toEqual([])
  })
})

describe('交付阶段顺序门禁', () => {
  const assignment = {
    assignmentId: 'asg-3', ticketId: 'SA-PROMO', agentId: 'agent-developer', stage: 'delivery' as const,
    instruction: '交付', expectedOutput: 'report', status: 'ENDED' as const, sessionIds: ['sa-3'],
    currentSessionId: 'sa-3', attempt: 1, createdAt: 'x', role: 'deliver' as const,
  }
  const session = {
    sessionId: 'sa-3', assignmentId: 'asg-3', ticketId: 'SA-PROMO', agentId: 'agent-developer',
    preset: 'development-engineer', status: 'SUCCEEDED' as const, startedAt: 'x', metrics: { messages: 1, toolCalls: 1 },
  }
  const report = {
    reportId: 'r3', ticketId: 'SA-PROMO', assignmentId: 'asg-3', sessionId: 'sa-3', state: 'ready' as const,
    summary: '交付完成', evidence: [{ acId: 'AC-1', kind: 'document', locator: 'docs/delivery.md', note: '交付说明' }],
    deliverables: ['交付说明'], unresolved: [], createdAt: 'x',
  }
  const base = {
    ticket: ticket(), assignment, report, session, pendingApproval: false,
    policyVersion: 1, expectedPolicyVersion: 1, runs: [], reviews: [review()],
  }

  it('前序阶段全部通过才允许交付阶段通过', () => {
    const result = evaluate(base)
    expect(result.checks.find(item => item.name === 'stage-sequence')?.ok).toBe(true)
    expect(result.gate).toBe('PASS')
  })

  it('前序阶段未通过时交付汇报不能放行', () => {
    const pending = ticket({
      stages: ticket().stages.map(item => item.name === 'testing' ? { ...item, status: 'READY' as const } : item),
    })
    const result = evaluate({ ...base, ticket: pending })
    expect(result.checks.find(item => item.name === 'stage-sequence')?.ok).toBe(false)
    expect(result.gate).toBe('INCOMPLETE')
  })
})
