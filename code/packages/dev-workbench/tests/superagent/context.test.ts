import { describe, expect, it } from 'vitest'
import {
  attachNeedsRefresh, contextOf, importedStagesFor, mergeImportedStages, nextActionFor, stageAfterImported,
} from '../../src/superagent/host/context.ts'
import type { WorkbenchAsset } from '../../src/superagent/host/workbench.ts'
import type { TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'requirement',
  sourceKind: 'workbench', status: 'READY', stage: 'design',
  stages: [
    { name: 'analysis', status: 'PASSED' },
    { name: 'requirements', status: 'PASSED' },
    { name: 'design', status: 'READY' },
    { name: 'development', status: 'PENDING' },
    { name: 'testing', status: 'PENDING' },
    { name: 'delivery', status: 'PENDING' },
  ],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }], plan: [],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z',
  updatedAt: '2026-11-03T00:00:00.000Z', links: [], importedStages: [], ...over,
})

const assets = (updatedAt = '2026-11-03T00:00:00.000Z'): WorkbenchAsset => ({
  requirements: [{
    requirementId: 'REQ-1', title: '需求', moduleId: 'm', status: 'active',
    description: '正文', acceptanceCriteria: [{ id: 'AC-1', text: 'a' }], updatedAt,
  }],
  proposals: [],
  runs: [],
})

describe('context', () => {
  it('imports the stages already covered by the origin', () => {
    expect(importedStagesFor({ kind: 'requirement', id: 'R', title: '需求' }).map(item => item.stage))
      .toEqual(['analysis', 'requirements'])
    expect(importedStagesFor({ kind: 'proposal', id: 'P', title: '方案' }).map(item => item.stage))
      .toEqual(['analysis', 'requirements', 'design'])
  })

  it('merges imports per stage and starts after the imported prefix', () => {
    const merged = mergeImportedStages(
      importedStagesFor({ kind: 'requirement', id: 'R', title: '需求' }),
      importedStagesFor({ kind: 'proposal', id: 'P', title: '方案' }),
    )
    expect(merged.map(item => item.stage)).toEqual(['analysis', 'requirements', 'design'])
    expect(stageAfterImported(ticket({ importedStages: merged }))).toBe('development')
  })

  it('is complete when the design stage has a requirement origin', () => {
    const view = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求', updatedAt: '2026-11-03T00:00:00.000Z' } }), assets())
    expect(view.status).toBe('complete')
    expect(view.canContinue).toBe(true)
  })

  it('is missing when the design stage has no requirement context', () => {
    const view = contextOf(ticket({ stages: ticket().stages.map(item => item.name === 'requirements' ? { ...item, status: 'PENDING' as const } : item) }))
    expect(view.status).toBe('missing')
    expect(view.missing).toContain('需求上下文')
    expect(view.canContinue).toBe(false)
  })

  it('marks a changed source snapshot as stale', () => {
    const view = contextOf(
      ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求', updatedAt: '2026-11-02T00:00:00.000Z' } }),
      assets('2026-11-03T00:00:00.000Z'),
    )
    expect(view.status).toBe('stale')
    expect(view.canContinue).toBe(false)
  })

  it('turns missing context into a repair action instead of a dead end', () => {
    const blocked = ticket({ status: 'BLOCKED', stages: ticket().stages.map(item => item.name === 'requirements' ? { ...item, status: 'PENDING' as const } : item) })
    const view = contextOf(blocked)
    expect(nextActionFor(blocked, view)).toMatchObject({
      kind: 'provide-context', label: '补充上下文并继续',
    })
  })

  it('offers start, approve and review from the right states', () => {
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求' } }), assets())
    expect(nextActionFor(ticket(), complete).kind).toBe('start')
    expect(nextActionFor(ticket({ status: 'BLOCKED' }), complete, { pendingApprovals: 1 }).kind).toBe('approve')
    expect(nextActionFor(ticket({ status: 'REVIEW' }), complete, { gate: 'PASS' }).kind).toBe('review')
    // 有专属工作类型的任务，验收动作以类型为主宾，不再读成「验收分析」。
    expect(
      nextActionFor(ticket({ status: 'REVIEW', kind: 'test-design', stage: 'testing' }), complete, { gate: 'PASS' })
        .label,
    ).toBe('验收测试设计')
    // 跨阶段类型（需求）仍按当前阶段称呼。
    expect(
      nextActionFor(ticket({ status: 'REVIEW', kind: 'requirement', stage: 'design' }), complete, { gate: 'PASS' })
        .label,
    ).toBe('验收方案')
  })

  it('shows a non-dispatching wait action for an already queued execution', () => {
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求' } }), assets())
    const queued = ticket({ queuedAt: '2026-11-03T00:05:00.000Z' })
    expect(nextActionFor(queued, complete)).toMatchObject({ kind: 'wait', label: '等待执行槽位' })
    expect(nextActionFor(ticket(), complete).kind).toBe('start')
  })
  it('asks the user to start a manual review instead of dispatching it automatically', () => {
    const pendingReview = ticket({
      status: 'READY',
      stage: 'development',
      stages: ticket().stages.map(item => item.name === 'development' ? { ...item, status: 'READY' as const } : item),
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING' },
      ],
    })
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求' } }), assets())

    expect(nextActionFor(pendingReview, complete, { reviewMode: 'manual' })).toMatchObject({
      kind: 'start-review',
      targetKind: 'code',
      label: '启动代码独立审核',
    })
  })

  it('shows a queued independent review as waiting for a worker instead of actionable acceptance', () => {
    const queuedReview = ticket({
      status: 'REVIEW',
      stage: 'development',
      queuedAt: '2026-11-03T00:05:00.000Z',
      reviewDispatchRequestedAt: '2026-11-03T00:05:00.000Z',
      stages: ticket().stages.map(item => item.name === 'development'
        ? { ...item, status: 'REVIEW' as const }
        : item),
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING' },
      ],
    })
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求' } }), assets())

    expect(nextActionFor(queuedReview, complete, {
      gate: 'PASS',
      reviewMode: 'automatic',
    })).toMatchObject({
      kind: 'wait',
      targetKind: 'code',
      label: '代码独立审核已排队',
    })
  })

  it.each([['analysis', 'requirement', 'agent-requirement-reviewer'], ['delivery', 'integration', 'agent-code-reviewer']] as const)('uses the explicit %s review target %s for ready and queued actions', (stage, reviewTarget, agentId) => {
    const pending = ticket({ status: 'READY', stage, plan: [{ id: 'review', title: 'Review', stage, role: 'review', agentId, instruction: 'Review', status: 'PENDING', reviewTarget }] })
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: 'requirement' } }), assets())
    expect(nextActionFor(pending, complete, { reviewMode: 'manual' })).toMatchObject({ kind: 'start-review', targetKind: reviewTarget })
    expect(nextActionFor({ ...pending, status: 'REVIEW', queuedAt: '2026-11-03T00:05:00.000Z' }, complete, { gate: 'PASS', reviewMode: 'manual' })).toMatchObject({ kind: 'wait', targetKind: reviewTarget })
  })

  it('maps a paused ticket to the resume action, not the continue action', () => {
    const complete = contextOf(ticket({ origin: { kind: 'requirement', id: 'REQ-1', title: '需求' } }), assets())
    const action = nextActionFor(ticket({ status: 'PAUSED' }), complete)
    // 恢复必须走 resumeTicket；continue 只接受 READY，会把「恢复任务」变成必然失败的按钮。
    expect(action).toMatchObject({ kind: 'resume', label: '恢复任务' })
  })
  it('imports an explicit development delivery stage for text context (F15)', () => {
    const stages = importedStagesFor({ kind: 'text', id: 't1', title: '开发交付说明' }, '2026-11-17T00:00:00.000Z', 'development')
    expect(stages.map(item => item.stage)).toContain('development')
    const view = contextOf(ticket({ stage: 'testing', importedStages: stages }))
    expect(view.requirements.find(item => item.stage === 'development')?.provided).toBe(true)
  })
  it('asks for a snapshot refresh when attach resolved missing but the origin is stale (F16)', () => {
    const stages = [...importedStagesFor({ kind: 'proposal', id: 'P-1', title: '方案' }, '2026-11-17T00:00:00.000Z'), ...importedStagesFor({ kind: 'text', id: 't1', title: '开发交付说明' }, '2026-11-17T00:00:00.000Z', 'development')]
    const origin = { kind: 'requirement' as const, id: 'REQ-1', title: '需求', updatedAt: '2026-11-03T00:00:00.000Z' }
    const view = contextOf(ticket({ stage: 'testing', origin, importedStages: stages }), assets('2026-11-17T00:00:00.000Z'))
    expect(view.missing).toEqual([])
    expect(view.stale.length).toBeGreaterThan(0)
    expect(attachNeedsRefresh(view)).toBe(true)
  })
})


describe('development review handoff', () => {
  const pendingReview = ticket({ status: 'REVIEW', stage: 'development', plan: [
    { id: 'build', title: 'Implement', stage: 'development', role: 'execute', agentId: 'dev', instruction: 'Implement', status: 'PASSED' },
    { id: 'review', title: 'Review', stage: 'development', role: 'review', agentId: 'reviewer', instruction: 'Review', status: 'PENDING' },
  ] })
  it('offers independent review, not development acceptance, when set to manual', () => {
    const action = nextActionFor(pendingReview, contextOf(pendingReview), { gate: 'PASS', reviewMode: 'manual' })
    expect(action).toMatchObject({ kind: 'start-review', targetKind: 'code' })
  })
  it('does not offer acceptance when automatic independent review has not run', () => {
    const action = nextActionFor(pendingReview, contextOf(pendingReview), { gate: 'PASS', reviewMode: 'automatic' })
    expect(action).toMatchObject({ kind: 'wait', targetKind: 'code' })
  })
})
