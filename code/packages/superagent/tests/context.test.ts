import { describe, expect, it } from 'vitest'
import {
  contextOf, importedStagesFor, mergeImportedStages, nextActionFor, stageAfterImported,
} from '../src/host/context.ts'
import type { WorkbenchAsset } from '../src/host/workbench.ts'
import type { TicketRecord } from '../src/host/schema.ts'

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
})
