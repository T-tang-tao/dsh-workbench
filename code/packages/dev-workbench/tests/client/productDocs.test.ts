import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ProductDocs, PRODUCT_DOC_SECTIONS, PRODUCT_DOC_TEMPLATE, documentBreadcrumb, firstProductDocHandoff, productCurationHandoff, productDocAction, productDocHandoff, productDocStateLabel, sortProductDocModules } from '../../src/client/modules/ProductDocs.js'
import { ProductDocReviewDialog } from '../../src/client/modules/ProductDocReviewDialog.js'
import { ProductDocCommitDialog } from '../../src/client/modules/ProductDocCommitDialog.js'
import { buildAgentPrompt } from '../../src/client/agent.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { AssetView, ProductDocsModule, ProductDocsState, ProductDocsView, RequirementRow } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

function docModule(moduleId: string, name: string, state: ProductDocsState, patch: Partial<ProductDocsModule> = {}): ProductDocsModule {
  return {
    moduleId, name,
    readmePath: `docs/功能模块/${moduleId}/README.md`,
    docPath: `docs/功能模块/${moduleId}/产品文档.md`,
    exists: state !== 'missing',
    state,
    status: state === 'ok' ? 'active' : state === 'draft' ? 'draft' : 'reviewing',
    docId: `PD-${moduleId}`, version: '1.0', updated: '2026-11-01',
    activeRequirements: 2, coveredRequirements: state === 'ok' ? 2 : 1,
    missingSections: [], uncoveredRequirements: [], unknownRequirements: [], issues: [],
    ...patch,
  }
}

/** 状态 JSON 是后端契约：summary 计数由模块列表推出，测试里不手写第二份真相。 */
function docsView(modules: ProductDocsModule[], available = true, errors: string[] = []): ProductDocsView {
  const count = (state: ProductDocsState) => modules.filter(row => row.state === state).length
  return { available, errors, warnings: [], modules, summary: { modules: modules.length, ok: count('ok'), draft: count('draft'), stale: count('stale'), missing: count('missing'), invalid: count('invalid') } }
}

function requirement(id: string, source = 'docs/功能模块/auth/requirements.yaml'): RequirementRow {
  return { id, title: id, description: '', module: 'auth', risk: 'high', status: 'active', source, caseIds: [], acceptanceCriteria: [] }
}

const summary = { requirements: 1, coveredRequirements: 1, acceptanceCriteria: 0, coveredAcceptanceCriteria: 0, highRiskUncovered: 0, functionalCases: 0, automationCases: 0, implementedCases: 0, openDefects: 0 }
/** 旧快照没有 productDocs 字段，这里只在用例显式给值时挂上，避免把「缺字段」写死成空视图。 */
function assetsWith(productDocs?: ProductDocsView): AssetView {
  return {
    projectId: 'demo', generatedAt: '', requirements: [requirement('REQ-1')], functionalCases: [], defects: [], feedback: [], proposals: [], modules: [],
    summary, errors: [], warnings: [], ...(productDocs ? { productDocs } : {}),
  }
}

const authDoc = { path: 'docs/功能模块/auth/产品文档.md', title: '产品文档', module: 'auth', bytes: 2048, mtime: 3 }

async function fixture(productDocs?: ProductDocsView, documents = [authDoc]) {
  const assets = assetsWith(productDocs)
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    assets: () => ok(assets),
    documents: () => ok({ projectId: 'demo', roots: ['docs'], documents, errors: [], warnings: [] }),
    document: (_projectId: string, path: string) => ok({ path, title: '产品文档', content: '# 产品文档\n\n正文', truncated: false, bytes: 32, mtime: 3 }),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.loadAssets()
  await store.loadDocuments()
  const props = (): ModuleProps => ({ store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} })
  return { store, props }
}

describe('product document status wording', () => {
  it('keeps Git baseline diagnostics behind details without hiding current documents', async () => {
    const { props } = await fixture(docsView([]))
    const current = props()
    const html = renderToStaticMarkup(React.createElement(ProductDocs, {
      ...current,
      state: { ...current.state, productDocsBaseline: {
        projectId: 'demo', generatedAt: '', available: false, baseline: 'master',
        baselineRef: '', modules: [], errors: ['fatal: not a git repository'], warnings: [],
      } },
    }))
    expect(html).toContain('暂时无法与 Git 基线对比，仍可浏览当前文档。')
    expect(html).toMatch(/<details[^>]*><summary>查看基线详情<\/summary>.*fatal: not a git repository.*<\/details>/)
    expect(html).toContain('docs/功能模块/auth/产品文档.md')
  })

  it('uses the spec words for every machine-check state', () => {
    expect(productDocStateLabel('missing')).toBe('待补')
    expect(productDocStateLabel('draft')).toBe('草稿')
    expect(productDocStateLabel('stale')).toBe('待同步')
    expect(productDocStateLabel('invalid')).toBe('不合规')
    expect(productDocStateLabel('ok')).toBe('机检通过')
  })

  it('renders the documents themselves instead of a status summary', async () => {
    const { props } = await fixture(docsView([
      docModule('login', '登录', 'missing'),
      docModule('billing', '结算', 'invalid', { issues: [{ level: 'error' as const, code: 'PD8', message: '第 7 章出现禁用词「友好」' }] }),
      docModule('order', '订单', 'stale'),
      docModule('report', '报表', 'draft'),
      docModule('gateway', '网关', 'ok'),
    ]))
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    // 用户 2026-11-01 要求页面直接展示产品文档：状态徽标、合规计数、覆盖率与问题明细都不进界面。
    for (const gone of ['产品文档状态', '已确认 1/5', '覆盖率', '待补', '不合规', '待同步', '查看问题']) expect(html).not.toContain(gone)
    expect(html).toContain('搜索文档')
    expect(html).toContain('docs/功能模块/auth/产品文档.md')
    expect(html).toContain('刷新文档')
  })

  it('keeps the twelve-chapter skeleton out of the page and inside the handoff', async () => {
    const { props } = await fixture(docsView([docModule('login', '登录', 'ok')]))
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    // 规范面板不再展示给用户：骨架仍以模板路径随交接下发，页面不重复存一份。
    expect(html).not.toContain('产品文档规范')
    for (const section of PRODUCT_DOC_SECTIONS) expect(html).not.toContain(section)
    expect(html).not.toContain('信息与权限为必填章节')
    expect(PRODUCT_DOC_SECTIONS).toHaveLength(12)
    expect(firstProductDocHandoff([]).sources).toContain(PRODUCT_DOC_TEMPLATE)
  })

  it('lists declared modules without a document and gives each row its own write entry', async () => {
    const { props } = await fixture(docsView([docModule('login', '登录', 'missing'), docModule('auth', '认证', 'stale')]))
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    // 缺文档模块不能因为文档树只列已有文件而从页面上消失。
    expect(html).toContain('尚无产品文档')
    expect(html).toContain('登录')
    expect(html).toContain('尚无文档，点击梳理')
    expect(html).not.toContain('待补')
    expect(html).not.toContain('产品文档状态')
  })

  it('keeps the missing-module write entry when the project has no documents at all', async () => {
    const { props } = await fixture(docsView([docModule('login', '登录', 'missing')]), [])
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('尚无产品文档')
    expect(html).toContain('登录')
    expect(html).toContain('按模板写第一份产品文档')
  })

  it('orders modules by urgency so the worst state is always on top', () => {
    const sorted = sortProductDocModules([docModule('a', 'A', 'ok'), docModule('b', 'B', 'draft'), docModule('c', 'C', 'stale'), docModule('d', 'D', 'invalid'), docModule('e', 'E', 'missing')])
    expect(sorted.map(row => row.state)).toEqual(['missing', 'invalid', 'stale', 'draft', 'ok'])
  })

  it('uses one product curation entry for missing, stale and invalid documents', () => {
    expect(productDocAction(docModule('login', '登录', 'missing'))).toEqual({ label: 'Agent 梳理产品', disabled: false })
    expect(productDocAction(docModule('login', '登录', 'stale'))).toEqual({ label: 'Agent 梳理产品', disabled: false })
    expect(productDocAction(docModule('login', '登录', 'invalid'))).toEqual({ label: 'Agent 梳理产品', disabled: false })
    // 已确认的模块只显示状态，不给重复写的入口，避免把合规文档改回草稿。
    expect(productDocAction(docModule('login', '登录', 'ok'))).toEqual({ label: '已同步', disabled: true })
  })
})

describe('product document page degradation', () => {
  it('falls back to a pending note when the snapshot carries no product docs field', async () => {
    const { props } = await fixture()
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('产品文档状态待确认')
    expect(html).not.toContain('已确认 0/')
    // 缺字段只影响状态区，文档浏览与产品梳理入口必须照常可用。
    expect(html).toContain('Agent 梳理产品')
  })

  it('keeps an unavailable result and its errors visible instead of claiming compliance', async () => {
    const { props } = await fixture(docsView([], false, ['product_docs: 模块索引缺失，无法判定产品文档状态']))
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('本次快照没有算出产品文档状态')
    expect(html).toContain('product_docs: 模块索引缺失，无法判定产品文档状态')
    expect(html).not.toContain('按模板写第一份产品文档')
  })

  it('offers the first-document handoff only while the project has no product document at all', async () => {
    const empty = await fixture(docsView([docModule('login', '登录', 'missing')]), [])
    expect(renderToStaticMarkup(React.createElement(ProductDocs, empty.props()))).toContain('按模板写第一份产品文档')
    const written = await fixture(docsView([docModule('login', '登录', 'ok')]))
    expect(renderToStaticMarkup(React.createElement(ProductDocs, written.props()))).not.toContain('按模板写第一份产品文档')
  })

  it('keeps the browsing handoffs on the page and puts the write entry next to the open document', async () => {
    const { store, props } = await fixture(docsView([docModule('auth', '认证', 'stale')]))
    await store.readDocument('docs/功能模块/auth/产品文档.md')
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('Agent 梳理产品')
    expect(html).toContain('项目文档体检')
    expect(html).toContain('评估影响')
    expect(html).toContain('刷新文档')
    // 每模块的状态行没了，梳理入口按当前打开的文档定位模块。
    expect(html).toContain('Agent 梳理产品')
    expect(html).toContain('评审产品文档')
    expect(html).toContain('提交文档')
    expect(html).toContain('基线差异')
    expect(html).toContain('版本历史')
    expect(html).not.toContain('刷新状态')
  })

  it('renders the human review dialog with reviewer, conclusion and note', async () => {
    const { store } = await fixture(docsView([docModule('auth', '认证', 'draft')]))
    const html = renderToStaticMarkup(React.createElement(ProductDocReviewDialog, {
      store,
      module: docModule('auth', '认证', 'draft'),
      document: { path: 'docs/功能模块/auth/产品文档.md', title: '认证产品文档', content: '# 认证', truncated: false, bytes: 12, mtime: 3 },
      onClose: () => {},
    }))
    for (const text of ['评审产品文档', '评审人', '产品文档评审结论', '通过', '有条件通过', '退回草稿', '记录评审结论']) expect(html).toContain(text)
  })

  it('blocks the review dialog while the document still has machine errors', async () => {
    const { store } = await fixture(docsView([docModule('auth', '认证', 'invalid')]))
    const html = renderToStaticMarkup(React.createElement(ProductDocReviewDialog, {
      store,
      module: docModule('auth', '认证', 'invalid', { issues: [{ level: 'error', code: 'PD8', message: '禁用词' }] }),
      document: { path: 'docs/功能模块/auth/产品文档.md', title: '认证产品文档', content: '# 认证', truncated: false, bytes: 12, mtime: 3 },
      onClose: () => {},
    }))
    expect(html).toContain('先修复再评审')
    expect(html).toMatch(/<button[^>]*disabled[^>]*>记录评审结论/)
  })

  it('renders the commit dialog without promising push or merge', async () => {
    const { store } = await fixture(docsView([docModule('auth', '认证', 'draft')]))
    const html = renderToStaticMarkup(React.createElement(ProductDocCommitDialog, {
      store,
      module: docModule('auth', '认证', 'draft'),
      onClose: () => {},
    }))
    for (const text of ['提交产品文档', '提交信息', '提交到当前分支', '不推送、不建 PR、不合并']) expect(html).toContain(text)
  })
})

describe('product document handoff payload', () => {
  it('carries the write scope, the skeleton source and the uncovered requirements', () => {
    const handoff = productDocHandoff(docModule('login', '登录', 'stale', { uncoveredRequirements: ['REQ-1', 'REQ-9'] }), [requirement('REQ-1'), requirement('REQ-9')])
    expect(handoff.documentTask).toEqual({ moduleId: 'login', docPath: 'docs/功能模块/login/产品文档.md', readmePath: 'docs/功能模块/login/README.md', templatePath: PRODUCT_DOC_TEMPLATE, requirementIds: ['REQ-1', 'REQ-9'] })
    expect(handoff.productDoc).toBe(true)
    expect(handoff.moduleId).toBe('login')
    expect(handoff.requirementIds).toEqual(['REQ-1', 'REQ-9'])
    expect(handoff.sources).toContain(PRODUCT_DOC_TEMPLATE)
    expect(handoff.sources).toContain('docs/功能模块/login/README.md')
    expect(handoff.sources).toContain('docs/功能模块/auth/requirements.yaml')
    expect(handoff.expected).toHaveLength(3)
    expect(handoff.objective).toContain('product-doc-writing Skill')
  })

  it('does not invent a module scope for the first document', () => {
    const handoff = firstProductDocHandoff([requirement('REQ-1')])
    expect(handoff.documentTask).toBeUndefined()
    expect(handoff.productDoc).toBe(true)
    expect(handoff.objective).toContain('12 章固定骨架')
  })

  it('adds baseline coverage and code-evidence rules to product curation', () => {
    const handoff = productCurationHandoff(docModule('login', '登录', 'missing'), [], { baselineBranch: 'master', baselineRef: 'master', baselineAvailable: true })
    expect(handoff.productCuration).toMatchObject({ baselineBranch: 'master', baselineRef: 'master', baselineState: 'missing', readOnly: false })
    expect(handoff.sources).toContain('TEST_PROJECT.yaml')
    const unknown = productCurationHandoff(docModule('login', '登录', 'missing'), [], { baselineBranch: 'master' })
    expect(unknown.productCuration?.baselineState).toBe('unknown')
    expect(unknown.objective).toContain('待确认')
    const expected = (handoff.expected || []).join(' ')
    expect(expected).toContain('git show')
    expect(expected).toContain('文件 + 符号')
    expect(expected).toContain('Q-xx')
    expect(expected).toContain('status 只能 draft/reviewing')
    expect(handoff.objective).toContain('梳理模块「登录」')
  })

  it('does not treat the independent document branch as the code baseline', () => {
    const handoff = productCurationHandoff(docModule('login', '登录', 'missing'), [], { baselineBranch: 'docs-stable', baselineRef: 'origin/docs-stable', baselineAvailable: true })
    const expected = (handoff.expected || []).join(' ')
    expect(expected).toContain('文档基线 origin/docs-stable')
    expect(expected).toContain('代码基线单独确认')
    expect(expected).not.toContain('docs-stable 的模块产品文档与代码')
  })

  it('marks an active document as read-only curation', () => {
    const baseline = { moduleId: 'login', name: '登录', docPath: 'docs/功能模块/login/产品文档.md', exists: true, state: 'active' as const, status: 'active', version: 'v1.0', updated: '', requirements: [], error: '' }
    const handoff = productCurationHandoff(docModule('login', '登录', 'ok'), [], { baselineBranch: 'master', baseline: baseline, baselineAvailable: true })
    expect(handoff.productCuration).toMatchObject({ baselineState: 'active', baselineVersion: 'v1.0', readOnly: true })
    expect(handoff.productDoc).toBe(false)
    expect(handoff.documentTask).toBeUndefined()
    expect((handoff.expected || []).join(' ')).toContain('禁止改写正文')
  })

  it('carries the curation scope into the agent prompt', () => {
    const base = { workspaceRoot: 'C:/workspace', projectId: 'demo', projectPath: 'C:/workspace/demo', env: 'test' }
    const prompt = buildAgentPrompt({ ...base, ...productCurationHandoff(docModule('login', '登录', 'missing'), [], { baselineBranch: 'master', baselineAvailable: true }) })
    expect(prompt).toContain('产品梳理：模块「login」')
    expect(prompt).toContain('基线分支：master')
    expect(prompt).toContain('git show')
    expect(prompt).toContain('TEST_PROJECT.yaml')
    expect(prompt).toContain('代码依据')
    expect(prompt).toContain('不得把实现细节直接写成产品规则')
  })

  it('injects the writing hard rules only when the handoff names a module document', () => {
    const base = { workspaceRoot: 'C:/workspace', projectId: 'demo', projectPath: 'C:/workspace/demo', env: 'test' }
    const scoped = buildAgentPrompt({ ...base, ...productDocHandoff(docModule('login', '登录', 'stale', { uncoveredRequirements: ['REQ-1'] }), [requirement('REQ-1')]) })
    expect(scoped).toContain('产品文档硬规则（模块「login」）')
    expect(scoped).toContain('product-doc-writing Skill')
    expect(scoped).toContain('docs/功能模块/login/产品文档.md')
    expect(scoped).toContain('禁止新增第 13 章')
    expect(scoped).toContain('version（递增）')
    expect(scoped).toContain('status（只在 draft 与 reviewing 之间切换）')
    expect(scoped).toContain('禁止修改：需求正文与 AC、需求的 status')
    expect(scoped).toContain('先草稿后落盘')
    expect(scoped).toContain('runtime/cli.py product-docs --json --workspace C:/workspace --project demo')
    expect(scoped).toContain('tools/lint-product-docs.py --workspace C:/workspace --project demo')
    expect(scoped).toContain('不得声称「产品文档已评审通过」')
    expect(scoped).toContain('本轮要吸收的基线需求 ID：REQ-1')
    // 硬规则 5 / PD11：需求阶段的分析、台账统计与进度不进正文。
    expect(scoped).toContain('不得写需求阶段的分析')
    expect(scoped).toContain('需求台账的统计数字')
    expect(scoped).toContain('第 12 章待确认与变更流水除外')
    expect(scoped).toContain('PD11 判 error')
    const unscoped = buildAgentPrompt({ ...base, ...firstProductDocHandoff([requirement('REQ-1')]) })
    expect(unscoped).toContain('产品文档任务')
    expect(unscoped).not.toContain('产品文档硬规则')
    expect(unscoped).not.toContain('第 13 章')
    expect(unscoped).not.toContain('PD11')
  })
})

describe('product document writing skill', () => {
  it('keeps the PD11 rule in the skill so the agent reads the same scope as the machine check', async () => {
    const fs = await import('node:fs/promises')
    const skill = await fs.readFile(new URL('../../skills/product-doc-writing/SKILL.md', import.meta.url), 'utf8')
    // 规格「写作硬规则 5」与机检 PD11 必须同时出现在 Skill 里，否则 Agent 只看页面提示会漏。
    expect(skill).toContain('只写当前成立的产品定义')
    expect(skill).toContain('PD11')
    // 条目数量会随规格增补而变（现为 PD1–PD15），断言只锁定章节标题的形状，避免每次加一条就红。
    expect(skill).toMatch(/质量自检清单（PD1–PD\d+）/)
    expect(skill).toContain('把需求阶段的分析写进正文')
    expect(skill).toContain('把台账统计、进度与排期写进正文')
  })
})

describe('product document tree naming', () => {
  const treeDocuments = [
    { path: 'docs/功能模块/网关/产品文档.md', title: '产品文档', module: '网关', bytes: 1024, mtime: 1 },
    { path: 'docs/功能模块/项目管理/需求管理/产品文档.md', title: '产品文档', module: '项目管理/需求管理', bytes: 1024, mtime: 2 },
    { path: 'docs/PROJECT.md', title: '项目说明', module: 'docs', bytes: 512, mtime: 3 },
  ]

  it('turns a disk path into a breadcrumb and never shows the folder prefix', () => {
    // 模块文档：面包屑只留模块层级与文件名；目录前缀 docs/功能模块/ 属于实现细节。
    expect(documentBreadcrumb('docs/功能模块/网关/产品文档.md')).toEqual(['网关', '产品文档.md'])
    expect(documentBreadcrumb('docs/功能模块/项目管理/需求管理/产品文档.md')).toEqual(['项目管理', '需求管理', '产品文档.md'])
    // 非模块文档归「项目文档」，避免树里出现一个叫 docs 的分组。
    expect(documentBreadcrumb('docs/PROJECT.md')).toEqual(['项目文档', 'PROJECT.md'])
    expect(documentBreadcrumb('周报/2026-11.md')).toEqual(['项目文档', '周报', '2026-11.md'])
    expect(documentBreadcrumb('')).toEqual([])
  })

  it('labels tree groups with the module name and follows the modules array order', async () => {
    const modules = [docModule('项目管理', '项目管理', 'ok'), docModule('项目管理/需求管理', '需求管理', 'ok'), docModule('网关', '网关与鉴权', 'ok')]
    const { props } = await fixture(docsView(modules), treeDocuments)
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    // 组标题用人读名（name），不是 module_id：网关的 name 是「网关与鉴权」。
    expect(html).toContain('网关与鉴权')
    // 顺序由 modules 数组决定，不靠目录名前缀：网关在数组末位，必须排在项目管理之后。
    expect(html.indexOf('项目管理')).toBeLessThan(html.indexOf('网关与鉴权'))
    // 非模块文档单独成组，不再挂在 docs 组下：module 落到 docs 这类实现路径时也归「项目文档」。
    expect(html).toContain('>项目文档<')
    expect(html).not.toContain('>docs<')
  })

  it('shows the breadcrumb in place of the raw path when a module document is open', async () => {
    const modules = [docModule('项目管理', '项目管理', 'ok'), docModule('项目管理/需求管理', '需求管理', 'ok')]
    const { store, props } = await fixture(docsView(modules), treeDocuments)
    await store.readDocument('docs/功能模块/项目管理/需求管理/产品文档.md')
    const html = renderToStaticMarkup(React.createElement(ProductDocs, props()))
    expect(html).toContain('<span class="twb-doc-breadcrumb">项目管理 › 需求管理 › 产品文档.md</span>')
    expect(html).not.toContain('<code>docs/功能模块/项目管理/需求管理/产品文档.md</code>')
  })
})
