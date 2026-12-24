import { describe, expect, it } from 'vitest'
import { projectLegacyTicketLinks } from '../../src/work/legacy-ticket-adapter.ts'
import { projectLegacyPlans } from '../../src/work/legacy-plan-adapter.ts'
import { workSchema } from '../../src/work/model.ts'
import type { LegacyTicketSnapshot } from '../../src/shared/ports.ts'

const workId = '00000000-0000-4000-8000-000000000001'
const work = workSchema.parse({
  workId,
  title: 'Continue requirement work',
  goal: 'Implement requirement REQ-001',
  description: '',
  status: 'draft',
  priority: 'normal',
  origin: { kind: 'project_asset', sourceType: 'requirement', sourceId: 'REQ-001', sourceRevision: '4' },
  projectLinks: [{
    linkId: '00000000-0000-4000-8000-000000000002',
    workId,
    projectId: 'project-alpha',
    relationType: 'source',
    isPrimary: false,
    linkedAt: '2026-11-18T00:00:00.000Z',
    linkedBy: 'user',
    revision: 1,
  }],
  createdBy: 'user',
  createdAt: '2026-11-18T00:00:00.000Z',
  updatedAt: '2026-11-18T00:00:00.000Z',
  revision: 1,
  labels: [],
})

const ticket = (overrides: Partial<LegacyTicketSnapshot> = {}): LegacyTicketSnapshot => ({
  ticketId: 'ticket-001',
  projectId: 'project-alpha',
  title: 'Legacy requirement execution',
  status: 'IN_PROGRESS',
  stage: 'development',
  revision: 7,
  createdAt: '2026-11-17T00:00:00.000Z',
  updatedAt: '2026-11-18T01:00:00.000Z',
  origin: { kind: 'requirement', id: 'REQ-001', revision: '4' },
  links: [],
  plan: [],
  stages: [],
  acceptance: [],
  ...overrides,
})

describe('legacy Ticket read-only projection', () => {
  it('matches only an exact shared source within a linked Project', () => {
    const links = projectLegacyTicketLinks(work, [
      ticket(),
      ticket({ ticketId: 'ticket-other-project', projectId: 'project-beta' }),
      ticket({ ticketId: 'ticket-other-source', origin: { kind: 'requirement', id: 'REQ-002' } }),
      ticket({ ticketId: 'ticket-title-only', origin: undefined, links: [] }),
    ])
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({
      workId,
      ticketId: 'ticket-001',
      projectId: 'project-alpha',
      ticketRevision: 7,
      matchKind: 'shared_origin',
      readOnly: true,
    })
  })

  it('matches a Ticket explicitly named as the Work source', () => {
    const ticketWork = workSchema.parse({
      ...work,
      origin: { kind: 'legacy_ticket', sourceType: 'ticket', sourceId: 'ticket-001', sourceRevision: '7' },
    })
    expect(projectLegacyTicketLinks(ticketWork, [ticket()])[0]).toMatchObject({
      ticketId: 'ticket-001',
      matchKind: 'ticket_source',
      readOnly: true,
    })
  })

  it('matches an explicit work link carried by the Ticket', () => {
    const linked = ticket({ links: [{ kind: 'work', id: work.workId, title: '继续处理需求' }] })
    expect(projectLegacyTicketLinks(work, [linked])[0]).toMatchObject({
      ticketId: 'ticket-001',
      matchKind: 'work_link',
      readOnly: true,
    })
  })

  it('matches an explicit work link on a Work with no Project link', () => {
    const noProjectWork = workSchema.parse({
      ...work,
      origin: { kind: 'work-home', entry: 'home' },
      projectLinks: [],
    })
    const linked = ticket({ projectId: 'project-any', links: [{ kind: 'work', id: noProjectWork.workId, title: '继续处理需求' }] })
    expect(projectLegacyTicketLinks(noProjectWork, [linked])[0]).toMatchObject({
      ticketId: 'ticket-001',
      projectId: 'project-any',
      matchKind: 'work_link',
      readOnly: true,
    })
  })

  it('carries waitingOn and open when the snapshot reports them', () => {
    const linked = ticket({
      status: 'REVIEW',
      waitingOn: 'review',
      open: true,
      links: [{ kind: 'work', id: work.workId, title: '继续处理需求' }],
    })
    expect(projectLegacyTicketLinks(work, [linked])[0]).toMatchObject({
      status: 'REVIEW',
      waitingOn: 'review',
      open: true,
    })
  })

  it('does not infer a Ticket from Project membership alone', () => {
    const unrelated = ticket({ origin: { kind: 'defect', id: 'BUG-9' } })
    expect(projectLegacyTicketLinks(work, [unrelated])).toEqual([])
  })
})


describe('legacy Ticket Plan / Step projection', () => {
  it('maps legacy plan steps, stage state and acceptance as an immutable versioned snapshot', () => {
    const legacy = ticket({
      plan: [{
        id: 'step-build',
        title: 'Implement feature',
        stage: 'development',
        agentId: 'developer',
        instruction: 'Implement the approved design',
        role: 'execute',
        reviewTarget: 'code',
        status: 'RUNNING',
        dependsOn: ['step-design'],
      }],
      stages: [
        { name: 'design', status: 'PASSED', assignmentId: 'assignment-design' },
        { name: 'development', status: 'RUNNING', assignmentId: 'assignment-build' },
      ],
      acceptance: [{ acId: 'AC-1', text: 'Feature works', status: 'pending' }],
      activeStepId: 'step-build',
      activeAssignmentId: 'assignment-build',
    })
    const projection = projectLegacyPlans(work, [legacy])
    expect(projection).toHaveLength(1)
    expect(projection[0]).toMatchObject({
      legacyPlanId: 'legacy-plan:ticket-001',
      ticketId: 'ticket-001',
      ticketRevision: 7,
      readOnly: true,
      steps: [{
        legacyStepId: 'step-build',
        order: 1,
        title: 'Implement feature',
        stage: 'development',
        role: 'execute',
        reviewTarget: 'code',
        status: 'RUNNING',
        dependsOn: ['step-design'],
      }],
      stages: [
        { name: 'design', status: 'PASSED', assignmentId: 'assignment-design' },
        { name: 'development', status: 'RUNNING', assignmentId: 'assignment-build' },
      ],
      acceptance: [{ acId: 'AC-1', text: 'Feature works', status: 'pending' }],
      activeStepId: 'step-build',
      activeAssignmentId: 'assignment-build',
    })
    expect(legacy.plan[0].dependsOn).toEqual(['step-design'])
  })

  it('preserves explicit Work links separately from shared-origin reference plans', () => {
    const result=projectLegacyPlans(work, [ticket(),ticket({ticketId:'direct',links:[{kind:'work',id:workId,title:'Work'}]})])
    expect(result.map(p=>({id:p.ticketId,match:p.matchKind}))).toEqual([{id:'direct',match:'work_link'},{id:'ticket-001',match:'shared_origin'}])
  })

  it('does not project plans from unrelated Tickets in the same Project', () => {
    expect(projectLegacyPlans(work, [ticket({ origin: { kind: 'defect', id: 'BUG-9' } })])).toEqual([])
  })
})
