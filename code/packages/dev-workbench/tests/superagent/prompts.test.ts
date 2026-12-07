import { describe, expect, it } from 'vitest'
import { buildWorkerPrompt, rolePrompt, type WorkerPromptFacts } from '../../src/superagent/host/prompts.ts'
import type { TicketRecord } from '../../src/superagent/host/schema.ts'

const ticket = (over: Partial<TicketRecord> = {}): TicketRecord => ({
  ticketId: 'SA-1', projectId: 'p', projectRoot: '/p', title: 't', goal: 'g', kind: 'analysis',
  sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'analysis',
  stages: [{ name: 'analysis', status: 'RUNNING' }],
  acceptance: [{ acId: 'AC-1', text: 'a', status: 'pending' }],
  plan: [{ id: 's1', title: 'x', stage: 'analysis', agentId: 'agent-product', instruction: 'i' }],
  autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3, dependsOn: [],
  revision: 1, createdBy: 'orchestrator', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', links: [],
  ...over,
})

const facts = (over: Partial<WorkerPromptFacts> = {}): WorkerPromptFacts => ({
  ticket: ticket(),
  agentName: 'Product',
  permission: 'workspace-write',
  instruction: 'i',
  stagePlan: '- [PENDING] x',
  origin: '来源：用户对话',
  imported: '- 无（从当前任务开始）',
  prior: '- 无',
  reviewBlock: '',
  repairBlock: '',
  teamRules: '',
  ...over,
})

describe('worker prompts', () => {
  it('keeps the role text static: no ticket, stage or permission facts', () => {
    const text = rolePrompt()
    expect(text).toContain('专业执行 Agent')
    expect(text).toContain('dsh_superagent_git')
    expect(text).not.toContain('SA-1')
    expect(text).not.toContain('当前阶段')
    expect(text).not.toContain('workspace-write')
    expect(text).not.toContain('分析')
  })

  it('carries the permission fact in the assignment prompt', () => {
    const text = buildWorkerPrompt(facts())
    expect(text).toContain('宿主授予的权限预设：workspace-write。')
    expect(text).toContain('Ticket：SA-1')
  })

  it('keeps engineering evidence guidance in the development stage', () => {
    const text = buildWorkerPrompt(facts({ ticket: ticket({ stage: 'development' }) }))
    expect(text).toContain('仅在已确认计划要求深度审视')
    expect(text).toContain('附可核查的回归证据')
    expect(buildWorkerPrompt(facts())).not.toContain('仅在已确认计划要求深度审视')
  })

  it('reflects a read-only permission without touching the role text', () => {
    expect(buildWorkerPrompt(facts({ permission: 'read-only' }))).toContain('宿主授予的权限预设：read-only。')
    expect(rolePrompt()).not.toContain('read-only')
  })
})
