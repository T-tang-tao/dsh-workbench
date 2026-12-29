import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ModuleProps } from '../../src/client/ui.js'
import { openAllWorks, openWorkDetail } from '../../src/client/modules/Home.js'
import { WORK_LIST_TARGET, resolveWorkCenterOpenTarget } from '../../src/client/workCenterPrefs.js'
import { WorkEntry } from '../../src/client/modules/WorkEntry.js'
import { openProjectArtifact } from '../../src/client/modules/ProjectWork.js'

function props(projectId = ''): ModuleProps {
  const store = {
    api: { listWorks: vi.fn(async () => []) },
    getSnapshot: () => ({ tasks: [] }),
    loadTasks: vi.fn(),
    setViewFilter: vi.fn(),
    viewFilter: () => ({ query: '', module: '', status: '', priority: '' }),
    notify: vi.fn(),
    fail: vi.fn(),
    openAgentCenter: vi.fn(),
  }
  const state = {
    filters: { projectId, env: '' },
    workspace: { projects: [{ id: 'project-a', name: 'Project A' }, { id: 'project-b', name: 'Project B' }] },
    tasks: [],
  }
  const services = {
    superagentWorkControl: { open: vi.fn(async () => undefined) },
    superagentProject: { list: vi.fn(async () => []), open: vi.fn(async () => undefined) },
  }
  return {
    store: store as unknown as ModuleProps['store'],
    state: state as unknown as ModuleProps['state'],
    navigate: vi.fn() as unknown as ModuleProps['navigate'],
    onAgent: vi.fn(),
    services: services as unknown as ModuleProps['services'],
  }
}

describe('WorkEntry 单一工作入口', () => {
  it('未关联项目时仍渲染唯一的正式 Work 创建入口', () => {
    const html = renderToStaticMarkup(React.createElement(WorkEntry, props()))
    expect((html.match(/data-home-goal/g) ?? []).length).toBe(1)
    expect((html.match(/twb-home-intent-grid/g) ?? []).length).toBe(1)
    expect(html).toContain('不关联项目')
    expect(html).toContain('项目是可选上下文')
    expect(html).not.toContain('准备 Agent 任务')
    expect(html).not.toContain('去项目总览')
  })

  it('选择项目后展示对应 Ticket 面板，但不渲染第二套工作创建器', () => {
    const html = renderToStaticMarkup(React.createElement(WorkEntry, props('project-a')))
    expect(html).toContain('Project A · 任务单')
    expect((html.match(/data-home-goal/g) ?? []).length).toBe(1)
    expect((html.match(/twb-home-intent-grid/g) ?? []).length).toBe(1)
    expect(html).not.toContain('twb-entry-cards')
    expect(html).toContain('刷新任务单')
  })
})

describe('Home 工作详情导航', () => {
  it('先写入精确 Work ID，再导航到 WorkCenter', () => {
    const p = props()
    const navigate = vi.fn()
    openWorkDetail(p.store, navigate, 'work-42')
    const store = p.store as unknown as { setViewFilter: ReturnType<typeof vi.fn> }
    expect(store.setViewFilter).toHaveBeenCalledWith('work-center', { query: 'work-42' })
    expect(navigate).toHaveBeenCalledWith('work-center')
    expect(store.setViewFilter.mock.invocationCallOrder[0]).toBeLessThan(navigate.mock.invocationCallOrder[0])
  })

  it('查看全部时清除上次选中的 Work ID', () => {
    const p = props()
    const navigate = vi.fn()
    openAllWorks(p.store, navigate)
    const store = p.store as unknown as { setViewFilter: ReturnType<typeof vi.fn> }
    expect(store.setViewFilter).toHaveBeenCalledWith('work-center', { query: WORK_LIST_TARGET, module: '' })
    expect(resolveWorkCenterOpenTarget(WORK_LIST_TARGET, 'previous-work')).toBe('')
    expect(navigate).toHaveBeenCalledWith('work-center')
  })
})


describe('ProjectWork 成果导航', () => {
  it('切换到 Ticket 所属项目后再打开对应专业资产', async () => {
    const store = {
      selectProject: vi.fn(async () => undefined),
      getSnapshot: vi.fn(() => ({
        filters: { projectId: 'project-b' },
        project: { project: { id: 'project-b' } },
      })),
      setViewFilter: vi.fn(),
    }
    const navigate = vi.fn()
    const opened = await openProjectArtifact(
      store as unknown as Pick<ModuleProps['store'], 'selectProject' | 'getSnapshot' | 'setViewFilter'>,
      navigate,
      'project-b',
      'requirements',
      'REQ-B-1',
    )
    expect(opened).toBe(true)
    expect(store.selectProject).toHaveBeenCalledWith('project-b')
    expect(store.setViewFilter).toHaveBeenCalledWith('requirements', { query: 'REQ-B-1' })
    expect(navigate).toHaveBeenCalledWith('requirements')
    expect(store.selectProject.mock.invocationCallOrder[0]).toBeLessThan(store.setViewFilter.mock.invocationCallOrder[0])
    expect(store.setViewFilter.mock.invocationCallOrder[0]).toBeLessThan(navigate.mock.invocationCallOrder[0])
  })

  it('项目切换未成功时不跳转到错误项目的专业页面', async () => {
    const store = {
      selectProject: vi.fn(async () => undefined),
      getSnapshot: vi.fn(() => ({
        filters: { projectId: 'project-a' },
        project: { project: { id: 'project-a' } },
      })),
      setViewFilter: vi.fn(),
    }
    const navigate = vi.fn()
    const opened = await openProjectArtifact(
      store as unknown as Pick<ModuleProps['store'], 'selectProject' | 'getSnapshot' | 'setViewFilter'>,
      navigate,
      'project-b',
      'requirements',
      'REQ-B-1',
    )
    expect(opened).toBe(false)
    expect(store.setViewFilter).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
})

it('keeps the goal and explicit actions in focus while secondary work history stays collapsed', () => {
  const html=renderToStaticMarkup(React.createElement(WorkEntry,props()))
  expect(html).toMatch(/<textarea[^>]*data-home-goal[^>]*aria-label="工作目标"/)
  expect(html).toContain('交给主控安排')
  expect(html).toContain('仅创建工作任务')
  expect(html).toMatch(/<details class="twb-card twb-home-secondary">/)
  expect(html.indexOf('工作目标')).toBeLessThan(html.indexOf('工作记录与进度'))
  expect(html).not.toContain('<details class="twb-card twb-home-secondary" open')
})
