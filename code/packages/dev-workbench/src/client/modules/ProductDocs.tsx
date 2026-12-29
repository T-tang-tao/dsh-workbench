import React, { useEffect, useMemo, useState } from 'react'
import { Bot, ChevronRight, FileText, GitCommitHorizontal, GitCompareArrows, History, RefreshCw, ShieldCheck } from 'lucide-react'
import { Markdown } from '../markdown.js'
import { productDocsView } from '../store.js'
import { Empty, Hint, Loading, type ModuleProps } from '../ui.js'
import type { AgentContext } from '../agent.js'
import type { ProductDocsBaselineModule, ProductDocsModule, ProductDocsState, ProductDocsView, RequirementRow } from '../../shared/api.js'
import { ProductCurationDialog } from './ProductCurationDialog.js'
import { ProductDocReviewDialog } from './ProductDocReviewDialog.js'
import { DocumentHistoryDialog } from './DocumentHistoryDialog.js'
import { DocumentBaselineDialog } from './DocumentBaselineDialog.js'
import { ProductDocCommitDialog } from './ProductDocCommitDialog.js'

/** 12 章固定骨架：顺序与标题由产品文档规范锁定，页面只展示，不改写。 */
export const PRODUCT_DOC_SECTIONS: readonly string[] = [
  '1 背景与问题', '2 产品目标与非目标', '3 用户与使用场景', '4 核心概念与术语',
  '5 业务流程', '6 功能范围', '7 业务规则', '8 信息与权限（A/B/C 权限三表必填）',
  '9 页面与交互（四态）', '10 指标与口径', '11 依赖、限制与风险', '12 待确认问题与变更记录',
]
/** 机检 PD8 的禁用词与占位标记：草稿里出现就算不合规，交接时原样告诉 Agent。 */
export const PRODUCT_DOC_FORBIDDEN_WORDS: readonly string[] = ['友好', '合理', '尽量', '等等', '若干', '尽快', 'TODO', '待补']
/** 模板在插件包内的固定路径；产品文档只按它落地，不在页面里另存一份骨架。 */
export const PRODUCT_DOC_TEMPLATE = 'packages/dev-workbench/templates/docs/product-document.md'
/** 机检状态不代表针对某条需求的人工确认。 */
const PRODUCT_DOC_STATE_LABELS: Record<ProductDocsState, string> = { missing: '待补', invalid: '不合规', draft: '草稿', stale: '待同步', ok: '机检通过' }
const PRODUCT_DOC_STATE_ORDER: Record<ProductDocsState, number> = { missing: 0, invalid: 1, stale: 2, draft: 3, ok: 4 }

export function productDocStateLabel(state: ProductDocsState): string {
  return PRODUCT_DOC_STATE_LABELS[state] || state
}
/** 状态排序固定 missing → invalid → stale → draft → ok，同状态按模块名，避免每次刷新行序跳动。 */
export function sortProductDocModules(modules: readonly ProductDocsModule[]): ProductDocsModule[] {
  return [...modules].sort((left, right) => (PRODUCT_DOC_STATE_ORDER[left.state] ?? 9) - (PRODUCT_DOC_STATE_ORDER[right.state] ?? 9) || (left.name || left.moduleId).localeCompare(right.name || right.moduleId, 'zh-CN'))
}
/** 每模块只有一个主按钮：缺文档先写，已存在则更新，合规时禁用并显示已同步。 */
export function productDocAction(module: ProductDocsModule): { label: string; disabled: boolean } {
  if (module.state === 'ok') return { label: '已同步', disabled: true }
  return { label: 'Agent 梳理产品', disabled: false }
}

/**
 * 交接载荷：objective 带模块、文档路径与待补需求 ID，documentTask 带写入范围并要求加载 product-doc-writing Skill。
 * preset 固定 requirement-engineer：交接对象归需求域（规格「交接对象归需求域」），弹窗标题为「交给需求 Agent」，
 * 上下文不带测试环境项，任务说明首行是「开发工作台 · 产品文档任务」。
 */
export type ProductDocHandoff = Pick<AgentContext, 'preset' | 'objective' | 'sources' | 'expected' | 'productDoc' | 'documentTask' | 'moduleId' | 'requirementIds' | 'releaseId' | 'releaseName' | 'productCuration'>

export function productDocHandoff(module: ProductDocsModule, requirements: readonly RequirementRow[], release?: { releaseId: string; releaseName: string }): ProductDocHandoff {
  const uncovered = module.uncoveredRequirements || []
  // 未覆盖需求的台账路径取需求快照里的 source，不按模块名猜目录。
  const requirementSources = [...new Set(requirements.filter(row => uncovered.includes(row.id)).map(row => row.source).filter(Boolean))]
  const sources = [...new Set([module.readmePath, ...(module.exists && module.docPath ? [module.docPath] : []), ...requirementSources, PRODUCT_DOC_TEMPLATE].filter(Boolean))]
  return {
    preset: 'requirement-engineer',
    moduleId: module.moduleId,
    requirementIds: uncovered,
    productDoc: true,
    // 写入范围、骨架来源与允许/禁止的改动都在 AgentContext.documentTask 里，提示词据此注入硬规则。
    documentTask: { moduleId: module.moduleId, docPath: module.docPath, readmePath: module.readmePath, templatePath: PRODUCT_DOC_TEMPLATE, requirementIds: uncovered },
    objective: `为模块「${module.name || module.moduleId}」${module.exists ? '更新' : '按模板编写'}产品文档 ${module.docPath}${release ? `（版本计划 ${release.releaseId}）` : ''}${uncovered.length ? `；本轮待补需求 ID：${uncovered.join('、')}` : ''}。先加载 product-doc-writing Skill，再按 12 章固定骨架与 A/B/C 权限三表给出草稿。`,
    ...(release ? { releaseId: release.releaseId, releaseName: release.releaseName } : {}),
    sources,
    expected: [
      `按模板 12 章结构给出 ${module.docPath} 草稿与缺口清单：缺失章节、未覆盖需求 ID、待确认问题逐条列出。`,
      '不编造权限三表与未实现行为：没有依据的条目写「待确认」，不虚构页面、指标与依赖。',
      `未经用户确认不写文件：第一轮只输出草稿与缺口清单，确认后才允许写 ${module.docPath}。`,
    ],
  }
}

export interface ProductCurationOptions {
  baselineBranch: string
  baselineRef?: string
  baseline?: ProductDocsBaselineModule
  /** 基线投影是否可用；不可用时不能声称已核对基线。 */
  baselineAvailable?: boolean
  release?: { releaseId: string; releaseName: string }
}

/**
 * 「Agent 梳理产品」交接：在既有产品文档写作载荷上补基线文档、代码依据与只读边界。
 * 缺文档模块从基线代码/资料起草；已有文档模块核对后更新；active 文档只读核对。
 */
export function productCurationHandoff(module: ProductDocsModule, requirements: readonly RequirementRow[], options: ProductCurationOptions): ProductDocHandoff {
  const base = productDocHandoff(module, requirements, options.release)
  const readOnly = module.status === 'active'
  const baselineState = options.baseline?.state || (options.baselineAvailable === false ? 'unavailable' : options.baselineAvailable === true ? 'missing' : 'unknown')
  const baselineText = options.baselineAvailable === false
    ? '基线不可用，先按待确认处理'
    : options.baseline
      ? `${baselineState}${options.baseline.version ? ` · ${options.baseline.version}` : ''}`
      : options.baselineAvailable === true
        ? `missing（基线 ${options.baselineBranch} 尚未找到该模块产品文档）`
        : `待确认（尚未读取基线 ${options.baselineBranch}）`
  return {
    ...base,
    ...(readOnly ? { productDoc: false, documentTask: undefined } : {}),
    productCuration: {
      baselineBranch: options.baselineBranch,
      baselineRef: options.baselineRef || '',
      baselineState,
      baselineVersion: options.baseline?.version || '',
      readOnly,
    },
    sources: [...new Set([...(base.sources || []), 'TEST_PROJECT.yaml'])],
    objective: `梳理模块「${module.name || module.moduleId}」的产品文档 ${module.docPath}（基线 ${options.baselineBranch}：${baselineText}）。先读基线文档、当前文档、模块 README、相关需求与代码，给差异/缺口与 12 章草稿；确认后才写文件。`,
    expected: [
      ...base.expected,
      options.baselineAvailable === true
        ? `先读文档基线 ${options.baselineRef || options.baselineBranch} 的模块产品文档（用 git show，不 checkout），再读当前文档、README 与需求台账；代码基线单独确认，代码目录以 TEST_PROJECT.yaml 的 source.repo 为准。`
        : '文档基线待确认，先只读核对文档仓库的配置和实际引用，不把当前工作分支当作基线；代码基线单独确认，代码目录以 TEST_PROJECT.yaml 的 source.repo 为准。',
      '产出差异/缺口表与 12 章草稿；每条功能、规则、权限写代码依据（文件 + 符号，不写行号）；无法从代码或需求确认的写成 Q-xx。',
      readOnly
        ? '该模块文档已 active：本轮只读核对，禁止改写正文；如需变更由人退回 draft 或走文档变更流程。'
        : `用户确认后才写 ${module.docPath}，status 只能 draft/reviewing；不得自行改成 active，评审由人完成。`,
      '不得把实现细节直接写成产品规则；区分已实现行为、疑似缺陷/偏差、计划中行为，无法判断的写待确认；完成后跑产品文档机检。',
    ],
  }
}

/** 空状态唯一出口：项目还没有任何产品文档时，先按模板写第一份。 */
export function firstProductDocHandoff(requirements: readonly RequirementRow[]): ProductDocHandoff {
  const requirementSources = [...new Set(requirements.map(row => row.source).filter(Boolean))]
  return {
    preset: 'requirement-engineer',
    productDoc: true,
    objective: '项目还没有任何产品文档：先加载 product-doc-writing Skill，按 12 章固定骨架与 A/B/C 权限三表为第一个业务模块写产品文档草稿，并和我确认模块归属与文档路径。',
    sources: [...new Set([PRODUCT_DOC_TEMPLATE, ...requirementSources])],
    expected: [
      '按模板 12 章结构给出第一份产品文档草稿与缺口清单：缺失章节、未覆盖需求 ID、待确认问题逐条列出。',
      '不编造模块归属、权限三表与未实现行为：没有依据的条目写「待确认」。',
      '未经用户确认不写文件：第一轮只输出草稿与缺口清单。',
    ],
  }
}

/**
 * 文档显示名：台账没写 H1 时后端的标题会退化成文件名（两份模块文档都叫「产品文档」），
 * 页面补上所在目录作为限定语，保证左侧文档树里的同名文档可区分。
 */
export function documentDisplayTitle(title: string, path: string): string {
  const parts = path.split('/')
  const stem = (parts[parts.length - 1] || '').replace(/\.[^.]+$/, '')
  // 新规范的模块目录不带序号前缀；旧项目仍是 01-需求管理，显示名按人读名去掉前缀。
  const folder = (parts[parts.length - 2] || '').trim().replace(/^\d+\s*[-_.、]\s*/, '')
  const name = (title || '').trim() || stem
  // 模块 README 是需求正文与评审表，标题常与模块同名；不标注会和产品文档混淆。
  if (stem.toLowerCase() === 'readme' && folder && name === folder) return `${name} · 需求正文`
  if (name !== stem) return name
  return folder && folder !== name ? `${name}（${folder}）` : name
}

/**
 * 面包屑：模块文档显示「父模块 › 子模块 › 文件名」，非模块文档归「项目文档」。
 * 页面不把磁盘路径原样露在标题下——路径是实现细节，人读的是模块层级。
 */
export function documentBreadcrumb(path: string): string[] {
  const segments = path.split('/').filter(Boolean)
  if (!segments.length) return []
  const name = segments.pop() as string
  const moduleRoot = ['docs', '功能模块']
  if (moduleRoot.every((segment, index) => segments[index] === segment)) return [...segments.slice(moduleRoot.length), name]
  return ['项目文档', ...(segments[0] === 'docs' ? segments.slice(1) : segments), name]
}

/** 浏览项目产品文档与模块说明：页面只呈现文档本身，状态机检与规范骨架不进入界面。 */
export function ProductDocs({ store, state, onAgent, navigate }: ModuleProps) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [reviewing, setReviewing] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [baselineOpen, setBaselineOpen] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [curating, setCurating] = useState<ProductDocsModule>()
  const projectId = state.filters.projectId
  useEffect(() => { void store.loadDocuments(); void store.loadAssets(); void store.loadProductDocsBaseline() }, [store, projectId])
  const documents = state.documents?.documents || []
  const current = state.document
  const view: ProductDocsView | undefined = productDocsView(state)
  const requirements = state.assets?.requirements || []
  const modules = useMemo(() => sortProductDocModules(view?.modules || []), [view])
  // 已声明但还没有文档的模块必须保留写入口：文档树只列已有文件，缺文档模块会从页面上消失。
  const missingModules = useMemo(() => modules.filter(module => !module.exists), [modules])
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return documents
    return documents.filter(item => item.path.toLowerCase().includes(keyword) || item.title.toLowerCase().includes(keyword) || item.module.toLowerCase().includes(keyword))
  }, [documents, query])
  const visibleMissingModules = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return missingModules
    return missingModules.filter(module => `${module.name} ${module.moduleId} ${module.docPath}`.toLowerCase().includes(keyword))
  }, [missingModules, query])
  // 模块 ID → 人读名与顺序：树里显示 name，顺序取 requirements.yaml 的 modules 数组顺序（不靠目录名前缀）。
  const moduleMeta = useMemo(() => {
    const map = new Map<string, { label: string; order: number }>()
    ;(view?.modules || []).forEach((module, index) => { map.set(module.moduleId, { label: module.name || module.moduleId, order: index }) })
    return map
  }, [view])
  const groups = useMemo(() => {
    const PROJECT_DOCS_GROUP = '项目文档'
    const roots = new Map<string, { label: string; order: number; docs: typeof filtered; subs: Map<string, typeof filtered> }>()
    for (const item of filtered) {
      const moduleId = (item.module || '').trim()
      const slash = moduleId.indexOf('/')
      const top = slash === -1 ? moduleId : moduleId.slice(0, slash)
      const sub = slash === -1 ? '' : moduleId.slice(slash + 1).trim()
      // 只有声明过的模块才单独成组；其余文档（docs/、根级说明）统一归「项目文档」，不把 docs 这类实现路径当组名。
      const meta = top ? moduleMeta.get(top) : undefined
      const key = meta ? top : PROJECT_DOCS_GROUP
      let root = roots.get(key)
      if (!root) {
        root = { label: meta?.label || PROJECT_DOCS_GROUP, order: meta ? meta.order : Number.MAX_SAFE_INTEGER, docs: [], subs: new Map() }
        roots.set(key, root)
      }
      if (!sub || !meta) root.docs.push(item)
      else { const list = root.subs.get(sub) || []; list.push(item); root.subs.set(sub, list) }
    }
    const sortDocs = (list: typeof filtered): typeof filtered => [...list].sort((left, right) => left.path.localeCompare(right.path, 'zh-CN'))
    const orderOf = (parent: string, sub: string): number => moduleMeta.get(`${parent}/${sub}`)?.order ?? Number.MAX_SAFE_INTEGER
    return [...roots.entries()]
      .sort((left, right) => left[1].order - right[1].order || left[1].label.localeCompare(right[1].label, 'zh-CN'))
      .map(([key, root]) => ({
        key,
        name: root.label,
        docs: sortDocs(root.docs),
        children: [...root.subs.entries()]
          .sort((left, right) => orderOf(key, left[0]) - orderOf(key, right[0]) || left[0].localeCompare(right[0], 'zh-CN'))
          .map(([sub, docs]) => ({ key: sub, name: moduleMeta.get(`${key}/${sub}`)?.label || sub, docs: sortDocs(docs) })),
      }))
  }, [filtered, moduleMeta])
  const open = (path: string): void => { void store.readDocument(path) }
  const isDocOpen = (key: string): boolean => !collapsed[key]
  const toggleDoc = (key: string): void => setCollapsed(previous => ({ ...previous, [key]: !previous[key] }))
  const renderDoc = (item: (typeof filtered)[number]) => (
    <li key={item.path}><button className={current?.path === item.path ? 'twb-doc-item twb-doc-item-active' : 'twb-doc-item'} aria-current={current?.path === item.path ? 'true' : undefined} onClick={() => open(item.path)}><span>{documentDisplayTitle(item.title, item.path)}</span><small>{item.path}</small></button></li>
  )
  // 写入入口三处：缺文档模块行、项目还没有产品文档时的首份入口、打开某模块产品文档时的更新入口。
  useEffect(() => {
    setReviewing(false)
    setCommitting(false)
    setHistoryOpen(false)
    setBaselineOpen(false)
  }, [current?.path, state.filters.projectId])
  const currentModule = current ? modules.find(module => module.docPath === current.path) : undefined
  const currentAction = currentModule ? productDocAction(currentModule) : undefined
  const pristine = !state.documentsError && !!view?.available && !!modules.length && !modules.some(module => module.exists)
  const baseline = state.productDocsBaseline
  const baselineOf = (moduleId: string) => baseline?.modules.find(module => module.moduleId === moduleId)
  const baselineMissing = baseline?.modules.filter(module => module.state === 'missing').length ?? 0
  const baselineUnavailable = baseline?.modules.filter(module => module.state === 'unavailable' || module.state === 'invalid').length ?? 0
  const curationFor = (module: ProductDocsModule) => productCurationHandoff(module, requirements, {
    baselineBranch: baseline?.baseline || '待确认',
    baselineRef: baseline?.baselineRef,
    baseline: baselineOf(module.moduleId),
    baselineAvailable: baseline?.available,
  })
  // 只有快照算不出状态时留一行提示：此时不能默认「全部合规」；状态本身不进入页面。
  const statusWarning = (() => {
    if (!view) return <p className="twb-muted twb-product-doc-pending">产品文档状态待确认：当前资产快照还没有产品文档状态；已有文档照常可在下方浏览。</p>
    if (!view.available) return <div className="twb-product-doc-pending"><p className="twb-muted">本次快照没有算出产品文档状态，先按待确认处理。</p>{view.errors.map((message, index) => <p className="twb-muted" key={index}>{message}</p>)}</div>
    const unknown = view.modules.flatMap(module => (module.unknownRequirements || []).map(id => ({ module: module.name || module.moduleId, id })))
    if (unknown.length > 0) {
      const samples = unknown.slice(0, 8).map(item => `${item.module} ${item.id}`).join('、')
      return <p className="twb-muted twb-product-doc-pending">有 {unknown.length} 条草稿需求未纳入产品文档基线（草稿不计入覆盖）：{samples}{unknown.length > 8 ? ' 等' : ''}。</p>
    }
    return null
  })()

  return <>
    {statusWarning}

    <section className="twb-card"><div className="twb-section-head"><div><h2><FileText size={18} />产品文档<Hint text="浏览项目产品文档与模块说明。" /></h2></div><div className="twb-flags">{pristine && <button className="twb-primary" onClick={() => onAgent(firstProductDocHandoff(requirements))}>按模板写第一份产品文档</button>}<button className={pristine ? undefined : 'twb-primary'} disabled={!modules.length} onClick={() => setCurating(modules[0])}><Bot size={15} />Agent 梳理产品</button><button disabled={state.loading.includes('documents')} onClick={() => { void store.loadDocuments(true) }}><RefreshCw size={14} />刷新文档</button><button disabled={!documents.length} onClick={() => onAgent({ preset: 'requirement-engineer', productDoc: true, objective: '梳理项目产品文档与模块 README，指出与当前需求列表不一致或缺失的部分', sources: documents.slice(0, 30).map(item => item.path), expected: ['读取真实文档内容，按模块列出结构、术语与既有约束', '对照需求与功能用例，指出文档缺口、过期表述与冲突', '给出补充或修订建议；未经确认不要修改文档'] })}><Bot size={15} />项目文档体检</button></div></div>
      {baseline ? (baseline.available ? <p className="twb-muted">基线 {baseline.baseline}{baseline.baselineRef && baseline.baselineRef !== baseline.baseline ? `（${baseline.baselineRef}）` : ''}：缺文档 {baselineMissing} 个 · 不可读/不合规 {baselineUnavailable} 个。</p> : <div className="twb-muted twb-product-doc-pending"><p>暂时无法与 Git 基线对比，仍可浏览当前文档。</p>{baseline.errors.length > 0 && <details><summary>查看基线详情</summary><ul>{baseline.errors.map((error, index) => <li key={index}>{error}</li>)}</ul></details>}</div>) : null}
      {state.documentsError && <div className="twb-alert" role="alert"><strong>产品文档读取失败</strong><span>{state.documents ? '下方显示上次成功读取的文档。' : '还不能判断项目是否有文档，请刷新文档重试。'}</span><details><summary>错误详情</summary>{state.documentsError}</details></div>}{!state.documents && state.loading.includes('documents') ? <Loading label="正在读取项目文档…" /> : state.documentsError && !documents.length ? null : !documents.length && !visibleMissingModules.length ? <Empty title="当前未找到产品文档"><p>{state.documents?.warnings.join('；') || '项目内暂未发现可浏览的 Markdown 文档。'}</p><div className="twb-empty-actions"><button className="twb-primary" onClick={() => onAgent(firstProductDocHandoff(requirements))}>按模板写第一份产品文档</button></div></Empty> : <div className="twb-doc-layout twb-doc-split">
        <aside className="twb-doc-tree"><label className="twb-search"><input aria-label="搜索文档" value={query} placeholder="搜索标题或路径" onChange={event => setQuery(event.target.value)} /></label>
          {visibleMissingModules.length > 0 && <div className="twb-doc-group" key="missing-docs"><div className="twb-doc-branch"><span>尚无产品文档</span></div><ul>{visibleMissingModules.map(module => <li key={module.moduleId}><button className="twb-doc-item" aria-label={`为模块 ${module.name || module.moduleId} 梳理产品文档`} onClick={() => setCurating(module)}><span>{module.name || module.moduleId}</span><small>{baselineOf(module.moduleId)?.exists ? `基线已有${baselineOf(module.moduleId)?.version ? ` ${baselineOf(module.moduleId)?.version}` : ''}，点击梳理` : '尚无文档，点击梳理'}</small></button></li>)}</ul></div>}
          {groups.map(root => <div className="twb-doc-group" key={root.key}><button type="button" className="twb-doc-branch" aria-expanded={isDocOpen(root.key)} onClick={() => toggleDoc(root.key)}><ChevronRight size={13} className={isDocOpen(root.key) ? 'twb-doc-chevron twb-doc-chevron-open' : 'twb-doc-chevron'} /><span>{root.name}</span><small>{root.docs.length + root.children.reduce((count, child) => count + child.docs.length, 0)}</small></button>{isDocOpen(root.key) && <>{!!root.docs.length && <ul>{root.docs.map(renderDoc)}</ul>}{root.children.map(child => { const childKey = `${root.key}/${child.key}`; return <div className="twb-doc-subgroup" key={childKey}><button type="button" className="twb-doc-branch twb-doc-branch-sub" aria-expanded={isDocOpen(childKey)} onClick={() => toggleDoc(childKey)}><ChevronRight size={13} className={isDocOpen(childKey) ? 'twb-doc-chevron twb-doc-chevron-open' : 'twb-doc-chevron'} /><span>{child.name}</span><small>{child.docs.length}</small></button>{isDocOpen(childKey) && <ul>{child.docs.map(renderDoc)}</ul>}</div>})}</>}</div>)}
          {!filtered.length && !visibleMissingModules.length && <p className="twb-muted">没有匹配的文档。</p>}
          {!!state.documents?.errors.length && <details className="twb-asset-warnings"><summary>文档提示 ({state.documents.errors.length})</summary>{state.documents.errors.map((message, index) => <p key={index}>{message}</p>)}</details>}
        </aside>
        <article className="twb-doc-body">{!current ? <Empty title="选择左侧文档开始阅读"><p>文档内容将在这里显示。</p></Empty> : state.loading.includes('document') && !current.content ? <Loading label="正在读取文档…" /> : <><header className="twb-doc-head"><h3>{documentDisplayTitle(current.title, current.path)}</h3><p className="twb-muted"><span className="twb-doc-breadcrumb">{documentBreadcrumb(current.path).join(' › ')}</span> · {Math.max(1, Math.round(current.bytes / 1024))} KiB</p>{current.truncated && <p className="twb-muted">文档较大，当前显示部分内容。</p>}<details key={current.path} className="twb-doc-review-tools"><summary>审阅与版本 · {documentDisplayTitle(current.title, current.path)}</summary><div className="twb-inline-actions">{currentModule && currentAction && <><button className="twb-link" disabled={currentAction.disabled} onClick={() => setCurating(currentModule)}><Bot size={13} />{currentAction.label}</button>{currentModule.status === 'active' && <button className="twb-link" onClick={() => setCurating(currentModule)}><Bot size={13} />Agent 核对产品</button>}</>}{currentModule && <button className="twb-link" onClick={() => setReviewing(true)}><ShieldCheck size={13} />{currentModule.status === 'active' ? '重新评审' : '评审产品文档'}</button>}{currentModule && <button className="twb-link" onClick={() => setCommitting(true)}><GitCommitHorizontal size={13} />提交文档</button>}{currentModule && <button className="twb-link" onClick={() => setBaselineOpen(true)}><GitCompareArrows size={13} />基线差异</button>}{currentModule && <button className="twb-link" onClick={() => setHistoryOpen(true)}><History size={13} />版本历史</button>}<button className="twb-link" onClick={() => onAgent({ preset: 'requirement-engineer', objective: `基于文档 ${current.path} 评估对现有需求与用例的影响`, sources: [current.path], expected: ['读取该文档全文，提炼约束、术语与验收要点', '对照需求与功能用例，指出受影响的条目', '给出可执行建议；未经确认不修改文档与需求'] })}><Bot size={13} />评估影响</button><button className="twb-link" onClick={() => { store.setViewFilter('ui-design-assets', { query: current.path, status: 'product_document' }); navigate('ui-design-assets') }}>查看关联设计</button></div></details><button className="twb-link" onClick={() => store.closeDocument()}>关闭</button></header><Markdown content={current.content} dedupeTitle={current.title} /></>}</article>
      </div>}
    </section>
    {reviewing && current && currentModule && <ProductDocReviewDialog store={store} module={currentModule} document={current} onClose={() => setReviewing(false)} />}
    {committing && currentModule && <ProductDocCommitDialog store={store} module={currentModule} onClose={() => setCommitting(false)} />}
    {baselineOpen && current && currentModule && <DocumentBaselineDialog store={store} path={current.path} title={documentDisplayTitle(current.title, current.path)} onClose={() => setBaselineOpen(false)} />}
    {historyOpen && current && currentModule && <DocumentHistoryDialog store={store} path={current.path} title={documentDisplayTitle(current.title, current.path)} onClose={() => setHistoryOpen(false)} />}
    {curating && <ProductCurationDialog modules={modules} baseline={baseline} requirements={requirements} initialModuleId={curating.moduleId} onStart={module => onAgent(curationFor(module))} onClose={() => setCurating(undefined)} />}
  </>
}
