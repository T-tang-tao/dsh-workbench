import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TicketDetailView } from '../../src/superagent/shared/api.js'
import { TicketArtifactsTab } from '../../src/client/modules/agentCenter/drawer/TicketArtifactsTab.js'
import { TicketExecutionEvidence } from '../../src/client/modules/agentCenter/drawer/TicketExecutionEvidence.js'

describe('Ticket execution evidence', () => {
  it('redacts report and evidence paths for display while preserving ledger and relative locators', () => {
    const report = { ticketId:'t', assignmentId:'a', sessionId:'s', reportId:'r', state:'blocked', summary:String.raw`failure at D:\private\local.txt`, unresolved:[String.raw`C:\Users\private\test.txt`], humanAction:'token=secret123', receiptError:'read /home/private/foo', evidence:[{acId:'AC1',kind:'file',locator:'docs/requirements.yaml:12',note:String.raw`absolute D:\private\source.txt`}] }
    const detail = {ticket:{ticketId:'t',projectId:'p'},sessions:[],assignments:[],reports:[report],reviews:[],deliverables:[]} as unknown as TicketDetailView
    const html = renderToStaticMarkup(React.createElement(TicketArtifactsTab,{detail}))
    expect(html).not.toMatch(/private|secret123/)
    expect(html).toContain('[REDACTED_PATH]')
    expect(html).toContain('docs/requirements.yaml:12')
    expect(report.summary).toContain('private')
  })

  it('shows immutable prompt provenance without conflating it with Skill loading', () => {
    const trace = { pack: 'worker', packVersion: 5, pluginVersion: '0.1.7-rc.3', composedHash: 'a'.repeat(64), teamRules: { revision: 7, hash: 'b'.repeat(64) }, fragments: [{ id: 'worker-policy', version: 2, hash: 'c'.repeat(64) }] }
    const detail = {ticket: {ticketId:'t',projectId:'p'},sessions:[{ticketId:'t',assignmentId:'a',sessionId:'s',agentId:'agent',preset:'preset',startedAt:'2026-12-24',promptTrace:trace},{ticketId:'t',assignmentId:'a',sessionId:'old',agentId:'agent',preset:'preset',startedAt:'2026-12-23',promptTrace:{...trace,teamRules:undefined}},{ticketId:'t',assignmentId:'a',sessionId:'pre-model',agentId:'agent',preset:'preset',startedAt:'2026-12-22'}],assignments:[],reports:[],reviews:[],deliverables:[]} as unknown as TicketDetailView
    const html = renderToStaticMarkup(React.createElement(TicketExecutionEvidence,{detail}))
    expect(html).toContain('0.1.7-rc.3')
    expect(html).toContain('团队规则')
    expect(html).toContain('v7')
    expect(html).toContain('b'.repeat(64))
    expect(html).toContain('c'.repeat(64))
    expect(html).toContain('团队规则版本未上报')
    expect(html).toContain('Prompt 派发版本未上报')
    expect(html).toContain('Skill 实际加载未上报')
  })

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
