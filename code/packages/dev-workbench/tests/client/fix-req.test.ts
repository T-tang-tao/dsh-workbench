import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { buildAgentPrompt } from '../../src/client/agent.js'
import type { AgentContext } from '../../src/client/agent.js'
import { documentDisplayTitle } from '../../src/client/modules/ProductDocs.js'
import { RequirementForm } from '../../src/client/modules/RequirementForm.js'
import { Feedback } from '../../src/client/modules/Feedback.js'
import { Requirements } from '../../src/client/modules/Requirements.js'
import { RequirementActivateDialog, submitBlockers } from '../../src/client/modules/RequirementActivateDialog.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { ViewFilter } from '../../src/client/store.js'
import type { FeedbackRow, ModuleRow, RequirementRow } from '../../src/shared/api.js'

/** 需求与反馈组件只用到 store 的这几个入口，替身保持最小。 */
function fakeStore(filter: ViewFilter) {
  return {
    loadAssets: () => Promise.resolve(),
    loadAutomation: () => Promise.resolve(),
    viewFilter: () => filter,
    setViewFilter: () => {},
    selectCaseIds: () => Promise.resolve(true),
    selectCaseIdsForRun: () => Promise.resolve(true),
    updateFeedbackStatus: () => Promise.resolve(true),
    createFeedback: () => Promise.resolve(true),
    api: { listFiles: () => Promise.resolve({ files: [] }) },
  } as unknown as ModuleProps['store']
}
const blankFilter: ViewFilter = { query: '', module: '', status: '', priority: '' }
function fakeState(assets: unknown, loading: string[] = []) {
  return {
    assets, loading, filters: { projectId: 'demo' }, workspace: undefined, project: undefined,
    automation: undefined, contextGeneration: 0, pendingFileCleanups: [], sections: {}, automationTab: 'api',
  } as unknown as ModuleProps['state']
}
const moduleRow = (patch: Partial<ModuleRow> & Pick<ModuleRow, 'id'>): ModuleRow => ({
  id: patch.id, name: patch.id, requirements: 0, coveredRequirements: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, declared: true, ...patch,
})
const requirementRow = (patch: Partial<RequirementRow> & Pick<RequirementRow, 'id'>): RequirementRow => ({
  id: patch.id, title: patch.id, description: '', module: 'auth', risk: '', status: 'draft', source: '',
  caseIds: [], acceptanceCriteria: [], ...patch,
})
const feedbackRow = (patch: Partial<FeedbackRow> & Pick<FeedbackRow, 'id'>): FeedbackRow => ({
  id: patch.id, title: patch.id, description: '描述内容足够长', module: 'auth', severity: 'medium', status: 'open', source: '', ...patch,
})
const renderRequirements = (requirements: RequirementRow[], modules: ModuleRow[], filter: ViewFilter = blankFilter) => renderToStaticMarkup(React.createElement(Requirements, {
  store: fakeStore(filter), state: fakeState({ requirements, modules, functionalCases: [], changes: [] }), navigate: () => {}, onAgent: () => {},
} as unknown as ModuleProps))

describe('需求关联测试入口', () => {
  it('removes the permanently disabled preparation button instead of keeping a dead entrance', () => {
    const html = renderRequirements([requirementRow({ id: 'REQ-1', status: 'active', caseIds: ['CASE-1'] })], [])
    expect(html).not.toContain('准备关联用例执行')
    expect(html).not.toContain('用例评审版本证据尚未接入')
  })
})

describe('方案审阅交接 prompt（FB-20261031-011）', () => {
  const proposal = { preset: 'requirement-engineer', proposal: true, mode: 'create', moduleId: 'auth', intent: '把登录失败提示改清楚', objective: '审阅方案：针对登录失败提示，判定应新增模块还是迭代现有模块，产出实施计划与影响范围', sources: [], expected: [] } as unknown as AgentContext
  it('只读审阅不出现「写作模式：新建需求」，改说只读审阅并保留方案依据原文', () => {
    const text = buildAgentPrompt(proposal)
    expect(text).not.toContain('写作模式：新建需求')
    expect(text).toContain('工作模式：只读方案审阅')
    expect(text).toContain('方案依据（原始表述，不得改写）')
    // 只读审阅时不再要求「新增条目一律 status: draft」，避免与实际动作冲突。
    expect(text).not.toContain('新增条目一律 status: draft')
  })
  it('新建需求的写作模式与用户意图标签保持原样', () => {
    const text = buildAgentPrompt({ preset: 'requirement-engineer', mode: 'create', moduleId: 'auth', intent: '把登录失败提示改清楚', objective: '把用户意图写成一条新需求', sources: [], expected: [] } as unknown as AgentContext)
    expect(text).toContain('写作模式：新建需求')
    expect(text).toContain('用户意图（原始表述，不得改写）')
  })
  it('拆解开发任务的写作模式不被 proposal 分支覆盖', () => {
    const text = buildAgentPrompt({ preset: 'requirement-engineer', devTasks: true, objective: '拆解开发任务', sources: [], expected: [] } as unknown as AgentContext)
    expect(text).toContain('写作模式：拆解开发任务')
  })
  it('未选模块时由 Agent 按模块索引判断归属，不要求用户先选', () => {
    const text = buildAgentPrompt({ preset: 'requirement-engineer', mode: 'create', intent: '希望按模块统计评审通过率', objective: '把用户意图写成一条新需求', moduleOptions: ['项目管理/需求管理'], sources: [], expected: [] } as unknown as AgentContext)
    expect(text).toContain('目标模块：未指定')
    expect(text).toContain('自行判断归属')
    expect(text).not.toContain('与用户确认归属')
  })
})

describe('需求录入表单（模块可选）', () => {
  const renderForm = (intent: string) => renderToStaticMarkup(React.createElement(RequirementForm, {
    state: fakeState({ requirements: [], modules: [moduleRow({ id: '项目管理/需求管理' })] }),
    onAgent: () => {},
    onClose: () => {},
    initial: { mode: 'create', intent },
  }))
  it('未选模块也能提交，只剩一句话意图是必填', () => {
    const text = renderForm('希望按模块统计评审通过率')
    expect(text).toContain('目标模块（可选，留空由 Agent 判断归属）')
    expect(text).toContain('不指定，由 Agent 判断归属')
    expect(text).toContain('交给需求 Agent')
    expect(text).not.toMatch(/<button[^>]*disabled/)
  })
  it('意图不足 10 字时仍不可提交', () => {
    expect(renderForm('太短')).toMatch(/<button[^>]*disabled/)
  })
})

describe('产品文档显示名（FB-026 相邻：缺 H1 的文档不再全部叫「产品文档」）', () => {
  it('标题退化成文件名时补上所属目录', () => {
    // 工作区目录已去掉序号前缀，显示名直接取目录名。
    expect(documentDisplayTitle('产品文档', 'docs/功能模块/需求管理/产品文档.md')).toBe('产品文档（需求管理）')
  })
  it('有真实标题时原样显示', () => {
    expect(documentDisplayTitle('需求管理与评审', 'docs/功能模块/需求管理/产品文档.md')).toBe('需求管理与评审')
    expect(documentDisplayTitle('', 'docs/功能模块/需求管理/产品文档.md')).toBe('产品文档（需求管理）')
  })
})

describe('Issues 页（FB-059 / FB-060 / FB-069）', () => {
  it('状态下拉只表达意向，未确认前不出现保存/取消，也不直接写库', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [moduleRow({ id: 'auth', requirements: 1 })] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(text).toContain('aria-label="选择 Issue FB-1 的新状态"')
    expect(text).not.toContain('保存状态')
    expect(text).not.toContain('取消 Issue FB-1 状态修改')
  })
  it('空态分「尚无问题」与「筛选无匹配」两种，只有前者给新建入口', () => {
    const empty = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(empty).toContain('尚无问题')
    expect(empty).toContain('记录第一条 Issue')
    const noMatch = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore({ ...blankFilter, query: 'zzz' }), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(noMatch).toContain('当前筛选没有匹配 Issue')
    expect(noMatch).not.toContain('记录第一条 Issue')
  })
  it('Issue 未分组时交给需求 Agent 仍不猜目标模块', () => {
    const source = readFileSync(new URL('../../src/client/modules/Feedback.tsx', import.meta.url), 'utf8')
    expect(source).toContain("moduleId: item.module || ''")
    expect(source).not.toContain('modules[0]?.id')
  })
  it('状态只保留三态，旧 analyzing 按待处理展示', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1', status: 'analyzing' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(text).toContain('待处理')
    expect(text).not.toContain('分析中')
    expect(text).toContain('value="open"')
    expect(text).toContain('value="converted"')
    expect(text).toContain('value="closed"')
    expect(text).not.toContain('value="analyzing"')
  })
  it('已转需求、已关闭和已关联需求的 Issue 不再提供转需求按钮', () => {
    for (const item of [
      feedbackRow({ id: 'FB-1', status: 'converted' }),
      feedbackRow({ id: 'FB-2', status: 'closed' }),
      feedbackRow({ id: 'FB-3', status: 'open', linkedRequirementId: 'REQ-1' }),
    ]) {
      const text = renderToStaticMarkup(React.createElement(Feedback, {
        store: fakeStore(blankFilter), state: fakeState({ feedback: [item], modules: [] }), navigate: () => {}, onAgent: () => {},
      } as unknown as ModuleProps))
      expect(text).not.toContain('交给主控转需求')
    }
  })
  it('Issues 提供可配置的 GitHub 同步卡片，保留转需求入口且不伪造连接状态', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(text).toContain('交给主控转需求')
    expect(text).not.toContain('方案审阅')
    expect(text).toContain('GitHub Issues')
    // 占位改成了真实设置：不再有「未连接 / 连接 GitHub」，也不假装已连上。
    expect(text).not.toContain('未连接')
    expect(text).not.toContain('连接 GitHub')
    expect(text).toContain('同步模式')
    expect(text).toContain('value="off"')
    expect(text).toContain('value="manual"')
    expect(text).toContain('value="auto"')
    // 关闭同步时「立即同步」不可点，原因写在 title 里而不是静默失败。
    expect(text).toMatch(/<button[^>]*disabled=""[^>]*title="同步已关闭[^"]*"[^>]*>.*立即同步/s)
    expect(text).toContain('上次同步：从未同步')
  })
})

describe('需求列表页（FB-026 / FB-028 / FB-063 / FB-069）', () => {
  it('active 需求的行按钮可访问名是「重新评审」而不是「评审并启用」', () => {
    const text = renderRequirements([
      requirementRow({ id: 'REQ-1', status: 'draft' }),
      requirementRow({ id: 'REQ-2', status: 'active' }),
    ], [moduleRow({ id: 'auth', requirements: 2, coveredRequirements: 2 })])
    expect(text).toContain('aria-label="重新评审 REQ-2"')
    expect(text).toContain('aria-label="评审并启用 REQ-1"')
  })
  it('只出现在用例 module 字段里的模块不进模块树与筛选下拉', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1' })], [
      moduleRow({ id: 'auth', requirements: 1 }),
      // 只在用例 module 字段里出现过、台账未声明：declared=false，即使有用例计数也不进导航。
      moduleRow({ id: '文档 Agent 配置', automationCases: 2, implementedCases: 2, declared: false }),
      moduleRow({ id: '尚未开工的模块' }),
    ])
    expect(text).toContain('auth')
    expect(text).toContain('尚未开工的模块')
    expect(text).not.toContain('文档 Agent 配置')
  })
  it('筛选无匹配时只给清空筛选的提示，不再给写需求按钮', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1' })], [moduleRow({ id: 'auth', requirements: 1 })], { ...blankFilter, query: 'zzz' })
    expect(text).toContain('当前筛选没有匹配需求')
    expect(text).toContain('清空筛选条件查看全部需求。')
    // 卡头常驻「写需求」按钮，空态里不再重复给一个。
    expect(text.split('>写需求<').length - 1).toBe(1)
  })
  it('0 需求时仍给写需求入口', () => {
    const text = renderRequirements([], [])
    expect(text).toContain('项目尚无需求')
    expect(text.split('>写需求<').length - 1).toBe(2)
  })
  it('卡头描述只给数字，不重复页头目的', () => {
    const source = readFileSync(new URL('../../src/client/modules/Requirements.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('管理需求、验收标准与测试追踪。')
    expect(source).toContain('待评审草稿')
  })
  it('筛选后卡头计数跟着筛选结果走，草稿数也只数筛选后的', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1' }), requirementRow({ id: 'REQ-2', status: 'active' })], [], { ...blankFilter, lifecycle: 'draft' })
    expect(text).toContain('当前筛选 1 / 全部 2 条需求')
    expect(text).toContain('待评审草稿 1 条')
  })
  it('未筛选时卡头只写全集条数，不加「当前筛选」前缀', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1' })], [])
    expect(text).toContain('1 条需求 ·')
    expect(text).not.toContain('当前筛选')
  })
  it('「待补齐」徽标带说明：差几条、以及把条目写进已评审用例', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1', entryTotal: 2, entryCovered: 1 })], [])
    expect(text).toContain('待补齐')
    expect(text).toContain('title="归属产品文档条目 2 条中还有 1 条没有已评审功能用例锚中')
  })
  it('归属条目为 0 时说明分母为 0，而不是只说没补齐', () => {
    const text = renderRequirements([requirementRow({ id: 'REQ-1', entryTotal: 0, entryCovered: 0 })], [])
    expect(text).toContain('覆盖率分母为 0')
  })
})

describe('需求评审对话框：重新评审与提交门禁说明', () => {
  const renderDialog = (requirement: RequirementRow) => renderToStaticMarkup(React.createElement(RequirementActivateDialog, {
    requirement, onAgent: () => {}, onClose: () => {},
  } as unknown as ModuleProps & { requirement: RequirementRow; onClose: () => void }))
  it('active 需求点进来是「重新评审」：不说启用为基线，退回要提示分母减一', () => {
    const html = renderDialog(requirementRow({ id: 'REQ-2', status: 'active' }))
    expect(html).toContain('重新评审')
    expect(html).toContain('aria-label="重新评审 REQ-2"')
    expect(html).toContain('移出基线，覆盖率分母减一')
    expect(html).toContain('重新评审只更新评审表与变更记录；需求继续留在基线')
    expect(html).toContain('交给 Agent 记录评审')
    expect(html).not.toContain('启用为基线需求')
  })
  it('draft 需求仍是「评审并启用」', () => {
    const html = renderDialog(requirementRow({ id: 'REQ-3' }))
    expect(html).toContain('评审并启用')
    expect(html).toContain('启用为基线需求')
    expect(html).toContain('交给 Agent 启用')
  })
  it('按钮禁用时必须说明缺什么，不只把按钮变灰', () => {
    expect(submitBlockers({ conclusion: 'conditional', notes: '   ', gate: null, acknowledged: false })).toEqual(['有条件通过：先填写评审依据与遗留项。'])
    expect(submitBlockers({ conclusion: 'returned', notes: '', gate: null, acknowledged: false })).toEqual(['退回：先填写退回依据与需补齐项。'])
    expect(submitBlockers({ conclusion: 'passed', notes: '', gate: null, acknowledged: false })).toEqual([])
    expect(submitBlockers({ conclusion: 'passed', notes: '', gate: { blocking: true }, acknowledged: false })).toEqual(['高风险零覆盖门禁：先勾选「我已确认该风险」。'])
    expect(submitBlockers({ conclusion: 'passed', notes: '', gate: { blocking: true }, acknowledged: true })).toEqual([])
  })
})

describe('项目资料页（FB-062）', () => {
  it('加载完成后先渲染表头，空态落在表体单元格里', () => {
    const source = readFileSync(new URL('../../src/client/modules/ProjectFiles.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('!visible.length ? <Empty')
    expect(source).toContain('colSpan={6}')
    expect(source).toContain('还没有项目资料')
  })
})
