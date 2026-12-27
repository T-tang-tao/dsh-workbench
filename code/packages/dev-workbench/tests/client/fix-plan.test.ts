import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, type AgentContext } from '../../src/client/agent.js'
import { devTask, keepWhileLoading } from '../../src/client/devTasks.js'
import { Proposals } from '../../src/client/modules/Proposals.js'
import { DevTasks } from '../../src/client/modules/DevTasks.js'
import { trapDialogTab, type ModuleProps } from '../../src/client/ui.js'

// 源码契约：弹窗键盘行为与「先确认后落盘」是交互约定，SSR 渲染断不到，用源码断言守住回归。
const proposalsSource = readFileSync(new URL('../../src/client/modules/Proposals.tsx', import.meta.url), 'utf8')
const uiSource = readFileSync(new URL('../../src/client/ui.tsx', import.meta.url), 'utf8')

const proposal = (patch: Record<string, unknown> = {}) => ({
  id: 'PROP-1', title: '拆分结算模块', description: '结算逻辑散落', module: '结算', kind: 'new-module', status: 'draft',
  created: '', plan: '拆出独立模块', impact: '结算相关用例', source: 'proposals.yaml', linkedRequirementIds: ['REQ-1'], linkedFeedbackIds: ['FB-1'], ...patch,
})

const emptyFilter = { query: '', module: '', status: '', priority: '' }

function fakeStore(): ModuleProps['store'] {
  return {
    loadAssets: async () => undefined,
    loadImpact: async () => undefined,
    viewFilter: () => emptyFilter,
    setViewFilter: () => undefined,
    updateProposalStatus: async () => true,
    createProposal: async () => true,
  } as unknown as ModuleProps['store']
}

function props(state: Record<string, unknown>): ModuleProps {
  return { store: fakeStore(), state: state as unknown as ModuleProps['state'], navigate: () => undefined, onAgent: () => undefined }
}

const project = { id: 'demo', name: '示例', path: 'C:/workspace/demo', assets: 'docs/功能模块' }
const assetsState = (proposals: unknown[]) => ({
  assets: { projectId: 'demo', generatedAt: '', requirements: [], functionalCases: [], defects: [], modules: [{ id: '结算', name: '结算' }], proposals, summary: {} },
  loading: [] as string[],
  filters: { projectId: 'demo' },
  project,
})

describe('proposal filter bar keeps one container (FB-20261031-021)', () => {
  it('renders exactly one padded filter bar with the extra type filter inside it', () => {
    const html = renderToStaticMarkup(React.createElement(Proposals, props(assetsState([proposal()]))))
    // 两层 .twb-asset-filters 会把内层压到 506px，状态筛选换行、类型筛选悬空。
    expect(html.match(/class="twb-asset-filters"/g)?.length).toBe(1)
    expect(html).toContain('aria-label="按状态筛选"')
    expect(html).toContain('aria-label="按方案类型筛选"')
  })
})

describe('refresh keeps the last snapshot instead of a fake zero (FB-20261031-050)', () => {
  it('falls back to the previous snapshot only while a load is in flight', () => {
    const previous = { proposals: [proposal()] }
    expect(keepWhileLoading(undefined, previous, true)).toBe(previous)
    // 加载结束后真的读不到，就不能继续拿旧值冒充现状。
    expect(keepWhileLoading(undefined, previous, false)).toBeUndefined()
    // 新快照优先，哪怕仍在加载。
    const fresh = { proposals: [] }
    expect(keepWhileLoading(fresh, previous, true)).toBe(fresh)
  })

  it('labels the refresh instead of printing 0 条方案 during it', () => {
    const html = renderToStaticMarkup(React.createElement(Proposals, props({ ...assetsState([proposal()]), loading: ['refresh'] })))
    expect(html).toContain('1 条方案 · 1 条待评审')
    expect(html).toContain('正在刷新…')
    expect(proposalsSource).toContain("keepWhileLoading(state.assets, lastAssets.current, busy)")
  })
})

describe('proposal status change asks for confirmation first (FB-20261031-008)', () => {
  it('no longer writes the ledger straight from the select onChange', () => {
    // 旧实现：onChange 直接 update(event.target.value)，按一次方向键就改写 proposals.yaml。
    expect(proposalsSource).not.toContain('onChange={event => { void update(event.target.value) }}')
    expect(proposalsSource).toContain('setPending(event.target.value')
    expect(proposalsSource).toContain('确认更改')
    expect(proposalsSource).toContain('撤销')
  })
})

describe('proposal body revision opens only in editable states (Phase 1 1.1)', () => {
  it('offers the edit entry for draft and accepted proposals only', () => {
    const html = renderToStaticMarkup(React.createElement(Proposals, props(assetsState([
      proposal({ id: 'PROP-1', status: 'draft' }),
      proposal({ id: 'PROP-2', status: 'accepted' }),
      proposal({ id: 'PROP-3', status: 'implemented' }),
      proposal({ id: 'PROP-4', status: 'rejected' }),
    ]))))
    // implemented / rejected 已冻结：页面不显示入口，后端仍按同一状态集合强制校验。
    expect(html.match(/编辑正文/g)?.length).toBe(2)
    expect(proposalsSource).toContain("item.status === 'draft' || item.status === 'accepted'")
  })

  it('shows the revision trail with date, changed fields and summary', () => {
    const html = renderToStaticMarkup(React.createElement(Proposals, props(assetsState([
      proposal({ revisions: [{ at: '2026-11-02', fields: ['plan', 'impact'], summary: '补齐结算拆分步骤' }] }),
    ]))))
    expect(html).toContain('修订记录（1）')
    expect(html).toContain('2026-11-02')
    expect(html).toContain('plan、impact')
    expect(html).toContain('补齐结算拆分步骤')
  })
})

describe('proposal dialog traps the keyboard (FB-20261031-049)', () => {
  it('closes on Escape and cycles Tab inside the dialog via shared hooks, returning focus to the trigger', () => {
    expect(proposalsSource).toContain('role="dialog" aria-modal="true"')
    expect(proposalsSource.match(/useDialogFocus<HTMLDivElement>\(\)/g)?.length).toBe(2)
    expect(proposalsSource.match(/useDraftClose\(onClose, busy\)/g)?.length).toBe(2)
    expect(proposalsSource.match(/onKeyDown=\{dialogKeys\(element, close\)\}/g)?.length).toBe(2)
    expect(uiSource).toContain("if (event.key === 'Escape')")
    expect(uiSource).toContain("if (event.key !== 'Tab') return")
    expect(uiSource).toContain('trapDialogTab(target, event)')
    expect(uiSource).toContain('trigger.focus({ preventScroll: true })')
    expect(uiSource).toContain('if (busy) return')
    expect(uiSource).toContain('const isDirty = options?.dirty !== undefined ? options.dirty : changed.current')

    let focused: unknown = null
    const ownerDocument = {
      get activeElement() { return focused },
      defaultView: { getComputedStyle: () => ({ visibility: 'visible' }) },
    }
    const control = (name: string) => {
      const node = {
        name,
        tabIndex: 0,
        ownerDocument,
        matches: () => false,
        closest: () => null,
        getClientRects: () => [{}],
        focus: () => { focused = node },
      }
      return node
    }
    const first = control('first')
    const last = control('last')
    const dialog = {
      ownerDocument,
      querySelectorAll: () => [first, last],
      focus: () => { focused = dialog },
      tabIndex: -1,
    } as unknown as HTMLElement

    focused = last
    let prevented = false
    trapDialogTab(dialog, { key: 'Tab', shiftKey: false, preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    expect(focused).toBe(first)

    prevented = false
    trapDialogTab(dialog, { key: 'Tab', shiftKey: true, preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    expect(focused).toBe(last)
  })
})

describe('dev task page speaks the same status language as the proposal page (FB-20261031-022)', () => {
  it('renders accepted and implemented proposals with the Chinese labels used on 技术方案', () => {
    const state = {
      ...assetsState([proposal({ id: 'PROP-1', status: 'accepted' }), proposal({ id: 'PROP-2', status: 'implemented', title: '结算二期' })]),
      impact: {
        plans: [{ id: 'PLAN-1', name: 'v1 回归', version: 'v1', status: 'draft', caseIds: [], manualCaseIds: [] }],
        analyses: [{ id: 'ANA-1', base: 'a', head: 'b', summary: '拆分结算', status: 'complete', matches: [], files: [] }],
      },
    }
    const html = renderToStaticMarkup(React.createElement(DevTasks, props(state)))
    expect(html).toContain('已采纳')
    expect(html).toContain('已实施')
    expect(html).toContain('草稿')
    expect(html).toContain('分析完成')
    // 不再把 raw 值直接丢给 Status 回退显示。
    expect(html).not.toContain('>accepted<')
    expect(html).not.toContain('>implemented<')
  })
})

describe('dev task handoff stops pretending to be requirement authoring (FB-20261031-023)', () => {
  const context: AgentContext = {
    workspaceRoot: 'C:/workspace', projectId: 'demo', projectPath: 'C:/workspace/demo', projectRoot: 'C:/workspace/demo',
    env: 'test', objective: '', expected: [], ...devTask({ proposals: ['PROP-1'], plans: ['PLAN-1'], analyses: [] }),
  }

  it('drops the create-requirement mode, the proposal flag and the fake requirement ids', () => {
    const task = devTask({ proposals: ['PROP-1'], plans: ['PLAN-1'], analyses: [] })
    expect(task.devTasks).toBe(true)
    expect(task.mode).toBeUndefined()
    expect(task.proposal).toBeUndefined()
    expect(task.requirementIds).toBeUndefined()
    expect(task.sources).toEqual(['PROP-1', 'PLAN-1'])
  })

  it('writes a breakdown prompt that no longer asks for a new requirement draft', () => {
    const prompt = buildAgentPrompt(context)
    expect(prompt).toContain('开发工作台 · 开发任务拆解')
    expect(prompt).toContain('写作模式：拆解开发任务')
    expect(prompt).not.toContain('写作模式：新建需求')
    expect(prompt).not.toContain('需求 ID：PROP-1')
    expect(prompt).toContain('不新增需求')
  })
})
