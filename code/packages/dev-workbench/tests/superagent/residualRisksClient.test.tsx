import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  ReportResidualRisks,
  TicketModal,
  evaluateResidualRiskFormState,
  pruneResidualRiskSelections,
  type ResidualRiskSelectionMap,
} from '../../src/superagent/client/TicketModal.tsx'
import { SuperagentStore, type SuperagentApi } from '../../src/superagent/client/store.ts'
import type { PendingResidualRiskView, ReportView, TicketDetailView, TicketView } from '../../src/superagent/shared/api.ts'

vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  }
})

const pendingRisks: PendingResidualRiskView[] = [
  {
    riskKey: 'rep-1:R-1', reportId: 'rep-1', assignmentId: 'asg-1', stage: 'development',
    id: 'R-1', statement: '未压测高并发', impact: '峰值可能延迟', mitigation: '后续补压测', severity: 'medium',
    reportedAt: '2026-12-31T00:02:00.000Z',
  },
  {
    riskKey: 'rep-2:R-2', reportId: 'rep-2', assignmentId: 'asg-2', stage: 'delivery',
    id: 'R-2', statement: '仅在 Windows 验证', impact: 'Linux 大小写未测', severity: 'low',
    reportedAt: '2026-12-31T00:05:00.000Z',
  },
]

function makeDetail(over: Partial<TicketDetailView> = {}): TicketDetailView {
  const ticket: TicketView = {
    ticketId: 'SA-300', projectId: 'p', projectRoot: '/p', title: 'Residual UI', goal: 'Test',
    kind: 'bug', sourceKind: 'chat', status: 'REVIEW', stage: 'delivery',
    stages: [
      { name: 'development', status: 'PASSED' },
      { name: 'delivery', status: 'REVIEW' },
    ],
    acceptance: [{ acId: 'AC-1', text: 'works', status: 'pending' }],
    plan: [], autonomy: 'confirm', priority: 'P1', mode: 'async', attempt: 1, maxAttempts: 3,
    dependsOn: [], activeAssignmentId: 'asg-2', latestEvalId: 'ev-1', revision: 4,
    createdBy: 'owner', createdAt: '2026-12-31T00:00:00Z', updatedAt: '2026-12-31T00:05:00Z',
    links: [], importedStages: [], contextStatus: 'complete', contextMissing: [],
  }
  const reports: ReportView[] = [
    {
      reportId: 'rep-1', ticketId: 'SA-300', assignmentId: 'asg-1', sessionId: 's1', state: 'ready', summary: 'dev done',
      evidence: [], deliverables: [], unresolved: [],
      residualRiskDeclared: true,
      residualRisks: [{ id: 'R-1', statement: '未压测高并发', impact: '峰值可能延迟', mitigation: '后续补压测', severity: 'medium' }],
      createdAt: '2026-12-31T00:02:00.000Z',
    },
    {
      reportId: 'rep-none', ticketId: 'SA-300', assignmentId: 'asg-n', sessionId: 'sn', state: 'ready', summary: 'clean',
      evidence: [], deliverables: [], unresolved: [],
      residualRiskDeclared: true, residualRisks: [], createdAt: '2026-12-31T00:03:00.000Z',
    },
    {
      reportId: 'rep-legacy', ticketId: 'SA-300', assignmentId: 'asg-l', sessionId: 'sl', state: 'ready', summary: 'old',
      evidence: [], deliverables: [], unresolved: [], createdAt: '2026-12-31T00:01:00.000Z',
    },
  ]
  return {
    ticket,
    assignments: [],
    sessions: [],
    reports,
    eval: { evalId: 'ev-1', ticketId: 'SA-300', assignmentId: 'asg-2', gate: 'PASS', checks: [], summary: 'ok', createdAt: '2026-12-31T00:05:00Z' },
    reviews: [],
    mandates: [],
    approvals: [],
    deliverables: [],
    events: [],
    messages: [],
    notifications: [],
    decisionContext: {
      ticketId: 'SA-300', projectId: 'p', projectRoot: '/p', stage: 'delivery', status: 'REVIEW',
      revision: 4, policyRevision: 1, contextHash: 'a'.repeat(64),
    },
    pendingResidualRisks: pendingRisks,
    ...over,
  }
}

describe('TicketModal residual risk sign-off UI (#300)', () => {
  it('renders pending residual risks in final acceptance and disables PASS by default', () => {
    const store = new SuperagentStore({} as SuperagentApi)
    const detail = makeDetail()
    vi.spyOn(store, 'snapshot').mockReturnValue({ ...store.snapshot(), projectId: 'p', detail })
    const html = renderToStaticMarkup(
      <TicketModal store={store} services={{ openConversation: vi.fn() } as never} ticketId="SA-300" onClose={vi.fn()} />,
    )
    expect(html).toContain('残余风险知情确认')
    expect(html).toContain('R-1')
    expect(html).toContain('未压测高并发')
    expect(html).toContain('R-2')
    expect(html).toContain('尚有 2 条残余风险未表态')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>通过<\/button>/)
  })

  it('tracks per-risk form state: requires all accept to pass, enables rework on reject/escalate, and prunes stale keys', () => {
    const empty: ResidualRiskSelectionMap = {}
    expect(evaluateResidualRiskFormState(pendingRisks, empty)).toMatchObject({
      canPass: false, hasRejection: false, unansweredCount: 2,
    })

    const partial: ResidualRiskSelectionMap = { 'rep-1:R-1': { action: 'accept' } }
    expect(evaluateResidualRiskFormState(pendingRisks, partial)).toMatchObject({
      canPass: false, hasRejection: false, unansweredCount: 1,
    })

    const allAccept: ResidualRiskSelectionMap = {
      'rep-1:R-1': { action: 'accept', note: '已知晓' },
      'rep-2:R-2': { action: 'accept' },
    }
    const okState = evaluateResidualRiskFormState(pendingRisks, allAccept)
    expect(okState).toMatchObject({ canPass: true, hasRejection: false, unansweredCount: 0 })
    expect(okState.decisions).toEqual([
      { riskKey: 'rep-1:R-1', action: 'accept', note: '已知晓' },
      { riskKey: 'rep-2:R-2', action: 'accept' },
    ])

    const escalated: ResidualRiskSelectionMap = {
      'rep-1:R-1': { action: 'accept' },
      'rep-2:R-2': { action: 'escalate-unresolved', note: '必须先验 Linux' },
    }
    const reworkState = evaluateResidualRiskFormState(pendingRisks, escalated)
    expect(reworkState).toMatchObject({ canPass: false, hasRejection: true, unansweredCount: 0 })
    expect(reworkState.synthesizedNote).toContain('[R-2]')
    expect(reworkState.synthesizedNote).toContain('必须先验 Linux')

    const pruned = pruneResidualRiskSelections(
      { 'rep-1:R-1': { action: 'accept' }, 'rep-old:R-OLD': { action: 'reject' } },
      pendingRisks,
    )
    expect(Object.keys(pruned)).toEqual(['rep-1:R-1'])
  })

  it('distinguishes declared risks, explicit empty declaration, and legacy undeclared reports in Evidence view', () => {
    const detail = makeDetail()
    const withRisks = renderToStaticMarkup(<ReportResidualRisks report={detail.reports[0]} />)
    expect(withRisks).toContain('残余风险（1 条，非阻塞）')
    expect(withRisks).toContain('未压测高并发')
    expect(withRisks).toContain('严重度：中')

    const explicitNone = renderToStaticMarkup(<ReportResidualRisks report={detail.reports[1]} />)
    expect(explicitNone).toContain('已明确声明无残余风险')

    const legacy = renderToStaticMarkup(<ReportResidualRisks report={detail.reports[2]} />)
    expect(legacy).toContain('未声明残余风险')
  })
})
