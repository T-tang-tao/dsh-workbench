import React, { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, GitBranch, RefreshCw, X } from 'lucide-react'
import type { FeedbackRow, ProductDocsBaselineView, ProductDocsModule, ReleaseBlocker, ReleaseEvidenceInput, ReleasePlanView, ReleaseRequirementView, ReleaseStatus, RequirementRow } from '../../shared/api.js'
import { baselineLabel, branchSourceLabel, mergeStatusLabel, mergeStatusTone, releaseFeedbackSource, releaseProgress, releaseStatusLabel, releaseStatusTone } from '../release-model.js'
import { emptyReleaseDraft, newIdempotencyKey, nextReleaseStatuses, releaseDraftFromView, releasePlanWrite, validateReleaseDraft, type ReleaseDraft } from '../release-editor.js'
import { requirementTask } from '../requirementTasks.js'
import { productDocsView } from '../store.js'
import { Badge, Card, Empty, Loading, dialogKeys, formatTime, useDialogFocus, type ModuleProps } from '../ui.js'
import { productCurationHandoff } from './ProductDocs.js'
import { RequirementIntakeDialog } from './RequirementIntakeDialog.js'
import { ReleaseEditor } from './ReleaseEditor.js'
import { ProjectGitSummary } from './ProjectGitSummary.js'
import { FeedbackForm } from './Feedback.js'

function BlockerList({ blockers }: { blockers: readonly ReleaseBlocker[] }) {
  if (!blockers.length) return <span className="twb-muted">无</span>
  return <ul className="twb-release-blockers">{blockers.map((item, index) => <li key={`${item.code}-${index}`}>
    <Badge tone={item.level === 'error' ? 'red' : item.level === 'warning' ? 'amber' : 'gray'}>{item.code}</Badge>
    <span>{item.message}</span>
  </li>)}</ul>
}

function ReleaseRequirementLine({ row }: { row: ReleaseRequirementView }) {
  return <tr>
    <td>
      <strong>{row.requirementId}</strong>
      <div className="twb-muted">{row.title || '需求台账中未找到'}</div>
    </td>
    <td>{row.module || '—'}</td>
    <td>{row.requirementStatus || '待确认'}</td>
    <td>
      <div>{row.featureBranch || <span className="twb-muted">未声明特性分支</span>}</div>
      <div className="twb-muted">{branchSourceLabel(row.localRef, row.remoteRef)}</div>
      <div className="twb-muted">目标 {row.targetBranch || '—'} · 测试资产 {row.testAssetBranch || '—'}</div>
    </td>
    <td><Badge tone={mergeStatusTone(row.mergeStatus)}>{mergeStatusLabel(row.mergeStatus)}</Badge>{row.mergeCommit ? <div className="twb-muted">{row.mergeCommit.slice(0, 12)}</div> : null}</td>
    <td>{row.inBaseline === null ? <span className="twb-muted">待确认</span> : row.inBaseline ? '已进基线' : '未进基线'}</td>
    <td><BlockerList blockers={row.blockers} /></td>
  </tr>
}

function statusEffect(status: ReleaseStatus): string {
  if (status === 'active') return 'active 要求需求集合非空；写入后不修改需求状态，也不改 Git。'
  if (status === 'released') return '只登记人工确认的发布证据，并核对 Commit 已在本地可见基线；不会打包、上传或部署。'
  if (status === 'archived') return 'archived 只保留历史，不改写已发布记录。'
  return '状态只追加变更记录，不修改需求与 Git。'
}

function ReleaseStatusDialog({ target, advancing, onConfirm, onClose }: {
  target: { release: ReleasePlanView; status: ReleaseStatus; revision: number }
  advancing: boolean
  onConfirm: (evidence?: ReleaseEvidenceInput) => void
  onClose: () => void
}) {
  const element = useDialogFocus<HTMLDivElement>()
  const [evidence, setEvidence] = useState<ReleaseEvidenceInput>({ commit: '', artifactRef: '', artifactSha256: '', verificationRef: '' })
  const released = target.status === 'released'
  const valid = !released || (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(evidence.commit.trim())
    && /^[a-f0-9]{64}$/i.test(evidence.artifactSha256.trim()) && Boolean(evidence.artifactRef.trim() && evidence.verificationRef.trim()))
  const close = () => { if (!advancing) onClose() }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div ref={element} className="twb-project-dialog twb-release-status-dialog" role="dialog" aria-modal="true" aria-label="推进版本状态" onKeyDown={dialogKeys(element, close)}>
      <div className="twb-project-heading">
        <div>
          <h2>推进版本状态</h2>
          <p>{target.release.name} · {target.release.releaseId}</p>
        </div>
        <button aria-label="关闭推进状态" disabled={advancing} onClick={close}><X size={17} /></button>
      </div>
      <p>把版本从 <Badge tone={releaseStatusTone(target.release.status)}>{releaseStatusLabel(target.release.status)}</Badge> 推进为 <Badge tone={releaseStatusTone(target.status)}>{releaseStatusLabel(target.status)}</Badge>？</p>
      <p className="twb-muted">{statusEffect(target.status)}</p>
      {released && <div className="twb-release-status-fields">
        {([
          ['commit', '完整 Commit SHA'],
          ['artifactRef', '安装包标识'],
          ['artifactSha256', '安装包 SHA-256'],
          ['verificationRef', '验收报告或 Run 编号'],
        ] as const).map(([key, label]) => <p key={key}><label>{label} <input maxLength={key === 'commit' || key === 'artifactSha256' ? 64 : 240} value={evidence[key]} onChange={event => setEvidence(current => ({ ...current, [key]: event.target.value }))} disabled={advancing} /></label></p>)}
        <p className="twb-muted">提交即确认安装包哈希与验收记录对应此 Commit；应用不会读取这些外部记录。</p>
      </div>}
      <div className="twb-project-actions">
        <button disabled={advancing} onClick={close}>取消</button>
        <button className="twb-primary" disabled={advancing || !valid} onClick={() => onConfirm(released ? evidence : undefined)}>{advancing ? '正在写入…' : '确认推进'}</button>
      </div>
    </div>
  </div>
}

function ReleaseDetail({ release, requirements, productModules, baseline, feedback, onAgent, onEdit, onAdvance, onIntake, onCurate, onFeedback }: {
  release: ReleasePlanView
  requirements: readonly RequirementRow[]
  productModules: readonly ProductDocsModule[]
  baseline?: ProductDocsBaselineView
  feedback: readonly FeedbackRow[] | undefined
  onFeedback: (source: string) => void
  onAgent: ModuleProps['onAgent']
  onEdit: (release: ReleasePlanView) => void
  onAdvance: (release: ReleasePlanView, status: ReleaseStatus) => void
  onIntake: (release: ReleasePlanView) => void
  onCurate: (module: ProductDocsModule) => void
}) {
  const progress = releaseProgress(release)
  const percent = progress.total ? Math.round((progress.merged / progress.total) * 100) : 0
  const moduleIds = [...new Set(release.requirements.map(row => row.module).filter(Boolean))]
  const docModules = moduleIds.flatMap(moduleId => {
    const module = productModules.find(item => item.moduleId === moduleId)
    return module ? [module] : []
  })
  const baselineModules = baseline?.modules || []
  const baselineGap = moduleIds.filter(moduleId => !baselineModules.some(module => module.moduleId === moduleId && module.state === 'active'))
  const baselineText = !baseline ? '待确认' : !baseline.available ? `待确认（${baseline.errors[0] || 'Git 或基线分支不可用'}）` : `${baseline.baseline} · ${baselineGap.length ? `${baselineGap.length} 个模块缺 active 文档` : '需求所属模块均有 active 文档'}`
  const nextStatuses = nextReleaseStatuses(release.status)
  const feedbackSource = releaseFeedbackSource(release)
  const issues = feedbackSource ? feedback?.filter(item => item.source === feedbackSource) : undefined
  return <Card
    title={release.name}
    icon={<GitBranch size={16} />}
    description={`${release.releaseId} · 目标分支 ${release.targetBranch} · 基线 ${release.baselineBranch}${release.owner ? ` · 负责人 ${release.owner}` : ''}`}
    actions={<>
      <details className="twb-more"><summary>维护版本</summary><div className="twb-more-menu">
        <button onClick={() => onEdit(release)}>编辑版本与需求</button>
      <button onClick={() => onIntake(release)}>导入需求文档</button>
      </div></details>
      <button className="twb-primary" onClick={() => onAgent(requirementTask({ mode: 'create', releaseId: release.releaseId, releaseName: release.name, title: `在版本 ${release.name} 录入需求` }))}>在本版本录入需求</button>
    </>}
  >
    <div className="twb-release-overview">
      <div className="twb-inline-actions">
        <Badge tone={releaseStatusTone(release.status)}>{releaseStatusLabel(release.status)}</Badge>
        <Badge tone="blue">{release.repositoryStatus === 'confirmed' ? '' : '本地参考 · '}已合并 {progress.merged}/{progress.total}</Badge>
        <Badge tone={progress.unknown ? 'amber' : 'gray'}>待确认 {progress.unknown}</Badge>
        <Badge tone={release.repositoryStatus === 'confirmed' ? 'green' : 'gray'}>{release.repositoryStatus === 'confirmed' ? '' : '本地参考 · '}已进基线 {release.inBaselineCount}</Badge>
        {release.plannedAt ? <span className="twb-muted">计划于 {release.plannedAt}</span> : null}
        <Badge tone={release.repositoryStatus === 'confirmed' ? 'green' : 'amber'}>{release.repositoryStatus === 'confirmed' ? '仓库已核实' : '仓库待确认'}</Badge>
        <span className="twb-muted">版本仓库：{release.repository || '未登记'}{release.repositoryObserved && release.repositoryObserved !== release.repository ? `；当前源码：${release.repositoryObserved}` : ''}</span>
      </div>
      {progress.total
        ? <div className="twb-release-progress" role="progressbar" aria-label="需求合并进度" aria-valuenow={progress.merged} aria-valuemin={0} aria-valuemax={progress.total}>
          <span style={{ width: `${percent}%` }} />
        </div>
        : <p className="twb-muted">这个版本还没有需求，进度从加入需求后开始计算。</p>}
      <div className="twb-release-toolbar">
        <span className="twb-muted">下一步 · {nextStatuses.length ? '核对证据后选择目标状态' : '暂无可推进状态'}。状态推进需人工确认；页面不写入 Git。</span>
        <div className="twb-inline-actions">
          {nextStatuses.map(status => <button key={status} onClick={() => onAdvance(release, status)}>推进为{releaseStatusLabel(status)}</button>)}
        </div>
      </div>
    </div>

    {docModules.length ? <div className="twb-release-docs">
      <div>
        <strong>产品文档</strong>
        <p className="twb-muted">基线 {baselineText}；按模块梳理后由人评审，不自动改状态。</p>
      </div>
      <div className="twb-inline-actions">
        {docModules.map(module => <button key={module.moduleId} onClick={() => onCurate(module)}>Agent 梳理产品 · {module.name || module.moduleId}</button>)}
      </div>
    </div> : null}

    {release.notes ? <p className="twb-release-note">{release.notes}</p> : null}
    {release.evidence ? <details className="twb-release-note">
      <summary>版本证据 · {release.evidence.commit.slice(0, 12)}</summary>
      <p>发布 Commit <code>{release.evidence.commit}</code></p>
      <p>基线 {release.evidence.baselineBranch} · <code>{release.evidence.baselineCommit}</code></p>
      <p>安装包 {release.evidence.artifactRef} · SHA-256 <code>{release.evidence.artifactSha256}</code></p>
      <p>验收记录 {release.evidence.verificationRef} · {release.evidence.recordedAt ? formatTime(release.evidence.recordedAt) : '时间未记录'}</p>
    </details> : release.status === 'released' ? <p className="twb-muted">历史版本未登记发布证据。</p> : null}

    {feedbackSource && <div className="twb-release-docs">
      <div>
        <strong>版本反馈</strong>
        {issues === undefined
          ? <p className="twb-muted">问题台账尚未读取。</p>
          : issues.length === 0 ? <p className="twb-muted">这个发布提交暂无反馈。</p>
          : <ul>{issues.map(item => <li key={item.id}><code>{item.id}</code> {item.title} · {item.status}</li>)}</ul>}
      </div>
      <button onClick={() => onFeedback(feedbackSource)}>记录版本问题</button>
    </div>}

    <div className="twb-release-section-label">需求集合 <span>{release.requirements.length}</span></div>
    {release.requirements.length
      ? <div className="twb-table-scroll twb-release-table" role="region" aria-label="版本需求列表" tabIndex={0}>
        <table>
          <caption className="twb-sr-only">版本 {release.releaseId} 的需求集合</caption>
          <thead><tr><th>需求</th><th>模块</th><th>需求状态</th><th>分支</th><th>合并</th><th>基线</th><th>卡点</th></tr></thead>
          <tbody>{release.requirements.map(row => <ReleaseRequirementLine key={row.requirementId} row={row} />)}</tbody>
        </table>
      </div>
      : <div className="twb-release-inline-empty">
        <span className="twb-muted">这个版本还没有需求集合。</span>
        <button onClick={() => onEdit(release)}>从现有需求加入</button>
      </div>}
    {release.blockers.length ? <div className="twb-release-release-blockers"><strong>版本卡点</strong><BlockerList blockers={release.blockers} /></div> : null}
  </Card>
}

export function Releases(props: ModuleProps) {
  const { store, state, onAgent } = props
  const projectId = state.filters.projectId
  const [selected, setSelected] = useState('')
  const [editing, setEditing] = useState<ReleaseDraft>()
  const [editingExisting, setEditingExisting] = useState(false)
  const [formErrors, setFormErrors] = useState<string[]>([])
  const [statusTarget, setStatusTarget] = useState<{ release: ReleasePlanView; status: ReleaseStatus; revision: number }>()
  const [feedbackTarget, setFeedbackTarget] = useState<{ projectId: string; source: string }>()
  const [intakeRelease, setIntakeRelease] = useState<{ releaseId: string; releaseName: string }>()
  useEffect(() => { void store.loadReleases(); void store.loadProjectGit() }, [store, projectId, state.contextGeneration])
  useEffect(() => { void store.loadAssets() }, [store, projectId])
  useEffect(() => { void store.loadProductDocsBaseline() }, [store, projectId])

  const data = state.releases
  if (!projectId) return <Empty title="先选择项目">版本计划读取当前项目的 releases.yaml 与本机 Git 引用。</Empty>
  if (!data) return state.loading.includes('releases') ? <Loading label="正在读取版本计划…" /> : <Empty title="版本计划尚未读取">可点击刷新重新读取；页面只读，不修改台账与 Git。</Empty>

  const requirements = state.assets?.requirements || []
  const productModules = productDocsView(state)?.modules || []
  const baseline = state.productDocsBaseline
  const curateFor = (module: ProductDocsModule, release: ReleasePlanView) => onAgent(productCurationHandoff(module, requirements, {
    baselineBranch: state.project?.collaboration?.baselineBranch || baseline?.baseline || 'master',
    baselineRef: baseline?.baselineRef,
    baseline: baseline?.modules.find(row => row.moduleId === module.moduleId),
    baselineAvailable: baseline?.available,
    release: { releaseId: release.releaseId, releaseName: release.name },
  }))
  const existingIds = data.releases.map(release => release.releaseId)
  const saving = state.loading.includes('save-release-plan')
  const advancing = state.loading.includes('set-release-status')
  const refreshing = state.loading.includes('releases') || state.loading.includes('project-git')
  const current = data.releases.find(release => release.releaseId === selected)
  const startNew = () => { setEditing({ ...emptyReleaseDraft(), repositoryObserved: data?.repositoryObserved }); setEditingExisting(false); setFormErrors([]) }
  const startEdit = (release: ReleasePlanView) => { setEditing(releaseDraftFromView(release)); setEditingExisting(true); setFormErrors([]) }
  const save = async () => {
    if (!editing) return
    const errors = validateReleaseDraft(editing, existingIds, editingExisting)
    setFormErrors(errors)
    if (errors.length) return
    const saved = await store.saveReleasePlan(releasePlanWrite(editing, data.revision, newIdempotencyKey(editing.releaseId)))
    if (saved) setEditing(undefined)
  }
  const advance = async (evidence?: ReleaseEvidenceInput) => {
    if (!statusTarget) return
    const saved = await store.setReleaseStatus({
      expectedRevision: statusTarget.revision,
      idempotencyKey: newIdempotencyKey(statusTarget.release.releaseId),
      releaseId: statusTarget.release.releaseId,
      status: statusTarget.status,
      confirmed: statusTarget.status === 'released' ? true : undefined,
      evidence,
    })
    if (saved) setStatusTarget(undefined)
  }
  const empty = !data.ledgerFound || !data.releases.length
  const owners = new Map<string, string>()
  for (const release of data.releases) {
    if (release.releaseId === editing?.releaseId) continue
    for (const row of release.requirements) owners.set(row.requirementId, release.name || release.releaseId)
  }

  return <>
    <Card
      title="版本计划"
      icon={<GitBranch size={16} />}
      description="按版本维护需求集合、分支归属与合并进度；Git 保持只读。"
      actions={<>
        <button className="twb-primary" onClick={startNew}>新建版本计划</button>
        <button title="刷新只读状态" aria-label="刷新只读状态" disabled={refreshing} onClick={() => { void store.loadReleases(true); void store.loadProjectGit() }}>
          <RefreshCw size={14} className={refreshing ? 'twb-spin' : undefined} />{refreshing ? '刷新中…' : '刷新'}
        </button>
      </>}
    >
      <ProjectGitSummary data={state.projectGit} error={state.projectGitError} loading={state.loading.includes('project-git')} onRefresh={() => { void store.loadProjectGit() }} />
      <div className="twb-release-meta">
        {data.git.available
          ? <Badge tone={data.git.refsFetched ? 'blue' : 'amber'}>{data.git.refsFetched ? `本机引用 · 上次获取 ${formatTime(data.git.lastFetchedAt) || data.git.lastFetchedAt}` : '本机引用 · 未获取远端'}</Badge>
          : <Badge tone="gray">Git 待确认 · {data.git.reason || '不可用'}</Badge>}
        <span className="twb-release-ledger" title={data.ledgerPath}>台账 {data.ledgerPath}</span>
      </div>
      {!data.git.refsFetched && data.git.available ? <p className="twb-release-note">尚未获取远端引用，分支与合并状态可能不是最新。</p> : null}
      {data.errors.length ? <div className="twb-asset-warnings" role="alert"><strong>台账错误</strong><ul>{data.errors.map((message, index) => <li key={index}>{message}</li>)}</ul></div> : null}
      {data.warnings.length ? <div className="twb-asset-warnings"><strong>提示</strong><ul>{data.warnings.map((message, index) => <li key={index}>{message}</li>)}</ul></div> : null}

      {empty
        ? <Empty title="还没有版本计划">新建后可在版本内录入需求、加入现有需求，并按模块生成产品文档草稿。</Empty>
        : <>
          <div className="twb-release-summary">
            <Badge tone="blue">版本 {data.summary.releases}</Badge>
            <Badge>需求 {data.summary.requirements}</Badge>
            <Badge tone="green">已合并 {data.summary.merged}</Badge>
            <Badge tone="gray">待确认 {data.summary.unknown}</Badge>
            <Badge tone="gray">已进基线 {data.summary.inBaseline}</Badge>
            {data.summary.blockers ? <Badge tone="red">卡点 {data.summary.blockers}</Badge> : null}
          </div>
          <div className="twb-table-scroll twb-release-list" role="region" aria-label="版本计划列表" tabIndex={0}>
            <table>
              <caption className="twb-sr-only">版本计划列表</caption>
              <thead><tr><th>版本</th><th>状态</th><th>分支</th><th>进度</th><th>卡点</th><th /></tr></thead>
              <tbody>{data.releases.map(release => {
                const progress = releaseProgress(release)
                const active = release.releaseId === selected
                return <tr key={release.releaseId}>
                  <td>
                    <strong>{release.name}</strong>
                    <div className="twb-muted">{release.releaseId}</div>
                    <div className="twb-muted">{release.checkedAt ? `检查于 ${formatTime(release.checkedAt)}` : '尚未检查'}</div>
                  </td>
                  <td><Badge tone={releaseStatusTone(release.status)}>{releaseStatusLabel(release.status)}</Badge></td>
                  <td>{release.targetBranch}<div className="twb-muted">{baselineLabel(release)}</div></td>
                  <td>{progress.merged}/{progress.total}<div className="twb-muted">待确认 {progress.unknown} · 已进基线 {release.inBaselineCount}</div></td>
                  <td>{release.blockers.length ? <Badge tone="red">{release.blockers.length}</Badge> : <span className="twb-muted">无</span>}</td>
                  <td><button type="button" className="twb-link" aria-expanded={active} onClick={() => setSelected(active ? '' : release.releaseId)}>{active ? '收起' : '详情'}{active ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                </tr>
              })}</tbody>
            </table>
          </div>
        </>}
    </Card>

    {current ? <ReleaseDetail
      release={current}
      requirements={requirements}
      productModules={productModules}
      baseline={baseline}
      feedback={state.assets && state.assets.projectId === projectId ? state.assets.feedback : undefined}
      onFeedback={source => setFeedbackTarget({ projectId, source })}
      onAgent={onAgent}
      onEdit={startEdit}
      onAdvance={(release, status) => setStatusTarget({ release, status, revision: data.revision })}
      onIntake={release => setIntakeRelease({ releaseId: release.releaseId, releaseName: release.name })}
      onCurate={module => curateFor(module, current)}
    /> : null}

    {editing ? <ReleaseEditor draft={editing} requirements={requirements} owners={owners} errors={formErrors} saving={saving} editing={editingExisting} onChange={setEditing} onSave={() => { void save() }} onCancel={() => setEditing(undefined)} /> : null}

    {statusTarget ? <ReleaseStatusDialog key={`${statusTarget.release.releaseId}:${statusTarget.status}`} target={statusTarget} advancing={advancing} onConfirm={evidence => { void advance(evidence) }} onClose={() => setStatusTarget(undefined)} /> : null}

    {feedbackTarget && feedbackTarget.projectId === projectId && <FeedbackForm
      modules={state.assets && state.assets.projectId === projectId ? state.assets.modules : []}
      fixedSource={feedbackTarget.source}
      onClose={() => setFeedbackTarget(undefined)}
      onSubmit={async draft => {
        if (await store.createFeedback(draft, feedbackTarget.projectId)) setFeedbackTarget(undefined)
      }}
    />}

    {intakeRelease && <RequirementIntakeDialog onAgent={onAgent} onClose={() => setIntakeRelease(undefined)} release={intakeRelease} />}

    <p className="twb-muted">Git 只读：push、PR、merge 与建分支请在会话中交给 Agent，并由人确认。</p>
  </>
}
