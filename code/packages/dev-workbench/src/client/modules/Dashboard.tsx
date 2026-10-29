import React, { useEffect } from 'react'
import { ArrowRight, FolderKanban, Settings2, TriangleAlert } from 'lucide-react'
import { Badge, Empty, Loading, Metric, type ModuleProps, type Tone } from '../ui.js'
import type { SectionId } from '../navigation.js'

/** 未知口径显示「暂不可用」，与真实 0 严格区分：需求 4.3 明确禁止用 0 代替未知数据。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

/** 指标取值：null/undefined 表示来源未提供或读取失败，必须与真实的 0 区分开。 */
function metricValue(value: number | null | undefined, title: string): React.ReactNode { return value === null || value === undefined ? <Unknown title={title} /> : value }

interface MetricEntry { label: string; value: number | null | undefined; note: string; tone: Tone; page: SectionId; review?: boolean; automationTab?: 'api' | 'business' }

/**
 * 项目概览（单项目工作台）：只展示当前项目的数据，不再做跨项目合并。
 * 数字全部来自当前项目的资产快照（runtime asset_view 的 summary），未接入或读取失败时显示「暂不可用」，
 * 不把未知换算成 0；只有数据来源明确、确实能定位到当前项目数据的目标才渲染成按钮。
 */
export function Dashboard({ store, state, navigate }: ModuleProps) {
  const projectId = state.filters.projectId
  const project = state.project?.project ?? state.workspace?.projects.find(row => row.id === projectId)
  // 资产与文档快照都带 projectId：切换项目期间旧项目的数字不能继续挂在当前项目头上。
  const assets = state.assets?.projectId === projectId ? state.assets : undefined
  const documents = state.documents?.projectId === projectId ? state.documents : undefined
  const summary = assets?.summary
  // 读取出现过错误的快照只能证明「读到了一部分」：继续展示数字会让人把缺项当成真实 0。
  const degraded = !!assets?.errors.length
  const loading = state.loading.includes('assets') || state.loading.includes('project')
  useEffect(() => {
    if (!projectId) return
    const snapshot = store.getSnapshot()
    if (snapshot.assets?.projectId !== projectId) void store.loadAssets()
    if (snapshot.documents?.projectId !== projectId) void store.loadDocuments()
  }, [store, projectId])

  /** 切到当前项目内的目标子页；切换项目一律先设置项目上下文，避免点到别的项目的数据。 */
  const drill = (page: SectionId, review = false, automationTab?: 'api' | 'business'): void => {
    const enter = (): void => {
      if (review) { store.setCaseTab('functional'); store.setViewFilter('functional', { query: '', module: '', status: 'pending-review', priority: '' }) }
      if (automationTab) store.setAutomationTab(automationTab === 'business' ? 'scenario' : 'api')
      navigate(page)
    }
    const current = store.getSnapshot()
    if (current.filters.projectId === projectId) { enter(); return }
    void store.selectProject(projectId).then(enter)
  }

  /** 切换入口：项目下拉固定在内容导航里，头部只做聚焦，避免同页出现两个含义重复的选择器。 */
  const focusSwitcher = (): void => {
    const select = typeof document === 'undefined' ? null : document.querySelector<HTMLSelectElement>('select[aria-label="当前项目"]')
    if (!select) { store.notify('项目切换入口在内容顶部的「当前项目」下拉菜单。'); return }
    select.focus()
  }

  const unknownTitle = degraded ? '当前项目资产存在读取错误，数字不可信' : '当前项目资产未读取成功，或该口径暂无可信来源'
  const count = (value: number | null | undefined): number | null | undefined => (degraded ? undefined : value)
  const noteOf = (note: string): string => (degraded ? '资产读取失败，数字不可用' : note)
  const openDefects = count(summary?.openDefects)

  const metrics: readonly MetricEntry[] = [
    { label: '功能用例', value: count(summary?.functionalCases), note: '当前项目已登记的功能测试设计', tone: 'blue', page: 'cases' },
    { label: '待评审功能用例', value: count(summary?.pendingReviews), note: '尚未经工程师评审的功能用例', tone: 'amber', page: 'cases', review: true },
    { label: '接口 API', value: count(summary?.apiDefinitions), note: '当前项目的接口定义', tone: 'blue', page: 'automation', automationTab: 'api' },
    { label: '接口 CASE', value: count(summary?.apiCases), note: '单接口自动化用例', tone: 'blue', page: 'automation', automationTab: 'api' },
    { label: '接口场景', value: count(summary?.businessScenarios), note: '业务接口编排场景', tone: 'purple', page: 'automation', automationTab: 'business' },
    { label: '测试计划', value: count(summary?.testPlans), note: '未归档的版本测试计划', tone: 'amber', page: 'changes' },
    { label: '缺陷数', value: count(summary?.defects), note: openDefects === undefined || openDefects === null ? '未关闭数量暂不可用' : `其中未关闭 ${openDefects} 项`, tone: 'red', page: 'defects' },
  ]

  const known = (value: number | null | undefined): boolean => typeof value === 'number'
  const risks: readonly { label: string; page: SectionId; review?: boolean }[] = summary && !degraded ? [
    ...(summary.highRiskUncovered > 0 ? [{ label: `${summary.highRiskUncovered} 条高风险需求未覆盖用例`, page: 'requirements' as SectionId }] : []),
    ...(summary.openDefects > 0 ? [{ label: `${summary.openDefects} 个缺陷未关闭`, page: 'defects' as SectionId }] : []),
    ...((summary.pendingReviews ?? 0) > 0 ? [{ label: `${summary.pendingReviews} 个功能用例待评审`, page: 'cases' as SectionId, review: true }] : []),
    ...((summary.openFeedback ?? 0) > 0 ? [{ label: `${summary.openFeedback} 条问题反馈待处理`, page: 'feedback' as SectionId }] : []),
    ...((summary.openProposals ?? 0) > 0 ? [{ label: `${summary.openProposals} 份技术方案待定稿`, page: 'proposals' as SectionId }] : []),
  ] : []

  if (!projectId || !project) return <div className="twb-module twb-project-workbench">
    {state.loading.includes('project') || state.loading.includes('workspace')
      ? <Loading label="正在读取当前项目…" />
      : <section className="twb-card"><Empty title="尚未选择项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectDialog('create')}>新建项目</button>}><p>项目概览只展示单个项目的数据。请先在内容顶部的「当前项目」下拉菜单中选择一个项目，或新建、接入一个项目。</p></Empty></section>}
  </div>

  const documentCount = documents?.documents.length
  // 需求为真实 0 时给引导式空状态，而不是在入口上摆一个 0 让人误以为「有 0 条」。
  const requirementCount = count(summary?.requirements)
  const requirementValue: React.ReactNode = requirementCount === 0 ? '尚无需求' : metricValue(requirementCount, '当前项目需求台账未读取成功')
  const requirementNote = requirementCount === 0
    ? '尚无需求，可前往需求列表创建或导入'
    : requirementCount === undefined || requirementCount === null || !assets?.summary
      ? '需求台账暂不可用'
      : `验收标准覆盖 ${summary?.coveredAcceptanceCriteria}/${summary?.acceptanceCriteria}`

  return <div className="twb-module twb-project-workbench">
    <section className="twb-project-overview" aria-label="项目概览">
      <div className="twb-section-head">
        <h2><FolderKanban size={18} />{project.name || project.id}</h2>
        <div className="twb-flags">
          <Badge tone="blue">项目 {project.id}</Badge>
          <span className="twb-muted" title="TEST_PROJECT.yaml 没有生命周期或归档字段">状态 · <Unknown title="TEST_PROJECT.yaml 没有生命周期或归档字段，不虚构归档状态" /></span>
          <button onClick={focusSwitcher}>切换项目</button>
          <button disabled={!state.workspace?.configured} onClick={() => navigate('config')}><Settings2 size={14} />项目配置</button>
        </div>
      </div>
      <p className="twb-muted">工作目录 · <code>{project.path}</code></p>
      <p className="twb-hint">本页只汇总当前项目的数据；跨项目概览在「工作驾驶舱」。</p>
    </section>

    {!assets && loading ? <Loading label="正在读取当前项目资产…" /> : <>
      {degraded && <div className="twb-alert" role="alert"><strong>当前项目资产存在读取问题</strong>{assets!.errors.map((message, index) => <p key={index}>{message}</p>)}<button onClick={() => { void store.loadAssets(true) }}>重试读取</button></div>}
      <section className="twb-overview twb-overview-projects" aria-label="当前项目测试资产统计">
        {metrics.map(metric => <Metric key={metric.label} label={metric.label} value={metricValue(metric.value, unknownTitle)} note={noteOf(metric.note)} tone={metricTone(metric.value, metric.tone)} onClick={known(metric.value) ? () => drill(metric.page, 'review' in metric && !!metric.review, 'automationTab' in metric ? metric.automationTab : undefined) : undefined} />)}
      </section>
      {!assets && <p className="twb-hint" role="status">当前项目资产尚未读取成功：以上指标显示为「暂不可用」，不以 0 代替未知数据。</p>}
      {degraded && <p className="twb-hint" role="status">资产读取不完整时不再展示任何数字，重新读取成功后才恢复；错误明细见上方提示。</p>}
      {!!assets?.warnings.length && <details className="twb-asset-warnings"><summary>资产读取提示 ({assets.warnings.length})</summary>{assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    </>}

    <section className="twb-card" aria-label="风险与待处理">
      <div className="twb-section-head"><div><h2><TriangleAlert size={18} />风险与待处理</h2><p className="twb-muted">只取当前项目资产台账里已有的风险口径；本期没有跨模块统一待办来源，因此不额外聚合其他模块的待办。</p></div></div>
      {degraded
        ? <p className="twb-muted">当前项目资产存在读取错误，风险口径暂不可用。</p>
        : !summary
          ? <p className="twb-muted">{loading ? '正在读取当前项目资产…' : '当前项目资产尚未读取成功，风险口径暂不可用。'}</p>
          : !risks.length
            ? <p className="twb-muted">当前项目无已知风险：高风险需求均有覆盖，且没有未关闭缺陷、待评审用例、未处理反馈或未定稿方案。</p>
            : <ul className="twb-flags twb-risk-list">{risks.map(risk => <li key={risk.label}><button className="twb-link" onClick={() => drill(risk.page, !!risk.review)}>{risk.label}<ArrowRight size={13} /></button></li>)}</ul>}
    </section>

    <section className="twb-card" aria-label="项目资产">
      <div className="twb-section-head"><div><h2>项目资产</h2><p className="twb-muted">进入当前项目的资料与需求；数字只来自已读取的真实来源，未读取或读取不完整的来源显示「暂不可用」。</p></div></div>
      <div className="twb-overview">
        <Metric label="产品文档" value={documentCount === undefined ? <Unknown title="项目文档列表尚未读取成功" /> : documentCount} note={documentCount === undefined ? '文档来源暂不可用' : `docs/ 与模块文档，共 ${documentCount} 篇`} tone={metricTone(documentCount, 'blue')} onClick={() => navigate('docs')} />
        <Metric label="需求列表" value={requirementValue} note={requirementNote} tone={metricTone(requirementCount, 'purple')} onClick={() => navigate('requirements')} />
        <Metric label="文件管理" value={<Unknown title="项目资料列表只在「文件管理」页读取，这里不预统计" />} note="上传的需求文档、表格与截图" tone="gray" onClick={() => navigate('files')} />
      </div>
    </section>
  </div>
}
