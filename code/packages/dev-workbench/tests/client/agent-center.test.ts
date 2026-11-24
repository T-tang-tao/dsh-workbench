import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CapabilityCatalogView } from '../../src/client/modules/CapabilityCenter.js'
import { PolicyEditor } from '../../src/superagent/client/PolicyEditor.js'
import { TeamPromptEditor } from '../../src/superagent/client/TeamPromptEditor.js'
import {
  EMPTY_CAPABILITY_FILTER, assignableOf, capabilityBucket, capabilityOwners, capabilityTypes, conventionRows,
  filterCapabilities, groupCapabilities, ownerLabel, promptHistoryRows, promptLengthError, promptSavePlan,
  promptSectionRows, reviewerBindings, summarizeCapabilities, teamCounts, typeLabel,
} from '../../src/client/agentCenter.js'
import type {
  AgentView, CapabilityView, ProjectConventions, ProjectPolicy, PromptStateView, WorkspaceCapabilities,
} from '../../src/shared/api.js'

function capability(patch: Partial<CapabilityView> & Pick<CapabilityView, 'capabilityId'>): CapabilityView {
  return {
    name: patch.capabilityId,
    type: 'tool',
    description: '工具能力',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    supportedTasks: ['workbench'],
    requiredPermissions: ['workbench:tool'],
    supportedScopes: ['workspace', 'project'],
    concurrencyClass: 'tool',
    availability: 'available',
    health: 'healthy',
    version: '1',
    owner: 'test-workbench',
    ...patch,
  }
}

const agentCapability = capability({
  capabilityId: 'agent:agent-product', name: '产品/需求 Agent', type: 'agent', owner: 'superagent',
  requiredPermissions: ['session:create'], supportedTasks: ['requirements', 'analysis'],
})
const degradedTool = capability({ capabilityId: 'tool:lint', name: '需求机检', health: 'degraded' })
const unknownTool = capability({ capabilityId: 'tool:probe', name: '探活', availability: 'unknown', health: 'unknown' })
const engine = capability({ capabilityId: 'engine:pytest', name: 'pytest', type: 'test_engine', owner: 'python-runtime', health: 'unhealthy' })

const catalog = [agentCapability, degradedTool, unknownTool, engine]

const agents: AgentView[] = [
  { agentId: 'agent-product', name: '产品/需求 Agent', description: '', domain: 'product', tags: ['requirements'], preset: 'requirement-engineer', assignable: true, enabled: true, runtimeStatus: 'available' },
  { agentId: 'agent-requirement-reviewer', name: '需求审核 Agent', description: '', domain: 'review', tags: ['review'], preset: 'requirement-reviewer', assignable: true, enabled: true, runtimeStatus: 'busy' },
  { agentId: 'agent-code-reviewer', name: '代码审核 Agent', description: '', domain: 'review', tags: ['review'], preset: 'code-reviewer', assignable: false, enabled: true, runtimeStatus: 'unknown' },
]

const policy: ProjectPolicy = {
  autonomy: 'confirm', requirementReviewMode: 'automatic', codeReviewMode: 'automatic',
  autoTesting: true, autoRetry: true, autoCommit: true, autoPush: false, autoMerge: false,
  requireRequirementConfirmation: true, requireFinalAcceptance: false,
  maxAttempts: 3, maxReviewRetries: 2, maxTestRetries: 1, timeoutMinutes: 60, revision: 3,
}

const capabilities: WorkspaceCapabilities = {
  roleModelOverride: false, orchestratorModelInheritance: false, autoPush: false, autoMerge: false, projectWorkerLimit: false,
}

const prompts: PromptStateView = {
  current: { revision: 4, source: 'panel', createdAt: '2026-11-20T10:00:00+08:00', sections: { communication: '一句话说明', ticketScope: '', delivery: '给证据' } },
  history: [
    { revision: 4, source: 'panel', createdAt: '2026-11-20T10:00:00+08:00', sections: { communication: '一句话说明', ticketScope: '', delivery: '给证据' } },
    { revision: 2, source: 'tool', createdAt: '2026-11-18T09:00:00+08:00', sections: { communication: '旧', ticketScope: '', delivery: '' } },
    { revision: 3, source: 'panel', createdAt: '2026-11-19T09:00:00+08:00', sections: { communication: '中', ticketScope: '', delivery: '' } },
  ],
  defaultChanged: { changed: true },
}

describe('capability catalog projection', () => {
  it('buckets are exclusive and sum to the total', () => {
    const buckets = summarizeCapabilities(catalog)
    expect(buckets.total).toBe(4)
    expect(buckets.available + buckets.attention + buckets.unknown).toBe(buckets.total)
    // 不可用/降级/不健康优先：degraded 与 unhealthy 只计一次
    expect(buckets.attention).toBe(2)
    expect(buckets.unknown).toBe(1)
    expect(buckets.available).toBe(1)
  })

  it('keeps the fixed group order and counts, dropping empty groups', () => {
    const groups = groupCapabilities(catalog)
    expect(groups.map(group => group.key)).toEqual(['agent', 'tool', 'test_engine'])
    expect(groups.map(group => group.items.length)).toEqual([1, 2, 1])
  })

  it('filters by query, type, availability, health and owner with AND semantics', () => {
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, query: '产品' })).toHaveLength(1)
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, query: '暗淡' })).toHaveLength(0)
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, type: 'test_engine' })).toHaveLength(1)
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, availability: 'unknown' })).toHaveLength(1)
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, health: 'degraded' })).toHaveLength(1)
    expect(filterCapabilities(catalog, { ...EMPTY_CAPABILITY_FILTER, owner: 'superagent', type: 'tool' })).toHaveLength(0)
    expect(filterCapabilities(catalog, EMPTY_CAPABILITY_FILTER)).toHaveLength(4)
  })

  it('exposes distinct types, owners and labels for unknown values', () => {
    expect(capabilityTypes(catalog)).toEqual(['agent', 'test_engine', 'tool'])
    expect(capabilityOwners(catalog)).toEqual(['python-runtime', 'superagent', 'test-workbench'])
    expect(typeLabel('git_executor')).toBe('Git 执行器')
    expect(typeLabel('future_kind')).toBe('future_kind')
    expect(ownerLabel('superagent')).toBe('SuperAgent')
    expect(ownerLabel('future-owner')).toBe('future-owner')
    expect(assignableOf(agentCapability)).toBe(true)
    expect(assignableOf(degradedTool)).toBeUndefined()
    expect(capabilityBucket(degradedTool)).toBe('attention')
  })
})

describe('team and conventions projection', () => {
  it('counts members and binds reviewers by agent + preset + enabled + assignable', () => {
    expect(teamCounts(agents)).toEqual({ members: 3, assignable: 2, busy: 1 })
    const bindings = reviewerBindings(agents)
    expect(bindings.map(item => item.bound)).toEqual([true, false])
    expect(bindings[0].name).toBe('需求审核 Agent')
  })

  it('shows conventions per file and keeps 未检查 distinct from 齐备', () => {
    const conventions: ProjectConventions = { ok: false, checked: ['README.md', 'AGENTS.md', '产品文档.md'], present: ['README.md'], missing: ['AGENTS.md', '产品文档.md'] }
    expect(conventionRows(conventions)).toEqual([
      { path: 'README.md', present: true },
      { path: 'AGENTS.md', present: false },
      { path: '产品文档.md', present: false },
    ])
    expect(conventionRows(undefined)).toBeUndefined()
  })

  it('renders prompt sections, history order and length guard', () => {
    expect(promptSectionRows(prompts.current.sections).map(row => row.text)).toEqual(['一句话说明', '', '给证据'])
    expect(promptHistoryRows(prompts).map(row => row.revision)).toEqual([4, 3, 2])
    const plan = promptSavePlan({ ...prompts.current.sections, communication: '改' }, prompts)
    expect(plan.dirty).toBe(true)
    expect(plan.input.baseRevision).toBe(4)
    expect(plan.input.source).toBe('panel')
    expect(promptSavePlan({ ...prompts.current.sections }, prompts).dirty).toBe(false)
    expect(promptLengthError({ communication: 'x'.repeat(4001), ticketScope: '', delivery: '' })).toContain('4000')
    expect(promptLengthError({ communication: '', ticketScope: '', delivery: '' })).toBeUndefined()
  })
})

describe('capability catalog view states', () => {
  const render = (state: Parameters<typeof CapabilityCatalogView>[0]['state']) => renderToStaticMarkup(React.createElement(CapabilityCatalogView, {
    state,
    filter: EMPTY_CAPABILITY_FILTER,
    onFilter: () => {},
    onReload: () => {},
    onOpenBoard: () => {},
  }))

  it('renders loading and ready states with four buckets', () => {
    expect(render({ status: 'loading', capabilities: [] })).toContain('正在读取能力与工具')
    const ready = render({ status: 'ready', capabilities: catalog })
    expect(ready).toContain('能力总数')
    expect(ready).toContain('需要关注')
    expect(ready).toContain('产品/需求 Agent')
    expect(ready).toContain('可派发')
    expect(ready).not.toContain('twb-metric-amber">0<') // 未知不写成 0 的占位断言
  })

  it('renders empty, error and absent states without inventing zero counts', () => {
    const empty = render({ status: 'ready', capabilities: [] })
    expect(empty).toContain('Host 尚未上报任何能力')
    expect(empty).not.toContain('能力总数')
    const failed = render({ status: 'error', capabilities: [], error: 'superagent/board failed' })
    expect(failed).toContain('能力与工具读取失败')
    expect(failed).toContain('superagent/board failed')
    expect(failed).not.toContain('能力总数')
    const absent = render({ status: 'absent', capabilities: [] })
    expect(absent).toContain('SuperAgent 服务未加载')
    expect(absent).toContain('打开 SuperAgent 看板')
  })
})

describe('policy and prompt editors', () => {
  it('renders the page policy editor with the shared field set and disabled runtime switches', () => {
    const html = renderToStaticMarkup(React.createElement(PolicyEditor, {
      policy, loading: false, capabilities, agents, saving: false, onSave: async () => {}, onReload: () => {},
    }))
    expect(html).toContain('推进与审核')
    expect(html).toContain('运行上限')
    expect(html).toContain('自动推送')
    expect(html).toContain('未接入：Host 拒绝启用')
    expect(html).toContain('已绑定 · 需求审核 Agent')
    expect(html).toContain('未绑定 · 请启用固定 Reviewer 或改为人工启动')
    // 未修改时保存按钮禁用
    expect(html).toMatch(/disabled[^>]*>保存策略/)
  })

  it('renders the prompt editor with counters, empty-section hint and history', () => {
    const html = renderToStaticMarkup(React.createElement(TeamPromptEditor, {
      state: prompts, loading: false, saving: false, onReload: () => {}, onSave: async () => {},
    }))
    expect(html).toContain('工作区级 · 所有项目共用')
    expect(html).toContain('沟通方式')
    expect(html).toContain('（空）')
    expect(html).toContain('默认文本已更新')
    expect(html).toContain('最近 3 个版本')
    expect(html).toMatch(/disabled[^>]*>保存提示词/)
  })

  it('does not show the unsaved bar on the first server snapshot', () => {
    // 首次拿到快照时草稿是空占位，直接采用服务端版本；否则会误报「有未保存修改」。
    const html = renderToStaticMarkup(React.createElement(TeamPromptEditor, {
      state: prompts, loading: false, saving: false, onReload: () => {}, onSave: async () => {},
    }))
    expect(html).not.toContain('有未保存修改')
  })
})
