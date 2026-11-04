import { describe, expect, it } from 'vitest'
import { buildTaskWorkflow, type WorkflowInput } from '../src/host/workflow.ts'
import { contextOf, importedStagesFor, nextActionFor } from '../src/host/context.ts'
import type { TicketView } from '../src/shared/api.ts'
import type { AssignmentRecord, SessionRecord, TicketRecord } from '../src/host/schema.ts'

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
  updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  importedStages: importedStagesFor({ kind: 'requirement', id: 'REQ-1', title: '需求' }),
  ...over,
})

const view = (source: TicketRecord): TicketView => source as unknown as TicketView

const assignment: AssignmentRecord = {
  assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', stage: 'design', instruction: 'i',
  expectedOutput: 'o', status: 'RUNNING', sessionIds: ['s1'], currentSessionId: 's1', attempt: 1,
  createdAt: '2026-11-03T00:00:00.000Z',
}
const session: SessionRecord = {
  sessionId: 's1', assignmentId: 'asg-1', ticketId: 'SA-1', agentId: 'agent-product', preset: 'x',
  status: 'RUNNING', startedAt: '2026-11-03T00:00:00.000Z', metrics: { messages: 12, toolCalls: 7 },
}

function input(source: TicketRecord, over: Partial<WorkflowInput> = {}): WorkflowInput {
  const context = contextOf(source)
  return {
    ticket: source,
    view: view(source),
    context,
    nextAction: nextActionFor(source, context),
    pendingApprovals: 0,
    assignments: [], sessions: [], reports: [], deliverables: [], events: [], agents: [],
    ...over,
  }
}

describe('workflow projection', () => {
  it('renders imported stages as grey nodes before the current stage', () => {
    const flow = buildTaskWorkflow(input(ticket()))
    expect(flow.nodes).toHaveLength(7)
    expect(flow.nodes[1]).toMatchObject({ stage: 'analysis', kind: 'imported', status: 'IMPORTED' })
    expect(flow.nodes[2]).toMatchObject({ stage: 'requirements', kind: 'imported' })
    expect(flow.currentStage).toBe('design')
    expect(flow.flowLabel).toBe('研发流程')
    expect(flow.progress).toMatchObject({ passed: 2, total: 6 })
    expect(flow.nextAction.kind).toBe('start')
  })

  it('accumulates session metrics into the stage node', () => {
    const flow = buildTaskWorkflow(input(ticket(), { assignments: [assignment], sessions: [session] }))
    const design = flow.nodes.find(node => node.stage === 'design')
    expect(design?.metrics).toMatchObject({ messages: 12, toolCalls: 7 })
    expect(design?.sessionId).toBe('s1')
    expect(design?.canOpenSession).toBe(true)
  })

  it('draws a retry self edge and a report edge back to the orchestrator', () => {
    const retried = ticket({ attempt: 2, status: 'BLOCKED', stage: 'design', stages: ticket().stages.map(item => item.name === 'design' ? { ...item, status: 'FAILED' as const } : item) })
    const flow = buildTaskWorkflow(input(retried, { assignments: [{ ...assignment, attempt: 2, status: 'FAILED' }] }))
    expect(flow.edges.some(edge => edge.kind === 'retry' && edge.from === 'stage-design' && edge.to === 'stage-design')).toBe(true)
    expect(flow.edges.some(edge => edge.kind === 'report' && edge.from === 'stage-design' && edge.to === 'orchestrator')).toBe(true)
  })

  it('shows a deliverable only on the stage that produced it', () => {
    const flow = buildTaskWorkflow(input(ticket(), {
      assignments: [assignment],
      sessions: [session],
      deliverables: [{
        deliverableId: 'd1', ticketId: 'SA-1', assignmentId: 'asg-1', name: '方案', kind: 'asset',
        version: 1, createdAt: '2026-11-03T00:00:00.000Z', assetKind: 'proposal', assetId: 'P-1', assetTitle: '方案',
      }],
    }))
    expect(flow.nodes.find(node => node.stage === 'design')?.artifacts.map(item => item.id)).toEqual(['P-1'])
    expect(flow.nodes.find(node => node.stage === 'analysis')?.artifacts).toEqual([])
  })

  it('keeps missing context visible on the board task', () => {
    const bare = ticket({ importedStages: [], links: [], stages: ticket().stages.map(item => item.name === 'requirements' ? { ...item, status: 'PENDING' as const } : item) })
    const flow = buildTaskWorkflow(input(bare))
    expect(flow.context.status).toBe('missing')
    expect(flow.nextAction.kind).toBe('provide-context')
  })
})
