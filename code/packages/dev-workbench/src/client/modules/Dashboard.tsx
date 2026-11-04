import React, { useEffect } from 'react'
import { ArrowRight, Compass, FolderKanban, TriangleAlert } from 'lucide-react'
import { Card, Empty, Loading, Metric, type ModuleProps, type Tone } from '../ui.js'
import type { SectionId } from '../navigation.js'
import { lifecycleOf } from '../projections.js'
import { gateSummary, stageProgress, type StageAction, type StageState } from '../stages.js'

/** 阶段卡里每个状态给一个短标签：只有「可跳过 / 待确认」需要文字说明，其余靠样式与顺序表达。 */
const STAGE_STATE_LABELS: Partial<Record<StageState, string>> = { skipped: '可跳过', unknown: '待确认' }

/** 来源缺失时显示「暂不可用」，避免把未知数据误认为 0。 */
function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }

function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }

/** 指标取值：null/undefined 表示来源未提供或读取失败。 */
function metricValue(value: number | null | undefined, title: string): React.ReactNode { return value === null || value === undefined ? <Unknown title={title} /> : value }

interface MetricEntry { label: string; value: number | null | undefined; note: string; tone: Tone; page: SectionId; review?: boolean; automationTab?: 'api' | 'business' }

/** 单项目总览区块：由工作驾驶舱在「总览范围 = 某个项目」时渲染。 */
export function Dashboard({ store, state, navigate }: Pick<ModuleProps, 'store' | 'state' | 'navigate'>) {
  const projectId = state.filters.projectId
  const project = state.project?.project ?? state.workspace?.projects.find(row => row.id === projectId)
  // 项目切换期间只使用当前项目的快照。
  const assets = state.assets?.projectId === projectId ? state.assets : undefined
  const documents = state.documents?.projectId === projectId ? state.documents : undefined
  const summary = assets?.summary
  // 需求行用于区分基线（active）与待评审（draft）；summary 只有总数。
  const requirements = assets?.requirements || []
  const baselines = requirements.filter(row => row.status === 'active').length
  // 读取不完整时不展示容易误读的指标。
  const degraded = !!assets?.errors.length
  // 项目级研发模式来自项目清单快照：none 时整个项目跳过方案与开发阶段。
  const development = state.project?.development ?? 'required'
  // 主流程阶段只由当前项目快照推导，不落状态；数据不可用时不给阶段结论。
  const stage = stageProgress(assets, development)
  // 门禁与阶段分开：门禁答「基线是否达标」，阶段答「下一步做什么」，两者可以同时为真。
  const gates = gateSummary(assets)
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

  /** 阶段主按钮：先把目标页的筛选按阶段结论收窄，再切页。 */
  const startStage = (action: StageAction): void => {
    if (action.lifecycle) store.setViewFilter('requirements', { query: '', module: '', status: '', priority: '', lifecycle: action.lifecycle })
    drill(action.page, !!action.review)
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
    ...((summary.openFeedback ?? 0) > 0 ? [{ label: `${summary.openFeedback} 条 Issues 待处理`, page: 'feedback' as SectionId }] : []),
    ...((summary.openProposals ?? 0) > 0 ? [{ label: `${summary.openProposals} 份技术方案待定稿`, page: 'proposals' as SectionId }] : []),
  ] : []

  if (!projectId || !project) return <div className="twb-project-workbench">
    {state.loading.includes('project') || state.loading.includes('workspace')
      ? <Loading label="正在读取当前项目…" />
      : <Card body={false}><Empty title="尚未选择项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button>}><p>请选择一个项目，或新建、接入项目。</p></Empty></Card>}
  </div>

  const documentCount = documents?.documents.length
  // 需求口径：summary.requirements 只算基线（覆盖率分母），草稿不进基线但必须看得见——
  // 否则阶段卡说「还有 N 条需求没有进入基线」时，同一页却写着「尚无需求 / 需求 0 条」。
  const requirementCount = count(summary?.requirements)
  const draftRequirements = degraded ? 0 : requirements.filter(row => lifecycleOf(row.status) === 'draft').length
  const requirementLedger = degraded ? undefined : Math.max(summary?.requirements ?? 0, requirements.length)
  const hasDrafts = !!draftRequirements && requirementLedger !== undefined
  // 需求为空时直接引导到需求页。
  const requirementValue: React.ReactNode = hasDrafts
    ? metricValue(requirementLedger, '需求数量暂不可用')
    : requirementCount === 0 ? '尚无需求' : metricValue(requirementCount, '需求数量暂不可用')
  const requirementNote = !hasDrafts && requirementCount === 0
    ? '尚无需求，可前往需求列表创建或导入'
    : requirementCount === undefined || requirementCount === null || !assets?.summary
      ? '需求列表暂不可用'
      : `基线 ${baselines} · 待评审启用 ${Math.max(requirements.length - baselines, 0)}${hasDrafts ? '（草稿不计入基线）' : ''} · 验收标准覆盖 ${summary?.coveredAcceptanceCriteria}/${summary?.acceptanceCriteria}`

  return <div className="twb-project-workbench">
    <section className="twb-project-overview" aria-label="项目概览">
      <div className="twb-section-head">
        <div>
          <h2><FolderKanban size={18} />{project.name || project.id}</h2>
          <p className="twb-muted">当前总览范围只包含这个项目；切换请用上方的「总览范围」。</p>
        </div>
      </div>
      <details className="twb-identity"><summary>项目信息</summary><code>{project.id}</code><code>{project.path}</code></details>
    </section>

    <section className="twb-card twb-stage-card" aria-label="当前阶段与下一步">
      <div className="twb-section-head">
        <div>
          <h2><Compass size={18} />当前阶段</h2>
          <p className="twb-stage-headline">{stage.headline}</p>
          <p className="twb-muted">{stage.detail}</p>
          {development === 'none' && <p className="twb-muted">本项目在「项目配置 → 研发模式」标记为不需要开发：方案与开发阶段整段跳过。</p>}
        </div>
        {stage.action && <button className="twb-primary" aria-label={`当前阶段下一步：${stage.action.label}`} onClick={() => startStage(stage.action!)}>{stage.action.label}<ArrowRight size={13} /></button>}
      </div>
      <div className={`twb-stage-gates twb-gate-${gates.state}`} aria-label="质量门禁">
        {gates.state === 'unknown'
          ? <p>质量门禁：待确认</p>
          : gates.state === 'pass'
            ? <p>质量门禁 PASS{!degraded && assets?.summary ? <span className="twb-muted"> · 只看已启用需求 {baselines} 条{hasDrafts ? `，草稿 ${draftRequirements} 条待评审` : ''}</span> : null}</p>
            : <details><summary>质量门禁 FAIL · {gates.failures.length} 项</summary>{gates.failures.map((message, index) => <p key={index}>{message}</p>)}</details>}
      </div>
      <ol className="twb-stage-strip">{stage.steps.map(step => <li key={step.id} className={`twb-stage twb-stage-${step.state}`} aria-current={step.id === stage.current ? 'step' : undefined}>{step.label}{STAGE_STATE_LABELS[step.state] && <small className="twb-stage-note">{STAGE_STATE_LABELS[step.state]}</small>}</li>)}</ol>
    </section>

    {!assets && loading ? <Loading label="正在读取当前项目数据…" /> : <>
      {degraded && <div className="twb-alert" role="alert"><strong>当前项目数据存在读取问题</strong>{assets!.errors.map((message, index) => <p key={index}>{message}</p>)}<button onClick={() => { void store.loadAssets(true) }}>重试读取</button></div>}
      <section className="twb-overview twb-overview-projects" aria-label="当前项目数据统计">
        {metrics.map(metric => <Metric key={metric.label} label={metric.label} value={metricValue(metric.value, unknownTitle)} note={noteOf(metric.note)} tone={metricTone(metric.value, metric.tone)} onClick={known(metric.value) ? () => drill(metric.page, 'review' in metric && !!metric.review, 'automationTab' in metric ? metric.automationTab : undefined) : undefined} />)}
      </section>
      {!assets && <p className="twb-hint" role="status">部分项目数据尚未读取，暂不可用的指标不会按 0 计算。</p>}
      {!!assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据读取提示 ({assets.warnings.length})</summary>{assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    </>}

    <Card label="风险与待处理" title="风险与待处理" icon={<TriangleAlert size={18} />}>
      {degraded
        ? <p className="twb-muted">当前项目数据读取失败，风险暂不可用。</p>
        : !summary
          ? <p className="twb-muted">{loading ? '正在读取当前项目数据…' : '项目数据暂不可用，风险信息暂时无法显示。'}</p>
          : !risks.length
            ? <p className="twb-muted">当前没有待处理风险。</p>
            : <ul className="twb-flags twb-risk-list">{risks.map(risk => <li key={risk.label}><button className="twb-link" onClick={() => drill(risk.page, !!risk.review)}>{risk.label}<ArrowRight size={13} /></button></li>)}</ul>}
    </Card>

    <Card label="项目内容" title="项目内容">
      <div className="twb-overview">
        <Metric label="产品文档" value={documentCount === undefined ? <Unknown title="项目文档暂不可用" /> : documentCount} note={documentCount === undefined ? '暂不可用' : `${documentCount} 篇文档`} tone={metricTone(documentCount, 'blue')} onClick={() => navigate('docs')} />
        <Metric label="需求列表" value={requirementValue} note={requirementNote} tone={metricTone(hasDrafts ? requirementLedger : requirementCount, 'purple')} onClick={() => navigate('requirements')} />
        <Metric label="项目资料" value="查看" note="需求文档、表格与截图" tone="gray" onClick={() => navigate('files')} />
      </div>
    </Card>
  </div>
}
