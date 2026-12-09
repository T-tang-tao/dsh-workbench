import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TicketDetailView } from '../../src/superagent/shared/api.js'
import { TicketExecutionEvidence } from '../../src/client/modules/agentCenter/drawer/TicketExecutionEvidence.js'

describe('Ticket execution evidence', () => {
  it('joins by ticket, assignment and session without importing evidence from other tickets', () => {
    const detail = {
      ticket: { ticketId: 'ticket-a', projectId: 'project-a' },
      sessions: [
        { ticketId: 'ticket-a', assignmentId: 'a1', sessionId: 's1', agentId: 'agent-test-developer', preset: 'test-developer',
          startedAt: '2026-12-10', toolEvidence: [{ callSeq: 3, resultSeq: 4, tool: 'dsh_superagent_test_asset', outcome: 'returned' }],
          testAssetWrites: [{ kind: 'script', revision: 'a'.repeat(64) }] },
        { ticketId: 'ticket-b', assignmentId: 'a1', sessionId: 'secret-session' },
      ],
      assignments: [{ ticketId: 'ticket-a', assignmentId: 'a1' }],
      reports: [
        { ticketId: 'ticket-a', assignmentId: 'a1', sessionId: 's1', reportId: 'visible-report' },
        { ticketId: 'ticket-a', assignmentId: 'a1', sessionId: 's2', reportId: 'unrelated-report' },
      ],
      reviews: [],
      deliverables: [
        { ticketId: 'ticket-a', assignmentId: 'a1', deliverableId: 'safe-deliverable', version: 2 },
        { ticketId: 'ticket-b', assignmentId: 'a1', deliverableId: 'foreign-deliverable', version: 2 },
      ],
    } as unknown as TicketDetailView
    const html = renderToStaticMarkup(React.createElement(TicketExecutionEvidence, { detail }))
    expect(html).toContain('dsh_superagent_test_asset')
    expect(html).toContain('测试资产已保存')
    expect(html).toContain('safe-deliverable')
    expect(html).toContain('visible-report')
    expect(html).toContain('Skill 实际加载未上报')
    expect(html).not.toMatch(/secret-session|unrelated-report|foreign-deliverable/)
  })
})
