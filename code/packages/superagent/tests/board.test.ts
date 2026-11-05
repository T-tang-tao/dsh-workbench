import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { boardStats, stageProgress } from '../src/host/board.ts'
import type { NextAction, TaskWorkflow, TicketView } from '../src/shared/api.ts'
import { TaskActions } from '../src/client/BoardPanel.tsx'

function ticket(id: string, status: TicketView['status'], stages: TicketView['stages']): TicketView {
  return {
    ticketId: id, projectId: 'p', projectRoot: '/p', title: id, goal: 'g', kind: 'analysis', sourceKind: 'chat',
    status, stage: 'analysis', stages, acceptance: [], plan: [], autonomy: 'confirm', priority: 'P2', mode: 'async',
    attempt: 0, maxAttempts: 3, dependsOn: [], revision: 1, createdBy: 'o', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', links: [],
  }
}

describe('board metrics', () => {
  it('counts tickets by state without averaging across tickets', () => {
    const tickets = [
      ticket('a', 'IN_PROGRESS', [{ name: 'analysis', status: 'PASSED' }, { name: 'development', status: 'RUNNING' }]),
      ticket('b', 'REVIEW', [{ name: 'analysis', status: 'PASSED' }]),
      ticket('c', 'BLOCKED', [{ name: 'analysis', status: 'READY' }]),
      ticket('d', 'COMPLETED', [{ name: 'analysis', status: 'PASSED' }]),
    ]
    expect(boardStats(tickets)).toEqual({
      total: 4, running: 1, queued: 0, review: 1, blocked: 1, paused: 0, completed: 1, attention: 2,
    })
  })

  it('counts queued tickets separately from blocked ones', () => {
    const tickets = [
      { ...ticket('a', 'READY', []), queuedAt: '2026-01-01T00:00:00Z' },
      ticket('b', 'PAUSED', []),
    ]
    expect(boardStats(tickets)).toMatchObject({ queued: 1, blocked: 0, paused: 1, attention: 1 })
  })

  it('reports per-ticket progress and never divides by zero', () => {
    expect(stageProgress(ticket('a', 'READY', [{ name: 'analysis', status: 'PASSED' }, { name: 'design', status: 'READY' }])))
      .toEqual({ passed: 1, total: 2, percent: 50 })
    expect(stageProgress(ticket('b', 'READY', [])).percent).toBe(0)
  })
})

function workflow(status: TicketView['status'], next: NextAction): TaskWorkflow {
  return {
    ticket: { ...ticket('SA-1', status, []), blockedReason: status === 'BLOCKED' ? '缺少上下文' : undefined },
    nodes: [],
    edges: [],
    currentStage: 'analysis',
    currentStageLabel: '分析',
    flowLabel: '分析流程',
    nextAction: next,
    context: { status: 'complete', importedStages: [], requirements: [], missing: [], stale: [], canContinue: true },
    progress: { passed: 0, total: 6, percent: 0 },
    pendingApprovals: 0,
    updatedAt: '2026-01-01T00:00:00Z',
  }
}

describe('task actions bar', () => {
  it('renders the next step, buttons and detail inside one bar', () => {
    const markup = renderToStaticMarkup(React.createElement(TaskActions, {
      task: workflow('BLOCKED', { kind: 'retry', label: '重试需求', detail: '审核两次没过，需要人工介入' }),
      act: () => undefined,
      onProvide: () => undefined,
      onOpenConversation: () => undefined,
      onOpenRecord: () => undefined,
    }))
    expect(markup).toContain('下一步')
    expect(markup).toContain('重试需求')
    expect(markup).toContain('审核两次没过，需要人工介入')
    expect(markup).toContain('补充上下文')
    expect(markup).toContain('看执行会话')
    expect(markup).toContain('完整记录')
    expect(markup).toContain('sa-trace-actions')
    expect(markup).not.toContain('class="sa-next"')
  })

  it('disables the primary button while waiting', () => {
    const markup = renderToStaticMarkup(React.createElement(TaskActions, {
      task: workflow('IN_PROGRESS', { kind: 'wait', label: '等待 Agent 执行', detail: '等主控汇报' }),
      act: () => undefined,
      onProvide: () => undefined,
      onOpenConversation: () => undefined,
      onOpenRecord: () => undefined,
    }))
    expect(markup).toContain('disabled')
    expect(markup).not.toContain('补充上下文')
  })

  it('keeps the action bar inside the collaboration section instead of a standalone card', () => {
    const source = readFileSync(new URL('../src/client/BoardPanel.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('className={`sa-next')
    expect(source).toContain('<TaskActions')
  })
})
