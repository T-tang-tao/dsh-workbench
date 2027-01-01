import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  PolicyDialog, TeamRuntimeSummary, isPolicyDirty, nextPolicyDraft, nextQuickAutonomy, policySaveNotice,
  policySavePayload, shouldClosePolicy,
} from '../../src/superagent/client/BoardPanel.tsx'
import { ctaLabelForKind } from '../../src/superagent/client/labels.ts'
import type {
  AgentView, BoardView, ProjectPolicy, WorkspaceCapabilities,
} from '../../src/superagent/shared/api.ts'

const policy: ProjectPolicy = {
  autonomy: 'confirm',
  requirementReviewMode: 'automatic',
  codeReviewMode: 'automatic',
  autoTesting: true,
  autoRetry: true,
  autoCommit: true,
  autoPush: false,
  autoMerge: false,
  requireRequirementConfirmation: true,
  requireFinalAcceptance: true,
  maxAttempts: 3,
  maxReviewRetries: 2,
  maxTestRetries: 2,
  timeoutMinutes: 120,
  revision: 7,
}

const capabilities: WorkspaceCapabilities = {
  roleModelOverride: false,
  orchestratorModelInheritance: false,
  autoPush: false,
  autoMerge: false,
  projectWorkerLimit: false,
}

const agents: AgentView[] = [
  {
    agentId: 'agent-developer', name: '开发 Agent', description: '实现代码', domain: 'development',
    tags: ['development'], preset: 'development-engineer', assignable: true, enabled: true, runtimeStatus: 'busy',
  },
  {
    agentId: 'agent-requirement-reviewer', name: '需求审核 Agent', description: '独立审核需求', domain: 'review',
    tags: ['review'], preset: 'requirement-reviewer', assignable: true, enabled: true, runtimeStatus: 'available',
  },
  {
    agentId: 'agent-code-reviewer', name: '代码审核 Agent', description: '独立审核代码', domain: 'review',
    tags: ['review'], preset: 'code-reviewer', assignable: true, enabled: true, runtimeStatus: 'available',
  },
]

const health: NonNullable<BoardView['health']> = {
  workers: 1, maxWorkers: 1, queue: 2, effectsPending: 0, effectsFailed: 0,
}

describe('team runtime settings view model', () => {
  it('keeps quick switching to auto and confirm instead of changing manual mode', () => {
    expect(nextQuickAutonomy('auto')).toBe('confirm')
    expect(nextQuickAutonomy('confirm')).toBe('auto')
    expect(nextQuickAutonomy('manual')).toBeUndefined()
  })

  it('uses the loaded revision and only submits changed editable fields', () => {
    const draft = { ...policy, codeReviewMode: 'manual' as const, revision: 99 }

    expect(policySavePayload(draft, policy)).toEqual({
      patch: { codeReviewMode: 'manual' },
      expectedRevision: 7,
    })
  })

  it('distinguishes independent review, stage acceptance and final acceptance CTAs', () => {
    expect(ctaLabelForKind('start-review')).toBe('启动独立审核')
    expect(ctaLabelForKind('review')).toBe('查看阶段验收')
    expect(ctaLabelForKind('approve')).toBe('最终验收')
  })

  it('detects no-op drafts before enabling save or prompting on close', () => {
    expect(isPolicyDirty(policy, policy)).toBe(false)
    expect(isPolicyDirty({ ...policy, timeoutMinutes: 121 }, policy)).toBe(true)
    expect(shouldClosePolicy(true, () => false)).toBe(false)
    expect(shouldClosePolicy(true, () => true)).toBe(true)
    expect(shouldClosePolicy(false, () => false)).toBe(true)
  })

  it('keeps an unsaved draft when polling refreshes the policy', () => {
    const edited = { ...policy, timeoutMinutes: 240 }
    const next = { ...policy, revision: 8, queuePosition: undefined } as ProjectPolicy

    expect(nextPolicyDraft(edited, policy, next)).toBe(edited)
    expect(nextPolicyDraft(policy, policy, next)).toBe(next)
  })

  it('accepts a 24-hour timeout but rejects values outside the host range', () => {
    const markup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy,
      loading: false,
      loadError: undefined,
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))

    expect(markup).toContain('max="1440"')
    expect(markup).toContain('团队运行摘要')
    expect(markup).toContain('开发 Agent')
    expect(markup).toContain('development-engineer')
    expect(markup).toContain('模型覆盖未接入')
    expect(markup).toContain('自动推送未接入')
    expect(markup).toContain('自动合并未接入')
    expect(markup).toContain('需求独立审核')
    expect(markup).toContain('代码独立审核')
    expect(markup).toContain('agent-requirement-reviewer · requirement-reviewer · read-only')
    expect(markup).toContain('agent-code-reviewer · code-reviewer · read-only')
    expect(markup).toContain('已绑定 · 需求审核 Agent')
    expect(markup).toContain('已绑定 · 代码审核 Agent')
    expect(markup).not.toContain('未绑定 · 请启用固定 Reviewer')
    expect(markup).toContain('自动派发')
    expect(markup).toContain('人工启动')
    expect(markup).toContain('审核节点始终保留')
    expect(markup).not.toContain('关闭后不创建对应 Reviewer 会话')
  })

  it('shows when a fixed reviewer is missing from the host runtime', () => {
    const markup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy,
      loading: false,
      loadError: undefined,
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents: agents.filter(agent => agent.agentId !== 'agent-code-reviewer'),
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))

    expect(markup).toContain('已绑定 · 需求审核 Agent')
    expect(markup).toContain('未绑定 · 请启用固定 Reviewer')
    expect(markup).toContain('代码审核：自动派发（不可用）')
    expect(markup).toContain('代码独立审核自动派发当前不可生效')
    expect(markup).toContain('请先启用固定 Reviewer 或改为人工启动，再保存设置')
    expect(markup).toContain('存在不可生效配置，保存已阻止')
  })

  it('blocks saving while policy loading or load failed, and offers a retry', () => {
    const loadingMarkup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy: undefined,
      loading: true,
      loadError: undefined,
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))
    const errorMarkup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy: undefined,
      loading: false,
      loadError: '读取项目策略失败',
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))

    expect(loadingMarkup).toContain('正在读取项目策略')
    expect(loadingMarkup).toContain('disabled')
    expect(errorMarkup).toContain('读取项目策略失败')
    expect(errorMarkup).toContain('重新读取')
    expect(errorMarkup).toContain('disabled')
  })

  it('separates the five runtime decision groups and does not expose unimplemented controls', () => {
    const markup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy,
      loading: false,
      loadError: undefined,
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))

    for (const title of ['推进与审核', '模型路由', '运行上限', '并发与写入隔离', '代码交付权限']) {
      expect(markup).toContain(title)
    }
    expect(markup).toContain('模型路由尚未接入')
    expect(markup).toContain('当前唯一硬限制是全局并发上限 1')
    expect(markup).toContain('项目级并发配额、同项目写锁与工作树隔离均未接入')
    expect(markup).not.toContain('projectMaxWorkers')
    expect(markup).not.toContain('<select')
  })

  it('reports saved revision and the exact activation boundary without closing the editor', () => {
    expect(policySaveNotice({ ok: true, revision: 8 })).toBe(
      '已保存 revision 8；后续派发与自动推进读取新策略，运行中的会话不会中途切换模型或权限。',
    )
    expect(policySaveNotice({ ok: true })).toBe(
      '策略已保存；后续派发与自动推进读取新策略，运行中的会话不会中途切换模型或权限。',
    )
  })

  it('shows real workers, queue and truthful write-isolation boundaries', () => {
    const markup = renderToStaticMarkup(React.createElement(TeamRuntimeSummary, {
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      requirementReviewMode: 'automatic',
      codeReviewMode: 'manual',
    }))

    expect(markup).toContain('团队运行摘要')
    expect(markup).toContain('执行中 1 / 1')
    expect(markup).toContain('队列 2')
    expect(markup).toContain('同项目写入未隔离')
    expect(markup).toContain('当前仅全局并发上限 1 生效')
    expect(markup).toContain('工作树隔离未启用')
    expect(markup).toContain('3 名成员')
    expect(markup).toContain('需求审核：自动派发')
    expect(markup).toContain('代码审核：人工启动')
  })

  it('supports reviewerDistinctModel policy toggle without breaking legacy policy fixtures (#301)', () => {
    expect(isPolicyDirty(policy, policy)).toBe(false)
    expect(policySavePayload({ ...policy, reviewerDistinctModel: true }, policy)).toEqual({
      patch: { reviewerDistinctModel: true },
      expectedRevision: 7,
    })
    const markup = renderToStaticMarkup(React.createElement(PolicyDialog, {
      policy: { ...policy, reviewerDistinctModel: true },
      loading: false,
      loadError: undefined,
      capabilities,
      maxConcurrentWorkers: 1,
      health,
      agents,
      onReload: () => undefined,
      onSave: async () => ({ ok: true }),
      onClose: () => undefined,
    }))
    expect(markup).toContain('审核与执行模型去同源')
  })
})
