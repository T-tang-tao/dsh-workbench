import React, { useEffect } from 'react'
import { ArrowRight, FolderKanban, Settings2, TriangleAlert } from 'lucide-react'
import { Empty, Loading, Metric, type ModuleProps, type Tone } from '../ui.js'
import type { SectionId } from '../navigation.js'

/** 来源缺失时显示「暂不可用」，避免把未知数据误认为 0。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

/** 指标取值：null/undefined 表示来源未提供或读取失败。 */
function metricValue(value: number | null | undefined, title: string): React.ReactNode { return value === null || value === undefined ? <Unknown title={title} /> : value }

interface MetricEntry { label: string; value: number | null | undefined; note: string; tone: Tone; page: SectionId; review?: boolean; automationTab?: 'api' | 'business' }

/** 项目概览。 */
export function Dashboard({ store, state, navigate }: ModuleProps) {
  const projectId = state.filters.projectId
  const project = state.project?.project ?? state.workspace?.projects.find(row => row.id === projectId)
  // 项目切换期间只使用当前项目的快照。
  const assets = state.assets?.projectId === projectId ? state.assets : undefined
  const documents = state.documents?.projectId === projectId ? state.documents : undefined
  const summary = assets?.summary
  // 读取不完整时不展示容易误读的指标。
  const degraded = !!assets?.errors.length
  const loading = state.loading.includes('assets') || state.loading.includes('project')
  useEffect(() => {
    if (!projectId) return
    const snapshot = store.getSnapshot()
    if (snapshot.assets?.projectId !== projectId) void store.loadAssets()
    if (snapshot.documents?.projectId !== projectId) void store.loadDocuments()
  }, [store, projectId])

  /** 切到当前项目内的目标子页。 */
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

  /** 聚焦内容顶部的项目选择器。 */
  const focusSwitcher = (): void => {
    const select = typeof document === 'undefined' ? null : document.querySelector<HTMLSelectElement>('select[aria-label="当前项目"]')
    if (!select) { store.notify('项目切换入口在内容顶部的「当前项目」下拉菜单。'); return }
    select.focus()
  }

  const unknownTitle = degraded ? '项目数据读取失败，数字不可信' : '项目数据暂不可用'
  const count = (value: number | null | undefined): number | null | undefined => (degraded ? undefined : value)
  const noteOf = (note: string): string => (degraded ? '项目数据读取失败，数字不可用' : note)
  const openDefects = count(summary?.openDefects)

  const metrics: readonly MetricEntry[] = [
    { label: '功能用例', value: count(summary?.functionalCases), note: '已登记', tone: 'blue', page: 'cases' },
    { label: '待评审功能用例', value: count(summary?.pendingReviews), note: '待工程师评审', tone: 'amber', page: 'cases', review: true },
    { label: '接口定义', value: count(summary?.apiDefinitions), note: '已登记', tone: 'blue', page: 'automation', automationTab: 'api' },
    { label: '单接口用例', value: count(summary?.apiCases), note: '已登记', tone: 'blue', page: 'automation', automationTab: 'api' },
    { label: '业务场景', value: count(summary?.businessScenarios), note: '多接口编排', tone: 'purple', page: 'automation', automationTab: 'business' },
    { label: '版本测试计划', value: count(summary?.testPlans), note: '待执行', tone: 'amber', page: 'changes' },
    { label: '缺陷数', value: count(summary?.defects), note: openDefects === undefined || openDefects === null ? '未关闭数量未知' : `未关闭 ${openDefects} 项`, tone: 'red', page: 'defects' },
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
      : <section className="twb-card"><Empty title="尚未选择项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button>}><p>请选择一个项目，或新建、接入项目。</p></Empty></section>}
  </div>

  const documentCount = documents?.documents.length
  // 需求为空时直接引导到需求页。
  const requirementCount = count(summary?.requirements)
  const requirementValue: React.ReactNode = requirementCount === 0 ? '尚无需求' : metricValue(requirementCount, '需求数量暂不可用')
  const requirementNote = requirementCount === 0
    ? '尚无需求，可前往需求列表创建或导入'
    : requirementCount === undefined || requirementCount === null || !assets?.summary
      ? '需求列表暂不可用'
      : `验收标准覆盖 ${summary?.coveredAcceptanceCriteria}/${summary?.acceptanceCriteria}`

  return <div className="twb-module twb-project-workbench">
    <section className="twb-project-overview" aria-label="项目概览">
      <div className="twb-section-head">
        <h2><FolderKanban size={18} />{project.name || project.id}</h2>
        <div className="twb-flags">
          <button onClick={focusSwitcher}>切换项目</button>
          <button disabled={!state.workspace?.configured} onClick={() => navigate('config')}><Settings2 size={14} />项目配置</button>
        </div>
      </div>
      <details className="twb-identity"><summary>项目信息</summary><code>{project.id}</code><code>{project.path}</code></details>
    </section>

    {!assets && loading ? <Loading label="正在读取当前项目数据…" /> : <>
      {degraded && <div className="twb-alert" role="alert"><strong>当前项目数据存在读取问题</strong>{assets!.errors.map((message, index) => <p key={index}>{message}</p>)}<button onClick={() => { void store.loadAssets(true) }}>重试读取</button></div>}
      <section className="twb-overview twb-overview-projects" aria-label="当前项目数据统计">
        {metrics.map(metric => <Metric key={metric.label} label={metric.label} value={metricValue(metric.value, unknownTitle)} note={noteOf(metric.note)} tone={metricTone(metric.value, metric.tone)} onClick={known(metric.value) ? () => drill(metric.page, 'review' in metric && !!metric.review, 'automationTab' in metric ? metric.automationTab : undefined) : undefined} />)}
      </section>
      {!assets && <p className="twb-hint" role="status">部分项目数据尚未读取，暂不可用的指标不会按 0 计算。</p>}
      {!!assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据读取提示 ({assets.warnings.length})</summary>{assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    </>}

    <section className="twb-card" aria-label="风险与待处理">
      <div className="twb-section-head"><div><h2><TriangleAlert size={18} />风险与待处理</h2></div></div>
      {degraded
        ? <p className="twb-muted">当前项目数据读取失败，风险暂不可用。</p>
        : !summary
          ? <p className="twb-muted">{loading ? '正在读取当前项目数据…' : '项目数据暂不可用，风险信息暂时无法显示。'}</p>
          : !risks.length
            ? <p className="twb-muted">当前没有待处理风险。</p>
            : <ul className="twb-flags twb-risk-list">{risks.map(risk => <li key={risk.label}><button className="twb-link" onClick={() => drill(risk.page, !!risk.review)}>{risk.label}<ArrowRight size={13} /></button></li>)}</ul>}
    </section>

    <section className="twb-card" aria-label="项目内容">
      <div className="twb-section-head"><div><h2>项目内容</h2></div></div>
      <div className="twb-overview">
        <Metric label="产品文档" value={documentCount === undefined ? <Unknown title="项目文档暂不可用" /> : documentCount} note={documentCount === undefined ? '暂不可用' : `${documentCount} 篇文档`} tone={metricTone(documentCount, 'blue')} onClick={() => navigate('docs')} />
        <Metric label="需求列表" value={requirementValue} note={requirementNote} tone={metricTone(requirementCount, 'purple')} onClick={() => navigate('requirements')} />
        <Metric label="项目资料" value="查看" note="需求文档、表格与截图" tone="gray" onClick={() => navigate('files')} />
      </div>
    </section>
  </div>
}
