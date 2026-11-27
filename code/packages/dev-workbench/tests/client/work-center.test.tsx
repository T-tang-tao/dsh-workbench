import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Work } from '../../src/shared/api.js'
import { WorkRow } from '../../src/client/WorkCenter.js'
import { WorkCreateRequestIdentity, submitWorkCenterCreate } from '../../src/client/work-create.js'
import type { WorkbenchRemote } from '../../src/client/api.js'

const work = (patch: Partial<Work> = {}): Work => ({
  workId: '00000000-0000-4000-8000-000000000001',
  title: '验证工作任务列表',
  goal: '验证工作任务列表',
  description: '',
  status: 'draft',
  priority: 'normal',
  origin: { kind: 'work-home', entry: 'home' },
  projectLinks: [],
  projectLinkHistory: [],
  plans: [],
  steps: [],
  planDecisions: [],
  runs: [],
  artifacts: [],
  artifactDecisions: [],
  artifactPromotions: [],
  createdBy: 'user',
  createdAt: '2026-11-23T10:00:00.000Z',
  updatedAt: '2026-11-23T10:00:00.000Z',
  revision: 1,
  statusHistory: [],
  labels: [],
  ...patch,
} as Work)

const render = (item: Work, projects: { id: string; name?: string }[] = []) => renderToStaticMarkup(
  React.createElement(WorkRow, {
    work: item,
    projects,
    busy: false,
    onOpen: vi.fn(),
    onArchive: vi.fn(),
    onRestore: vi.fn(),
    onDelete: vi.fn(),
  }),
)

describe('WorkRow', () => {
  it('renders a left-aligned row without repeating the goal as the title', () => {
    const html = render(work())
    expect(html).toContain('验证工作任务列表')
    expect(html).toContain('草稿')
    expect(html).not.toContain('普通优先级')
    expect(html).not.toContain('twb-work-row-goal')
    expect(html).toContain('未关联项目')
    expect(html).toContain('打开工作任务：验证工作任务列表')
  })

  it('uses project names and hides the priority badge for normal priority', () => {
    const html = render(work({ projectLinks: [{ linkId: 'link-1', workId: '00000000-0000-4000-8000-000000000001', projectId: 'dev-workbench', relationType: 'primary', isPrimary: true, linkedAt: '2026-11-23T10:00:00.000Z', linkedBy: 'user', revision: 1 }] }), [{ id: 'dev-workbench', name: '开发工作台' }])
    expect(html).toContain('关联项目：开发工作台')
    expect(html).not.toContain('普通优先级')
  })

  it('keeps archive and delete in the row overflow menu and blocks delete with evidence', () => {
    const html = render(work({ plans: [{ planId: 'p', workId: 'w', version: 1, status: 'draft', goalSnapshot: 'g', nonGoals: [], acceptanceCriteria: ['a'], changeHistory: [], revision: 1 } as Work['plans'][number]] }))
    expect(html).toContain('归档')
    expect(html).toContain('删除')
    expect(html).toContain('只能归档')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*删除<\/button>/s)
  })

  it('shows the archived badge and restore action instead of archive', () => {
    const html = render(work({ archivedAt: '2026-11-23T11:00:00.000Z', archivedBy: 'user' }))
    expect(html).toContain('已归档')
    expect(html).toContain('恢复')
    expect(html).not.toContain('>归档<')
  })

describe('WorkCenter create submission idempotency', () => {
  const payload = {
    title: '订单服务重构',
    goal: '完成订单服务重构并验证兼容性',
    description: '保持对旧接口的兼容',
    priority: 'high' as const,
  }

  it('reuses the same request key when the server committed but the first response was lost', async () => {
    const identity = new WorkCreateRequestIdentity(() => 'stable-request-key')
    const calls: Parameters<WorkbenchRemote['createWork']>[0][] = []
    const records = new Map<string, Work>()
    let loseFirstResponse = true
    const createWork = vi.fn(async (request: Parameters<WorkbenchRemote['createWork']>[0]) => {
      calls.push(request)
      let record = records.get(request.idempotencyKey)
      const replayed = Boolean(record)
      if (!record) {
        record = work({ title: request.title, goal: request.goal, description: request.description ?? '' })
        records.set(request.idempotencyKey, record)
      }
      // Simulate: durable server write succeeded, but the transport failed before the client got the reply.
      if (loseFirstResponse) {
        loseFirstResponse = false
        throw new Error('Network request timed out after server commit')
      }
      return { ok: true as const, value: { work: record, replayed } }
    })
    const api = { createWork } as unknown as Pick<WorkbenchRemote, 'createWork'>

    await expect(submitWorkCenterCreate(api, identity, payload)).rejects.toThrow('Network request timed out')
    const replay = await submitWorkCenterCreate(api, identity, payload)

    expect(replay.replayed).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0].idempotencyKey).toBe(calls[1].idempotencyKey)
    expect(records.size).toBe(1)
  })

  it('creates a new request identity when the payload changes and clears it after success', async () => {
    let sequence = 0
    const identity = new WorkCreateRequestIdentity(() => `work-center-test-${++sequence}`)
    const calls: Parameters<WorkbenchRemote['createWork']>[0][] = []
    const createWork = vi.fn(async (request: Parameters<WorkbenchRemote['createWork']>[0]) => {
      calls.push(request)
      return {
        ok: true as const,
        value: { work: work({ title: request.title, goal: request.goal }), replayed: false },
      }
    })
    const api = { createWork } as unknown as Pick<WorkbenchRemote, 'createWork'>

    await submitWorkCenterCreate(api, identity, payload)
    await submitWorkCenterCreate(api, identity, { ...payload, goal: '改为重构并迁移全部调用方' })
    expect(calls[0].idempotencyKey).not.toBe(calls[1].idempotencyKey)

    identity.reset()
    await submitWorkCenterCreate(api, identity, payload)
    expect(calls[2].idempotencyKey).not.toBe(calls[0].idempotencyKey)
  })

  it('normalizes whitespace and omitted optional description before matching retry intent', async () => {
    let sequence = 0
    const identity = new WorkCreateRequestIdentity(() => `normalized-${++sequence}`)
    const api = {
      createWork: vi.fn(async (request: Parameters<WorkbenchRemote['createWork']>[0]) => ({
        ok: true as const,
        value: { work: work({ title: request.title, goal: request.goal }), replayed: false },
      })),
    } as unknown as Pick<WorkbenchRemote, 'createWork'>

    await submitWorkCenterCreate(api, identity, { ...payload, title: '  订单服务重构  ', description: '   ' })
    await submitWorkCenterCreate(api, identity, { ...payload, title: '订单服务重构', description: undefined })
    expect(api.createWork).toHaveBeenCalledTimes(2)
    const requests = (api.createWork as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[0] as { idempotencyKey: string })
    expect(requests[0].idempotencyKey).toBe(requests[1].idempotencyKey)
  })
})

})
