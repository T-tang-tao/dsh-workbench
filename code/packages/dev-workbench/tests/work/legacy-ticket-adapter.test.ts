import { describe, expect, it } from 'vitest'
import { projectLegacyTicketLinks } from '../../src/work/legacy-ticket-adapter.ts'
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

  it('does not infer a Ticket from Project membership alone', () => {
    const unrelated = ticket({ origin: { kind: 'defect', id: 'BUG-9' } })
    expect(projectLegacyTicketLinks(work, [unrelated])).toEqual([])
  })
})
