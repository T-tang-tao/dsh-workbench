import { describe, expect, it } from 'vitest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { createAgentCenterService, mapLimit } from '../../src/superagent/client/agentCenter.ts'
import type { SuperagentApi } from '../../src/superagent/client/store.ts'
import type { SuperagentServices } from '../../src/superagent/client/session.ts'
import type { SuperagentStore } from '../../src/superagent/client/store.ts'
import type { BoardView, ProjectWorkflow, TicketDetailView, TicketView, ProjectOption } from '../../src/superagent/shared/api.ts'

const ok = <T>(value: T): RemoteResult<T> => ({ ok: true, value } as RemoteResult<T>)
const fail = <T>(message: string): RemoteResult<T> => ({ ok: false, error: { code: 'REMOTE_ERROR', message } } as RemoteResult<T>)

const projects: ProjectOption[] = Array.from({ length: 5 }, (_, index) => ({ id: `p${index + 1}`, name: `项目${index + 1}`, projectRoot: `H:/p${index + 1}` }))

const board = (projectId: string): BoardView => ({
  project: { id: projectId, name: projectId, projectRoot: `H:/${projectId}` },
  autonomy: 'confirm',
  tickets: [],
  stats: { total: 0, running: 0, queued: 0, review: 0, blocked: 0, paused: 0, completed: 0, attention: 0 },
  health: { workers: 0, maxWorkers: 1, queue: 0, effectsPending: 0, effectsFailed: 0 },
  orchestratorSessionId: `sa-orchestrator-${projectId}`,
  revision: 1,
  updatedAt: '2026-11-24T10:00:00+08:00',
  tasks: [],
})

const workflow = (projectId: string): ProjectWorkflow => ({
  project: { id: projectId, name: projectId, projectRoot: `H:/${projectId}` },
  tasks: [],
  autonomy: 'confirm',
  orchestratorSessionId: `sa-orchestrator-${projectId}`,
  revision: 1,
  updatedAt: '2026-11-24T10:00:00+08:00',
})

const detail = (ticketId: string): TicketDetailView => ({
  ticket: { ticketId, title: ticketId } as TicketDetailView['ticket'],
  assignments: [], sessions: [], reports: [], reviews: [], mandates: [], approvals: [], deliverables: [],
  events: [], messages: [], notifications: [],
})

const ticketView = (ticketId: string): TicketView => ({ ticketId } as TicketView)

function api(overrides: Partial<SuperagentApi> = {}): SuperagentApi {
  const base = {
    workspace: async () => ok({ workspaceRoot: 'H:/', projects, maxConcurrentWorkers: 1, capabilities: {}, agents: [] } as never),
    team: async () => ok({ agents: [], capabilities: {}, maxConcurrentWorkers: 1 } as never),
    board: async (projectId: string) => ok(board(projectId)),
    workflow: async (projectId: string) => ok(workflow(projectId)),
    ticket: async (ticketId: string) => ok(detail(ticketId)),
    runCenter: async (projectId: string) => ok({ project: projects[0], runs: [], summary: {} } as never),
    startTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    continueTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    pauseTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    resumeTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    cancelTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    retryTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    startReview: async (ticketId: string) => ok(detail(ticketId)),
    decideTicket: async (ticketId: string) => ok(ticketView(ticketId)),
    decideApproval: async () => ok(detail('t1')),
    projectPolicy: async () => ok({} as never),
    setProjectPolicy: async (projectId: string) => ok(board(projectId)),
    promptVersions: async () => ok({} as never),
    savePrompts: async () => ok({} as never),
    getCapabilityCatalog: async () => ok([]),
  } as unknown as SuperagentApi
  return { ...base, ...overrides }
}

const store = { snapshot: () => ({ projectId: '' }), loadPolicy: async () => undefined } as unknown as SuperagentStore
const services = {} as SuperagentServices

describe('Agent Center service', () => {
  it('maps work with a bounded concurrency and preserves result order', async () => {
    let active = 0
    let maxSeen = 0
    const result = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async value => {
      active += 1
      maxSeen = Math.max(maxSeen, active)
      await new Promise(resolve => setTimeout(resolve, 2))
      active -= 1
      return value * 2
    })
    expect(result).toEqual([2, 4, 6, 8, 10, 12, 14])
    expect(maxSeen).toBeLessThanOrEqual(3)
  })

  it('isolates a failed project board without failing the whole overview', async () => {
    const service = createAgentCenterService(api({
      board: async projectId => projectId === 'p2' ? fail('看板不可读') : ok(board(projectId)),
    }), store, services)
    const rows = await service.boards()
    expect(rows).toHaveLength(5)
    expect(rows.find(row => row.project.id === 'p1')?.board).toBeDefined()
    expect(rows.find(row => row.project.id === 'p2')?.error).toContain('看板不可读')
    expect(rows.find(row => row.project.id === 'p2')?.board).toBeUndefined()
  })

  it('reads the Agent 团队 snapshot without loading workbench projects/assets', async () => {
    let workspaceCalls = 0
    const service = createAgentCenterService(api({
      workspace: async () => { workspaceCalls += 1; throw new Error('workspace 不应被读取') },
      team: async () => ok({ agents: [], capabilities: { projectWorkerLimit: false }, maxConcurrentWorkers: 1 } as never),
    }), store, services)
    const team = await service.team()
    expect(team.maxConcurrentWorkers).toBe(1)
    expect(workspaceCalls).toBe(0)
  })

  it('asks the overview for summary boards so tasks are not transferred for every project', async () => {
    const flags: (boolean | undefined)[] = []
    const service = createAgentCenterService(api({
      board: async (projectId, summary) => { flags.push(summary); return ok({ ...board(projectId), tasks: summary ? undefined : [] }) },
    }), store, services)
    await service.boards()
    expect(flags).toHaveLength(5)
    expect(flags.every(flag => flag === true)).toBe(true)
  })

  it('unwraps read methods and rejects with the Host message', async () => {
    const service = createAgentCenterService(api({
      ticket: async () => fail('Ticket 已归档'),
      workflow: async projectId => ok(workflow(projectId)),
      board: async projectId => ok(board(projectId)),
    }), store, services)
    await expect(service.ticket('t1')).rejects.toThrow('Ticket 已归档')
    expect((await service.workflow('p1')).project.id).toBe('p1')
    expect((await service.board('p3')).project.id).toBe('p3')
  })
})

describe('Agent Center service action forwarding', () => {
  const calls: string[] = []
  const decisionContext = { ticketId: 't1', projectId: 'p1', projectRoot: 'H:/p1', status: 'REVIEW',
    stage: 'testing', revision: 7, policyRevision: 1, contextHash: 'c'.repeat(64) } as const
  const review = { ...detail('t1'), ticket: { ...ticketView('t1'), ...decisionContext }, decisionContext }
  const service = createAgentCenterService(api({
    startTicket: async (ticketId: string) => { calls.push(`start:${ticketId}`); return ok(ticketView(ticketId)) },
    pauseTicket: async (ticketId: string) => { calls.push(`pause:${ticketId}`); return ok(ticketView(ticketId)) },
    retryTicket: async (ticketId: string, mode: string) => { calls.push(`retry:${ticketId}:${mode}`); return ok(ticketView(ticketId)) },
    startReview: async (ticketId: string, targetKind: string) => { calls.push(`review:${ticketId}:${targetKind}`); return ok(detail(ticketId)) },
    decideTicketV2: async input => {
      calls.push(`decide:${input.ticketId}:${input.decision}:${input.note}`)
      return ok({
        ticket: { ...review.ticket, revision: 8 },
        receipt: { decidedBy: 'owner', ...review.decisionContext, ...input, revisionBefore: 7, resultRevision: 8,
          stageBefore: 'testing', resultStage: 'testing', resultStatus: 'REVIEW', decidedAt: '2026-12-28T00:00:00Z' },
      })
    },
    decideApprovalV2: async (ticketId, approvalId, approve, scope) => {
      calls.push(`approve:${approvalId}:${approve}:${scope}:${ticketId}`)
      return ok(detail('t1'))
    },
  }), store, services)

  it('forwards every human action to the existing Remote without supplying a decision identity', async () => {
    await service.action('t1', 'pause')
    await service.action('t1', 'start')
    await service.retry('t1', 'reassign')
    await service.startReview('t1', 'code')
    await service.decide(review, 'NEEDS_REVIEW', '缺证据')
    await service.approve('t1', 'AP-1', true, 'session')
    expect(calls).toEqual([
      'pause:t1',
      'start:t1',
      'retry:t1:reassign',
      'review:t1:code',
      'decide:t1:NEEDS_REVIEW:缺证据',
      'approve:AP-1:true:session:t1',
    ])
  })
})
