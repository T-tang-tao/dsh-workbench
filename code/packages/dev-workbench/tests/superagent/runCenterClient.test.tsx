import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RunCenter } from '../../src/superagent/client/RunCenter.tsx'
import { SuperagentStore, type SuperagentApi } from '../../src/superagent/client/store.ts'
import type { EventView, RunCenterRunView, GlobalWorkerSlots } from '../../src/superagent/shared/api.ts'

vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  }
})

function renderRunCenter(events: EventView[], runs: RunCenterRunView[] = [], globalSlots?: GlobalWorkerSlots) {
  const store = new SuperagentStore({} as SuperagentApi)
  const runCenter = {
    project: { id: 'p', name: '项目', projectRoot: '/p' },
    runs, globalSlots,
    events,
    summary: { total: 0, queued: 0, active: 0, attention: 0, terminal: 0, leasedResources: 0 },
    revision: 1,
    updatedAt: '2026-12-09T00:00:00Z',
  }
  const snapshot = { ...store.snapshot(), projectId: 'p', runCenter }
  vi.spyOn(store, 'snapshot').mockReturnValue(snapshot)
  return renderToStaticMarkup(<RunCenter store={store} onOpenRecord={vi.fn()} onClose={vi.fn()} />)
}

describe('standalone Run Center project event history', () => {
  it('exposes every returned event type and indicates that earlier events are available on another page', () => {
    const events = Array.from({ length: 51 }, (_, index): EventView => ({
      eventId: `event-${index}`,
      ticketId: 'task',
      at: '2026-12-09T00:00:00Z',
      type: index === 50 ? 'only-in-history' : 'active-event',
      message: `[event ${index + 1}]`,
    }))
    const html = renderRunCenter(events)
    expect(html).toContain('事件类型')
    expect(html).toContain('<option value="only-in-history">only-in-history</option>')
    expect(html).toContain('第 1–50 条，共 51 条')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>上一页<\/button>/)
    expect(html).toMatch(/<button[^>]*>下一页<\/button>/)
    expect(html).toContain('[event 50]')
    expect(html).not.toContain('[event 51]')
  })

  it('reports an empty project without event paging controls', () => {
    const html = renderRunCenter([])
    expect(html).toContain('尚无项目事件')
    expect(html).not.toContain('下一页')
  })
})


it('keeps historical assignment controls read-only on the standalone Run Center', () => {
  const html = renderRunCenter([], [{current: false, runId: 'old', ticketId: 'T-1', projectId: 'p', title: 'Historical run', stage: 'analysis', ticketStatus: 'PAUSED', assignmentId: 'old', assignmentStatus: 'ENDED', assignmentEndReason: 'INTERRUPTED', events: [], diagnostics: [], actions: {canCancel: true, canResume: true, canRetry: true}}])
  expect(html).toContain('被中断')
  expect(html).toContain('历史执行')
  expect(html).not.toContain('已暂停')
  expect(html).not.toContain('新会话重试')
  expect(html).not.toContain('>恢复</button>')
})

it('shows the exact cross-project stop blocker even when this project is merely queued', () => {
  const html=renderRunCenter([],[],{occupied:1,active:0,limit:1,blockers:[{key:'session:s-old',projectId:'other-project',ticketId:'SA-OLD',title:'Old task',assignmentId:'a-old',sessionId:'s-old',blockingCode:'CROSS_EPOCH_RUNTIME_UNKNOWN',canRetryStop:true}]})
  expect(html).toContain('全局 Worker 槽位')
  expect(html).toContain('other-project')
  expect(html).toContain('SA-OLD')
  expect(html).toContain('s-old')
  expect(html).toContain('跨重启停止未确认')
  expect(html).not.toContain('强制释放')
})
