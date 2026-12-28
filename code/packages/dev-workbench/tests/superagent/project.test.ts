import { describe, expect, it } from 'vitest'
import type { TicketView } from '../../src/superagent/shared/api.ts'
import { createProjectService, isTaskOpen, sortTaskCards, toTaskCard } from '../../src/superagent/client/project.ts'

function ticket(id: string, status: TicketView['status'], updatedAt = '2026-01-01T00:00:00Z'): TicketView {
  return {
    ticketId: id, projectId: 'p', projectRoot: '/p', title: `任务 ${id}`, goal: 'g', kind: 'analysis', sourceKind: 'chat',
    status, stage: 'testing', stages: [], acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'o', createdAt: updatedAt,
    updatedAt, links: [], blockedReason: status === 'BLOCKED' ? '等待环境' : undefined,
  }
}

describe('project task cards', () => {
  it('treats every unfinished state as open and terminal states as closed', () => {
    for (const status of ['READY', 'ASSIGNED', 'IN_PROGRESS', 'REVIEW', 'BLOCKED', 'PAUSED'] as const) expect(isTaskOpen({ status })).toBe(true)
    for (const status of ['COMPLETED', 'FAILED', 'CANCELLED', 'CREATED'] as const) expect(isTaskOpen({ status })).toBe(false)
  })

  it('projects only the fields the workbench page needs', () => {
    expect(toTaskCard(ticket('t1', 'BLOCKED'))).toEqual({
      ticketId: 't1', title: '任务 t1', status: 'BLOCKED', stage: 'testing',
      updatedAt: '2026-01-01T00:00:00Z', blockedReason: '等待环境', open: true,
      statusLabel: '阻塞', stageLabel: '测试', taskTypeLabel: '问题分析',
      source: { kind: 'chat', label: '主控会话', id: '', title: '' },
      artifacts: [],
    })
  })

  it('sorts open tasks first, then by newest update', () => {
    const cards = sortTaskCards([
      toTaskCard(ticket('done', 'COMPLETED', '2026-01-03T00:00:00Z')),
      toTaskCard(ticket('old', 'IN_PROGRESS', '2026-01-01T00:00:00Z')),
      toTaskCard(ticket('new', 'READY', '2026-01-02T00:00:00Z')),
    ])
    expect(cards.map(card => card.ticketId)).toEqual(['new', 'old', 'done'])
  })

  it('keeps authoritative ticket status in the cockpit workflow projection', async () => {
    const service = createProjectService({ workflow: async () => ({ ok: true, value: { project:{id:'p'},tasks: [{ ticket: { ...ticket('paused', 'PAUSED'), waitingOn: 'human',links:[{kind:'work',id:'W'}],revision:7 }, pendingApprovals: 0,nextAction:{kind:'resume',label:'恢复'} }] } }) } as never, {} as never, {} as never)
    expect(await service.workflow('p')).toMatchObject([{ ticketId: 'paused', status: 'PAUSED', waitingOn: 'human',revision:7,workIds:['W'],nextAction:{kind:'resume'} }])
  })

  it('rejects cross-project workflow snapshots before projecting attention',async()=>{
    const service=createProjectService({workflow:async()=>({ok:true,value:{project:{id:'Q'},tasks:[]}})} as never,{} as never,{} as never)
    await expect(service.workflow('p')).rejects.toThrow('项目不匹配')
  })

  it('loads cards through the read-only API and surfaces failures', async () => {
    const service = createProjectService(
      { tickets: async () => ({ ok: true, value: [ticket('t1', 'READY'), ticket('t2', 'COMPLETED')] }) } as never,
      {} as never,
      {} as never,
    )
    expect((await service.list('p')).map(card => card.ticketId)).toEqual(['t1', 't2'])

    const failing = createProjectService(
      { tickets: async () => ({ ok: false, error: { code: 'E', message: '读取失败' } }) } as never,
      {} as never,
      {} as never,
    )
    await expect(failing.list('p')).rejects.toThrow('读取失败')
  })
})
