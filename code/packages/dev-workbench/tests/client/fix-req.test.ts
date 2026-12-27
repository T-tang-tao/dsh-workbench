import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { buildAgentPrompt } from '../../src/client/agent.js'
import type { AgentContext } from '../../src/client/agent.js'
import { documentDisplayTitle } from '../../src/client/modules/ProductDocs.js'
import { RequirementForm, requirementActivationDocGate, requirementDocGate } from '../../src/client/modules/RequirementForm.js'
import { Feedback, issuesSyncDisabled } from '../../src/client/modules/Feedback.js'
import { Requirements } from '../../src/client/modules/Requirements.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { ViewFilter } from '../../src/client/store.js'
import type { FeedbackRow, ModuleRow, ProductDocsModule, ProductDocsView, RequirementRow } from '../../src/shared/api.js'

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
  const docModule = (state: 'missing' | 'draft' | 'ok' | 'invalid'): ProductDocsModule => ({
    moduleId: 'auth', name: '认证', readmePath: 'docs/功能模块/auth/README.md', docPath: 'docs/功能模块/auth/产品文档.md',
    exists: state !== 'missing', state, status: state === 'ok' ? 'active' : 'draft', docId: 'PD-auth', version: 'v0.1', updated: '2026-11-26',
    activeRequirements: 0, coveredRequirements: 0, missingSections: [], uncoveredRequirements: [], unknownRequirements: [],
    issues: state === 'invalid' ? [{ level: 'error', code: 'PD8', message: '禁用词' }] : [],
  })
  const docs = (state: 'missing' | 'draft' | 'ok' | 'invalid'): ProductDocsView => {
    const modules = [docModule(state)]
    return { available: true, errors: [], warnings: [], modules, summary: { modules: 1, ok: state === 'ok' ? 1 : 0, draft: state === 'draft' ? 1 : 0, stale: 0, missing: state === 'missing' ? 1 : 0, invalid: state === 'invalid' ? 1 : 0 } }
  }
  const renderForm = (intent: string, productDocs?: ProductDocsView, moduleId = '') => renderToStaticMarkup(React.createElement(RequirementForm, {
    state: fakeState({ requirements: [], modules: [moduleRow({ id: 'auth' })], ...(productDocs ? { productDocs } : {}) }),
    onAgent: () => {},
    onClose: () => {},
    initial: { mode: 'create', intent, moduleId },
  }))
  it('意图不足最少字数时禁用提交并说明还差多少', () => {
    const text = renderForm('修 Bug')
    expect(text).toContain('还差 5 字')
    expect(text).toMatch(/<button[^>]*disabled[^>]*title="一句话意图至少 10 个字，当前 5 个"/)
  })
  it('未选模块也能提交，只剩一句话意图是必填', () => {
    const text = renderForm('希望按模块统计评审通过率')
    expect(text).toContain('目标模块（可选，留空由 Agent 判断归属）')
    expect(text).toContain('不指定，由 Agent 判断归属')
    expect(text).toContain('交给需求 Agent')
    expect(text).not.toMatch(/<button[^>]*disabled/)
    expect(text).toContain('产品文档门槛提示')
  })
  it('意图不足 10 字时仍不可提交', () => {
    expect(renderForm('太短')).toMatch(/<button[^>]*disabled/)
  })
  it('选定模块缺产品文档时禁用提交并给写文档入口', () => {
    const text = renderForm('希望按模块统计评审通过率', docs('missing'), 'auth')
    expect(text).toContain('先写产品文档')
    expect(text).toContain('还没有产品文档')
    expect(text).toContain('先写该模块产品文档')
    expect(text).toMatch(/<button[^>]*disabled[^>]*title="模块「认证」还没有产品文档，先写文档再提交需求。"/)
  })
  it('产品文档只有草稿时允许写需求草稿但提示未评审', () => {
    const text = renderForm('希望按模块统计评审通过率', docs('draft'), 'auth')
    expect(text).toContain('产品文档门槛提示')
    expect(text).toContain('尚未评审')
    expect(text).not.toMatch(/<button[^>]*disabled/)
  })
  it('产品文档机检 error 时禁用提交', () => {
    const text = renderForm('希望按模块统计评审通过率', docs('invalid'), 'auth')
    expect(text).toContain('机检有 error')
    expect(text).toMatch(/<button[^>]*disabled/)
  })
  it('门槛判断对缺失、草稿和合规文档给出不同结论', () => {
    expect(requirementDocGate('auth', docs('missing')).blocked).toBe(true)
    expect(requirementDocGate('auth', docs('draft')).warning).toBe(true)
    expect(requirementDocGate('auth', docs('ok')).blocked).toBe(false)
    expect(requirementDocGate('auth', docs('ok')).warning).toBe(false)
  })
  it('启用门槛额外要求模块文档已进入基线', () => {
    expect(requirementActivationDocGate('auth', docs('missing')).blocked).toBe(true)
    expect(requirementActivationDocGate('auth', docs('draft')).blocked).toBe(true)
    expect(requirementActivationDocGate('auth', docs('invalid')).blocked).toBe(true)
    expect(requirementActivationDocGate('auth', docs('ok')).blocked).toBe(false)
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
    // 模块 README 是需求正文；只显示模块名会与产品文档混淆。
    expect(documentDisplayTitle('项目管理', 'docs/功能模块/项目管理/README.md')).toBe('项目管理 · 需求正文')
    expect(documentDisplayTitle('功能模块资产索引', 'docs/功能模块/README.md')).toBe('功能模块资产索引')
  })
})

describe('Issues 页（FB-059 / FB-060 / FB-069）', () => {
  it('distinguishes missing requirement data from an absent linked requirement', () => {
    const feedback = [feedbackRow({ id: 'FB-1', linkedRequirementId: 'REQ-1' })]
    const render = (assets: unknown) => renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState(assets), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    const partial = render({ feedback, modules: [] })
    expect(partial).toContain('需求清单未就绪')
    expect(partial).not.toContain('当前项目未找到对应需求')
    const absent = render({ feedback, modules: [], requirements: [] })
    expect(absent).toContain('当前项目未找到对应需求')
    expect(absent).not.toContain('需求清单未就绪')
    const linked = render({ feedback, modules: [], requirements: [{ id: 'REQ-1' }] })
    expect(linked).toContain('>REQ-1</button>')
  })
  it('状态下拉只表达意向，未确认前不出现保存/取消，也不直接写库', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [moduleRow({ id: 'auth', requirements: 1 })] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(text).toContain('aria-label="选择问题 FB-1 的新状态"')
    expect(text).not.toContain('保存状态')
    expect(text).not.toContain('取消问题 FB-1 状态修改')
  })
  it('空态分「尚无问题」与「筛选无匹配」两种，只有前者给新建入口', () => {
    const empty = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(empty).toContain('尚无问题')
    expect(empty).toContain('记录第一条问题')
    expect(empty).not.toContain('>记录问题</button>')
    const noMatch = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore({ ...blankFilter, query: 'zzz' }), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(noMatch).toContain('当前筛选没有匹配问题')
    expect(noMatch).not.toContain('记录第一条问题')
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
    expect(text).toContain('placeholder="例如：your-org/your-repo"')
    expect(text).not.toContain('placeholder="T-tang-tao/dsh-workbench"')
    expect(text).toContain('value="off"')
    expect(text).toContain('value="manual"')
    expect(text).toContain('value="auto"')
    expect(text).toMatch(/<button[^>]*disabled=""[^>]*title="尚未读取[^"]*"[^>]*>.*立即同步/s)
    expect(text).toMatch(/<button[^>]*disabled=""[^>]*>保存设置/)
    expect(text).not.toContain('上次同步：从未同步')
  })
  it('GitHub Issues 同步设置默认折叠成 details，不再占住标题与筛选器之间的首屏', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    const details = text.match(/<details[^>]*class="twb-issues-github"[^>]*>/)
    expect(details).not.toBeNull()
    expect(details?.[0]).not.toContain('open')
    // 折叠行保留标题与当前同步模式，不展开也能看出有没有在同步；设置未读回时不把默认值当事实。
    expect(text).toContain('GitHub Issues 同步设置')
    expect(text).toContain('设置读取中')
    // 保留最新桌面布局：筛选和问题列表优先，设置放在问题列表之后。
    expect(text.indexOf('GitHub Issues 同步设置')).toBeGreaterThan(text.indexOf('记录问题'))
    expect(text.indexOf('GitHub Issues 同步设置')).toBeGreaterThan(text.indexOf('aria-label="搜索内容"'))
    expect(text.match(/<details[^>]*class="twb-issues-github"[^>]*>/g)).toHaveLength(1)
    expect(text.match(/GitHub Issues 同步设置/g)).toHaveLength(1)
  })
  it('折叠保留设置表单，未加载已保存设置前禁止保存和同步', () => {
    const text = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    // 折叠不卸载设置表单：展开后四项设置与两个动作都在原位。
    expect(text).toContain('同步模式')
    expect(text).toContain('自动间隔（分钟，5–1440）')
    expect(text).toContain('仓库（owner/repo）')
    expect(text).toContain('label 过滤（逗号分隔，可选）')
    // SSR 尚未执行读取设置的 effect；必须保留原位控件，并禁止覆盖尚未读取的持久化设置。
    expect(text).toMatch(/<button class="twb-primary" disabled="">保存设置<\/button>/)
    expect(text).toMatch(/<button[^>]*disabled=""[^>]*title="尚未读取[^"]*"[^>]*>.*立即同步/s)
    expect(text).toContain('立即同步')
    // 「立即同步」受模式、忙碌和已保存设置约束，折叠状态不参与判定。
    expect(issuesSyncDisabled('off', '')).toBe(true)
    expect(issuesSyncDisabled('manual', '')).toBe(false)
    expect(issuesSyncDisabled('auto', '')).toBe(false)
    expect(issuesSyncDisabled('manual', 'sync')).toBe(true)
    expect(issuesSyncDisabled('manual', '', '尚未保存')).toBe(true)
  })
})

describe('需求列表页（FB-026 / FB-028 / FB-063 / FB-069）', () => {
  it('草稿与基线需求都通过同一个版本记录入口查看人工审批和启用状态', () => {
    const text = renderRequirements([
      requirementRow({ id: 'REQ-1', status: 'draft' }),
      requirementRow({ id: 'REQ-2', status: 'active' }),
    ], [moduleRow({ id: 'auth', requirements: 2, coveredRequirements: 2 })])
    expect(text).toContain('aria-label="版本记录 REQ-2"')
    expect(text).toContain('aria-label="版本记录 REQ-1"')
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
    expect(text).toContain('直接写第一条需求，或从已有文档导入。')
    expect(text).not.toContain('继续完善已有需求')
    expect(text.split('>写需求<').length - 1).toBe(1)
  })
  it('卡头描述只给数字，不重复页头目的', () => {
    const source = readFileSync(new URL('../../src/client/modules/Requirements.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('管理需求、验收标准与测试追踪。')
    expect(source).toContain('待评审草稿')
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

describe('等级筛选本地化', () => {
  it('需求风险筛选显示中文等级，值仍是台账枚举', () => {
    const html = renderRequirements([requirementRow({ id: 'REQ-1', risk: 'high' }), requirementRow({ id: 'REQ-2', risk: 'medium' })], [])
    expect(html).toContain('<option value="high">高</option>')
    expect(html).toContain('<option value="medium">中</option>')
    expect(html).not.toContain('>high<')
  })
  it('问题严重程度筛选显示中文等级', () => {
    const html = renderToStaticMarkup(React.createElement(Feedback, {
      store: fakeStore(blankFilter), state: fakeState({ feedback: [feedbackRow({ id: 'FB-1', severity: 'high' })], modules: [] }), navigate: () => {}, onAgent: () => {},
    } as unknown as ModuleProps))
    expect(html).toContain('<option value="high">高</option>')
    expect(html).not.toContain('>high<')
  })
})
