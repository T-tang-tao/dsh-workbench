import React, { useEffect, useState } from 'react'
import { ArrowRight, Compass, FolderKanban, GitBranch, TriangleAlert } from 'lucide-react'
import { Badge, Card, Empty, Loading, Metric, type ModuleProps, type Tone } from '../ui.js'
import type { SectionId } from '../navigation.js'
import { lifecycleOf } from '../projections.js'
import { splitAssetErrors } from '../asset-diagnostics.js'
import { gateSummary, stageProgress, stageSignals, STAGE_TARGETS, type StageAction, type StageState } from '../stages.js'
import { ENTRY_CARDS } from '../entryCards.js'
import type { CollaborationRepoView, RequirementChange } from '../../shared/api.js'
import { ProjectOnboarding } from './ProjectOnboarding.js'
import { PushBranchDialog } from './PushBranchDialog.js'
import { CreatePrDialog } from './CreatePrDialog.js'
import { PrStatusDialog } from './PrStatusDialog.js'
import { SyncBaselineDialog } from './SyncBaselineDialog.js'

/** 台账变更动作与需求状态都来自 YAML 的英文枚举，页面上统一翻成中文，避免中英混排。 */
const CHANGE_ACTION_LABELS: Record<string, string> = { created: '创建', updated: '更新', activated: '启用', archived: '归档', superseded: '替代', reviewed: '评审', rejected: '驳回', reopened: '重开' }
const CHANGE_STATUS_LABELS: Record<string, string> = { draft: '草稿', review: '待评审', active: '基线', superseded: '已被替代', rejected: '已否决', archived: '已归档' }

/** 变更摘要：动作一定翻译；来源状态为空时不要渲染「· →」，否则会出现“created ·  → draft”这类粘连。 */
export function changeSummary(change: RequirementChange): string {
  const label = (value: string, map: Record<string, string>): string => { const raw = (value || '').trim(); return map[raw.toLowerCase()] || raw }
  const action = label(change.action, CHANGE_ACTION_LABELS)
  const from = label(change.from, CHANGE_STATUS_LABELS)
  const to = label(change.to, CHANGE_STATUS_LABELS)
  if (from && to) return `${action} · ${from} → ${to}`
  if (to) return `${action} → ${to}`
  return action
}

/** 阶段条里只有「待确认」需要文字说明，其余靠样式与顺序表达。 */
const STAGE_STATE_LABELS: Partial<Record<StageState, string>> = { unknown: '待确认' }

/** 统一仓库只显示一张卡：资产与代码在同一仓库时不重复成两张。 */
export function collaborationRepoLabel(kinds: readonly string[]): string {
  const assets = kinds.includes('assets')
  const code = kinds.includes('code')
  if (assets && code) return '资产与代码仓库'
  return code ? '代码仓库' : '资产仓库'
}

function Unknown({ title }: { title?: string }) { return <span className="twb-muted" title={title}>暂不可用</span> }
function metricTone(value: number | null | undefined, tone: Tone): Tone { return value === null || value === undefined ? 'gray' : value > 0 ? tone : 'gray' }
function metricValue(value: number | null | undefined, title: string): React.ReactNode { return value === null || value === undefined ? <Unknown title={title} /> : value }

interface MetricEntry { label: string; value: number | null | undefined; note: string; tone: Tone; page: SectionId; review?: boolean; automationTab?: 'api' | 'business' }

/**
 * 产品生命线：项目主视图。
 * 只回答「产品走到哪、卡在哪、下一步做什么」，阶段只由资产快照推导，页面不落状态、不新增台账。
 */
export function ProjectLifecycle({ store, state, navigate }: Pick<ModuleProps, 'store' | 'state' | 'navigate'>) {
  const projectId = state.filters.projectId
  const project = state.project?.project ?? state.workspace?.projects.find(row => row.id === projectId)
  const assets = state.assets?.projectId === projectId ? state.assets : undefined
  const documents = state.documents?.projectId === projectId ? state.documents : undefined
  const summary = assets?.summary
  const requirements = assets?.requirements || []
  const baselines = requirements.filter(row => lifecycleOf(row.status) === 'active').length
  const { caseValidation, readErrors } = splitAssetErrors(assets?.errors ?? [])
  const degraded = readErrors.length > 0
  const readable = assets && caseValidation.length ? { ...assets, errors: readErrors } : assets
  const stage = stageProgress(readable)
  const signals = stageSignals(readable)
  const gates = gateSummary(assets)
  const collaboration = state.project?.collaboration
  const [pushRepo, setPushRepo] = useState<CollaborationRepoView>()
  const [prRepo, setPrRepo] = useState<CollaborationRepoView>()
  const [prStatusOpen, setPrStatusOpen] = useState(false)
  const [syncOpen, setSyncOpen] = useState(false)
  const loading = state.loading.includes('assets') || state.loading.includes('project')
  useEffect(() => {
    if (!projectId) return
    const snapshot = store.getSnapshot()
    if (snapshot.assets?.projectId !== projectId) void store.loadAssets()
    if (snapshot.documents?.projectId !== projectId) void store.loadDocuments()
  }, [store, projectId])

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
  const startStage = (action: StageAction): void => {
    if (action.lifecycle) store.setViewFilter('requirements', { query: '', module: '', status: '', priority: '', lifecycle: action.lifecycle })
    drill(action.page, !!action.review)
  }
  /** 阶段条点击：默认落到该阶段对应的专业页；需求阶段带上生命周期筛选取值。 */
  const openStage = (stageId: string): void => {
    const page = STAGE_TARGETS[stageId as keyof typeof STAGE_TARGETS]
    if (stageId === 'requirements' && stage.current === 'requirements') { startStage(stage.action ?? { label: '', page: 'requirements' }); return }
    if (stageId === 'baseline') { store.setViewFilter('requirements', { query: '', module: '', status: '', priority: '', lifecycle: 'draft' }); drill('requirements'); return }
    drill(page)
  }
  const openEntry = (entryId: string): void => {
    store.setViewFilter('project-work', { query: entryId })
    drill('home')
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
    ...((summary.openFeedback ?? 0) > 0 ? [{ label: `${summary.openFeedback} 条问题待处理`, page: 'feedback' as SectionId }] : []),
    ...((summary.openProposals ?? 0) > 0 ? [{ label: `${summary.openProposals} 份技术方案待定稿`, page: 'proposals' as SectionId }] : []),
  ] : []

  if (!projectId || !project) return <div className="twb-project-workbench">
    {state.loading.includes('project') || state.loading.includes('workspace')
      ? <Loading label="正在读取当前项目…" />
      : <Card body={false}><Empty title="尚未选择项目" action={<button disabled={!state.workspace?.configured} onClick={() => store.openProjectInit()}>新建项目</button>}><p>请选择一个项目，或新建、接入项目。</p></Empty></Card>}
  </div>

  const documentCount = documents?.documents.length
  const requirementCount = count(summary?.requirements)
  const draftRequirements = degraded ? 0 : requirements.filter(row => lifecycleOf(row.status) === 'draft').length
  const requirementLedger = degraded ? undefined : Math.max(summary?.requirements ?? 0, requirements.length)
  const hasDrafts = !!draftRequirements && requirementLedger !== undefined
  const requirementValue: React.ReactNode = hasDrafts
    ? metricValue(requirementLedger, '需求数量暂不可用')
    : requirementCount === 0 ? '尚无需求' : metricValue(requirementCount, '需求数量暂不可用')
  const requirementNote = !hasDrafts && requirementCount === 0
    ? '尚无需求，可前往需求页创建或导入'
    : requirementCount === undefined || requirementCount === null || !assets?.summary
      ? '需求列表暂不可用'
      : `基线 ${baselines} · 待评审启用 ${Math.max(requirements.length - baselines, 0)}${hasDrafts ? '（草稿不计入基线）' : ''} · 验收标准覆盖 ${summary?.coveredAcceptanceCriteria}/${summary?.acceptanceCriteria}`
  // 最近变更只取快照里已有的需求变更记录（append-only），按日期倒序取前 5 条。
  const recentChanges = [...(assets?.changes ?? [])].sort((left, right) => right.date.localeCompare(left.date)).slice(0, 5)
  const conventions = state.project?.conventions

  return <div className="twb-project-workbench">
    <section className="twb-project-overview" aria-label="产品生命线">
      <div className="twb-section-head">
        <div>
          <h2><FolderKanban size={18} />{project.name || project.id}</h2>
        </div>
      </div>
      <details className="twb-identity">
        <summary>项目信息</summary>
        <code>{project.id}</code>
        <code>{project.path}</code>
        <p className="twb-muted">环境 {state.project?.environments.length ?? 0} 个 · 项目约定 {conventions ? (conventions.ok ? '检查通过' : `缺少 ${conventions.missing.length} 项`) : '待确认'}</p>
      </details>
    </section>

    <section className="twb-card twb-stage-card" aria-label="当前阶段与下一步">
      <div className="twb-section-head">
        <div>
          <h2><Compass size={18} />当前阶段</h2>
          <p className="twb-stage-headline">{stage.headline}</p>
          <p className="twb-muted">{stage.detail}</p>
        </div>
        {stage.action && <button className="twb-primary" aria-label={`当前阶段下一步：${stage.action.label}`} onClick={() => startStage(stage.action!)}>{stage.action.label}<ArrowRight size={13} /></button>}
      </div>
      <div className={`twb-stage-gates twb-gate-${gates.state}`} aria-label="质量门禁">
        {gates.state === 'unknown'
          ? <p>质量门禁：待确认</p>
          : gates.state === 'uncomputed'
            ? <p>质量门禁：未计算（分母为 0）</p>
          : gates.state === 'pass'
            ? <p>质量门禁 PASS{!degraded && assets?.summary ? <span className="twb-muted"> · 只看已启用需求 {baselines} 条{hasDrafts ? `，草稿 ${draftRequirements} 条待评审` : ''}</span> : null}</p>
            : <details><summary>质量门禁 FAIL · {gates.failures.length} 项</summary>{gates.failures.map((message, index) => <p key={index}>{message}</p>)}</details>}
      </div>
      <ol className="twb-stage-strip">{stage.steps.map(step => <li key={step.id} className={`twb-stage twb-stage-${step.state}`} aria-current={step.id === stage.current ? 'step' : undefined}><button className="twb-stage-link" onClick={() => openStage(step.id)}>{step.label}</button>{STAGE_STATE_LABELS[step.state] && <small className="twb-stage-note">{STAGE_STATE_LABELS[step.state]}</small>}</li>)}</ol>
      <details className="twb-stage-basis">
        <summary>阶段判定依据</summary>
        <dl>
          {signals.map(signal => <React.Fragment key={signal.id}><dt>{signal.label}</dt><dd>{signal.basis.join('；')}</dd></React.Fragment>)}
        </dl>
        <p className="twb-muted">依据只读当前资产快照；快照里没有的数据写「待确认」，不按 0 处理。</p>
        <p className="twb-muted twb-stage-business">业务背景是项目的既定前提，不单列为阶段门：需要调整时去「需求 · 产品文档」补齐说明。</p>
      </details>
    </section>

    {collaboration?.available && <Card label="协作基线" title="协作基线" icon={<GitBranch size={18} />} hint="只读 Git 状态：不 fetch、不切分支、不提交。">
      <div className="twb-stack">
        {collaboration.repos.map(repo => <div key={repo.repoRoot}>
          <div className="twb-section-head">
            <div>
              <h3>{collaborationRepoLabel(repo.kinds)}</h3>
              <p className="twb-muted">当前分支 <code>{repo.branch || '待确认'}</code> · 基线 <code>{repo.baseline || '待确认'}</code> · HEAD <code>{repo.head || '—'}</code></p>
            </div>
            <div className="twb-flags">
              <Badge tone={repo.error ? 'red' : repo.dirty ? 'amber' : 'green'}>{repo.error ? '待确认' : repo.dirty ? `未提交 ${repo.changedCount} 个文件` : '工作区干净'}</Badge>
              {!repo.error && repo.ahead !== null && repo.behind !== null && repo.ahead === 0 && repo.behind === 0 && <Badge tone="gray">与基线一致</Badge>}
              {!repo.error && repo.merged && repo.branch !== repo.baseline && <Badge tone="green">已合并到基线</Badge>}
              {!repo.error && !!repo.ahead && <Badge tone="blue">领先 {repo.ahead}</Badge>}
              {!repo.error && !!repo.behind && <Badge tone="amber">落后 {repo.behind}</Badge>}
              {!repo.error && repo.kinds.includes('assets') && <button className="twb-link" onClick={() => setPrStatusOpen(true)}>PR 状态</button>}
              {!repo.error && repo.kinds.includes('assets') && <details className="twb-more"><summary>远端操作</summary>
                <div className="twb-more-menu"><p>当前分支 {repo.branch || '待确认'} · 基线 {repo.baseline || '待确认'}</p>
              {!repo.error && repo.kinds.includes('assets') && <button className="twb-link" onClick={() => setPushRepo(repo)}>推送分支</button>}
              {!repo.error && repo.kinds.includes('assets') && <button className="twb-link" onClick={() => setPrRepo(repo)}>创建 PR</button>}
              {!repo.error && repo.kinds.includes('assets') && <button className="twb-link" onClick={() => setSyncOpen(true)}>同步基线</button>}
                </div></details>}
            </div>
          </div>
          {repo.error ? <p className="twb-tone-red" role="alert">{repo.error}</p> : null}
          {!!repo.remote && <p className="twb-muted">远端 <code>{repo.remote}</code></p>}
          {!!repo.changed.length && <details className="twb-identity"><summary>未提交文件 ({repo.changedCount})</summary><ul>{repo.changed.map(path => <li key={path}><code>{path}</code></li>)}</ul></details>}
        </div>)}
      </div>
      {!!collaboration.errors.length && <div className="twb-alert" role="alert"><strong>协作状态读取问题</strong>{collaboration.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    </Card>}

    {pushRepo && <PushBranchDialog store={store} repo={pushRepo} onClose={() => setPushRepo(undefined)} />}
    {prRepo && <CreatePrDialog store={store} repo={prRepo} baseline={collaboration?.baselineBranch || 'master'} onClose={() => setPrRepo(undefined)} />}
    {prStatusOpen && <PrStatusDialog store={store} onClose={() => setPrStatusOpen(false)} />}
    {syncOpen && <SyncBaselineDialog store={store} baseline={collaboration?.baselineBranch || 'master'} onClose={() => setSyncOpen(false)} />}

    {!assets && loading ? <Loading label="正在读取项目资产…" /> : <>
      {degraded && <div className="twb-alert" role="alert"><strong>当前项目数据存在读取问题</strong>{readErrors.map((message, index) => <p key={index}>{message}</p>)}<button onClick={() => { void store.loadAssets(true) }}>重试读取</button></div>}
      {!!caseValidation.length && <div className="twb-alert" role="status"><strong>用例编号需要检查</strong><p>{caseValidation.length} 条用例的编号不合规。其他已读取的项目数据仍可查看，测试覆盖需核对。</p><button type="button" onClick={() => drill('cases')}>查看功能用例</button></div>}
      {!assets && <p className="twb-hint" role="status">部分项目数据尚未读取，暂不可用的指标不会按 0 计算。</p>}
      {!!assets?.warnings.length && <details className="twb-asset-warnings"><summary>数据提示 ({assets.warnings.length})</summary>{assets.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
    </>}

    <Card label="风险与待处理" title="风险与待处理" icon={<TriangleAlert size={18} />} className={summary && !degraded && !risks.length ? "twb-overview-compact" : undefined}>
      {degraded
        ? <p className="twb-muted">当前项目数据读取失败，风险暂不可用。</p>
        : !summary
          ? <p className="twb-muted">{loading ? '正在读取当前项目数据…' : '项目数据暂不可用，风险信息暂时无法显示。'}</p>
          : !risks.length
            ? <p className="twb-muted">当前没有待处理风险。</p>
            : <ul className="twb-flags twb-risk-list">{risks.map(risk => <li key={risk.label}><button className="twb-link" onClick={() => drill(risk.page, !!risk.review)}>{risk.label}<ArrowRight size={13} /></button></li>)}</ul>}
    </Card>

    <Card label="项目内容" title="项目内容">
      <div className="twb-inline-actions"><button onClick={() => navigate('project-works')}>查看关联工作<ArrowRight size={13} /></button></div>
      <div className="twb-overview">
        <Metric label="产品文档" value={documentCount === undefined ? <Unknown title="项目文档暂不可用" /> : documentCount} note={documentCount === undefined ? '暂不可用' : `${documentCount} 篇文档`} tone={metricTone(documentCount, 'blue')} onClick={() => navigate('docs')} />
        <Metric label="需求列表" value={requirementValue} note={requirementNote} tone={metricTone(hasDrafts ? requirementLedger : requirementCount, 'purple')} onClick={() => navigate('requirements')} />
        <Metric label="项目资料" value="查看" note="需求文档、表格与截图" tone="gray" onClick={() => navigate('files')} />
        <Metric label="共同资产" value="查看" note="模块矩阵与关联断链" tone="gray" onClick={() => navigate('assets')} />
      </div>
    </Card>
    <Card label="最近变更" title="最近变更" className={assets && !recentChanges.length ? "twb-overview-compact" : undefined}>
      {!assets ? <p className="twb-muted">{loading ? '正在读取项目数据…' : '项目数据暂不可用。'}</p>
        : !recentChanges.length ? <p className="twb-muted">快照里还没有需求变更记录。</p>
          : <ul className="twb-change-list">{recentChanges.map(change => <li key={`${change.date}:${change.requirementId}:${change.action}`}><span className="twb-muted">{change.date}</span><button className="twb-link" onClick={() => { store.setViewFilter('requirements', { query: change.requirementId }); drill('requirements') }}>{change.requirementId}</button><span>{changeSummary(change)}</span><span className="twb-muted">{change.actor}</span></li>)}</ul>}
      <button className="twb-link" onClick={() => drill('requirements')}>查看需求台账<ArrowRight size={13} /></button>
    </Card>

    <details className="twb-overview-disclosure" aria-label="详细资产统计">
      <summary>详细资产统计</summary>
      <section className="twb-overview twb-overview-projects" aria-label="当前项目数据统计">
        {metrics.map(metric => <Metric key={metric.label} label={metric.label} value={metricValue(metric.value, unknownTitle)} note={noteOf(metric.note)} tone={metricTone(metric.value, metric.tone)} onClick={known(metric.value) ? () => drill(metric.page, 'review' in metric && !!metric.review, 'automationTab' in metric ? metric.automationTab : undefined) : undefined} />)}
      </section>
    </details>
    <details className="twb-overview-disclosure" aria-label="接手与工作入口">
      <summary>接手与工作入口</summary>
      <ProjectOnboarding state={state} navigate={navigate} />
      <Card label="从这里开始工作" title="从这里开始工作" icon={<GitBranch size={18} />}>
        <div className="twb-entry-chips">
          {ENTRY_CARDS.map(card => <button key={card.id} className="twb-chip" onClick={() => openEntry(card.id)}>{card.title}</button>)}
        </div>
      </Card>
    </details>
  </div>
}
