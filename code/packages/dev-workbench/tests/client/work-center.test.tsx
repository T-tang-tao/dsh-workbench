import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Work, WorkTicketLink } from '../../src/shared/api.js'
import { WorkRow, workListGroups } from '../../src/client/WorkCenter.js'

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

describe('work list group defaults', () => {
  it('groups a draft Work by its actual directly linked paused Ticket without rewriting Work lifecycle', () => {
    const item = work({status:'draft'})
    const link={workId:item.workId,ticketId:'SA-1',projectId:'demo',title:'Real paused task',status:'PAUSED',stage:'requirements',ticketRevision:17,createdAt:item.createdAt,updatedAt:item.updatedAt,matchKind:'work_link',readOnly:true,waitingOn:'human',open:true} as WorkTicketLink
    expect(workListGroups([item],[link]).map(group=>group.label)).toEqual(['待处理'])
    expect(item.status).toBe('draft')
    expect(workListGroups([item],[{...link,ticketId:'old',status:'FAILED',open:false},{...link,ticketId:'new',status:'IN_PROGRESS',waitingOn:'worker',open:true}]).map(group=>group.label)).toEqual(['进行中'])
    const html=renderToStaticMarkup(React.createElement(WorkRow,{work:item,projects:[],busy:false,onOpen:vi.fn(),onArchive:vi.fn(),onRestore:vi.fn(),onDelete:vi.fn(),executionLinks:[link]}))
    expect(html).toContain('任务单：已暂停')
    expect(html).toContain('草稿')
    expect(workListGroups([item],[{...link,matchKind:'shared_origin'}]).map(group=>group.label)).toEqual(['未开始'])
    expect(workListGroups([work({status:'completed'})],[link]).map(group=>group.label)).toEqual(['已结束'])
  })

  it('shows unstarted work when no active groups need attention, without opening finished work', () => {
    expect(workListGroups([work(), work({ status: 'completed' })]).map(({ label, expanded }) => [label, expanded]))
      .toEqual([['未开始', true], ['已结束', false]])
  })

  it('retains unknown future statuses explicitly instead of hiding records or displaying a blank badge', () => {
    const unknown = work({ status: 'future_status' as never })
    expect(workListGroups([unknown]).map(group => group.label)).toEqual(['状态待核实'])
    expect(render(unknown)).toContain('未知状态')
  })

  it('keeps waiting and in-progress work ahead of a folded backlog', () => {
    expect(workListGroups([work(), work({ status: 'in_progress' }), work({ status: 'waiting_human' })]).map(({ label, expanded }) => [label, expanded]))
      .toEqual([['待处理', true], ['进行中', true], ['未开始', false]])
  })
})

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
})
