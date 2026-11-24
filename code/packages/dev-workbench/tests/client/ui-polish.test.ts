import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { RequirementChange } from '../../src/shared/api.js'
import type { AgentContext, AgentServices } from '../../src/client/agent.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import { WorkbenchStore } from '../../src/client/store.js'
import { changeSummary } from '../../src/client/modules/ProjectLifecycle.js'
import { AgentTask } from '../../src/client/modules/AgentTask.js'
import { intentDraft } from '../../src/client/modules/Home.js'

const change = (patch: Partial<RequirementChange>): RequirementChange => ({ date: '2026-11-23', requirementId: 'REQ-1', actor: 'agent:dsh', action: 'created', from: '', to: 'draft', summary: '', source: '', ...patch })

describe('最近变更摘要', () => {
  it('来源状态为空时不渲染空箭头，动作与状态都翻成中文', () => {
    expect(changeSummary(change({ action: 'created', from: '', to: 'draft' }))).toBe('创建 → 草稿')
  })
  it('有来源状态时保留完整迁移链', () => {
    expect(changeSummary(change({ action: 'activated', from: 'draft', to: 'active' }))).toBe('启用 · 草稿 → 基线')
  })
  it('未知枚举原样回显，不吞掉台账事实', () => {
    expect(changeSummary(change({ action: 'renamed', from: '', to: '' }))).toBe('renamed')
  })
})

describe('问题转需求弹窗', () => {
  it('展示问题编号与标题，并把描述标成问题描述', () => {
    const context = {
      workspaceRoot: 'C:/workspace', projectId: 'demo', projectPath: 'C:/workspace/demo', env: '',
      objective: '问题转需求', expected: [], feedbackId: 'FB-20261123-001', handoffMode: 'task',
      title: '最近变更多条记录粘成一行', intent: '复现步骤：项目概览滚动到最近变更，字段之间没有间距。',
    } as AgentContext
    const html = renderToStaticMarkup(React.createElement(AgentTask, { context, services: {} as AgentServices, onClose: () => {}, onAccepted: () => {} }))
    expect(html).toContain('问题 FB-20261123-001 · 最近变更多条记录粘成一行')
    expect(html).toContain('问题描述')
  })
})

describe('瞬态提示', () => {
  it('可以主动关闭，清空后不再渲染', () => {
    const store = new WorkbenchStore({} as WorkbenchRemote)
    store.notify('问题已登记。')
    expect(store.getSnapshot().notice).toBe('问题已登记。')
    store.dismissNotice()
    expect(store.getSnapshot().notice).toBe('')
  })
})

describe('首页意图卡', () => {
  it('把意图标题变成可继续输入的带冒号前缀', () => {
    expect(intentDraft('修 Bug')).toBe('修 Bug：')
    expect(intentDraft('想法调研成需求').endsWith('：')).toBe(true)
  })
})
