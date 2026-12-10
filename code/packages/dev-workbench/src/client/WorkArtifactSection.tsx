import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Check, FileCheck2, History, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { Artifact, ArtifactDecision, ArtifactPromotion, Work } from '../shared/api.js'
import { errorText, listWorkArtifactRows, value, type WorkbenchRemote } from './api.js'
import { Badge, Empty, Loading, formatTime, type Tone } from './ui.js'

const artifactTypes: Record<Artifact['type'], string> = {
  document: '文档', code_change: '代码变更', test_report: '测试报告', test_case: '测试用例',
  dataset: '数据集', analysis: '分析成果', review: '评审记录', package: '交付包', link: '外部链接', other: '其他',
}
const artifactStatuses: Record<Artifact['status'], string> = {
  generated: '已生成', submitted: '待评审', under_review: '评审中', accepted: '已接受',
  rejected: '已拒绝', archived: '已归档', superseded: '已被替代',
}
const artifactTones: Record<Artifact['status'], Tone> = {
  generated: 'blue', submitted: 'amber', under_review: 'amber', accepted: 'green',
  rejected: 'red', archived: 'gray', superseded: 'gray',
}
const sourceTypes: Record<string, string> = {
  work: 'Work', step: 'Step', run: 'Run', context_manifest: '上下文清单',
  artifact: '其他 Artifact', project_asset: '项目资产', external: '外部来源',
}
const decisionStatuses: Record<ArtifactDecision['status'], string> = {
  pending: '待处理', approved: '已批准', rejected: '已拒绝',
}
const promotionTypes: Record<ArtifactPromotion['targetType'], string> = {
  requirement: '需求版本草稿', proposal: '方案', defect: '缺陷', ui_baseline: 'UI 设计基线',
}
const promotionStatuses: Record<ArtifactPromotion['status'], { label: string; tone: Tone }> = {
  pending: { label: '等待写入', tone: 'amber' },
  succeeded: { label: '已晋升', tone: 'green' },
  failed: { label: '晋升失败', tone: 'red' },
}
type Dialog =
  | { kind: 'submit'; artifact: Artifact }
  | { kind: 'resolve'; artifact: Artifact; decision: ArtifactDecision; outcome: 'approved' | 'rejected' }

function newIdempotencyKey(prefix: string): string {
  return `work-artifact-ui:${prefix}:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}
function artifactDisplayTitle(artifact: Artifact): string {
  const metadata = artifact.versions.find(version => version.version === artifact.latestVersion)?.metadata
  return metadata?.uiKind === 'prototype' && typeof metadata.designId === 'string' && typeof metadata.designVersion === 'number'
    ? 'UI 原型 ' + metadata.designId + ' v' + metadata.designVersion
    : artifact.title
}

function latestReview(work: Work, artifact: Artifact): ArtifactDecision | undefined {
  return [...work.artifactDecisions]
    .filter(item => item.artifactId === artifact.artifactId && item.decisionType === 'artifact_review')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}
function sourceLocator(locator: string): React.ReactNode {
  if (/^https:\/\//i.test(locator)) return <a href={locator} target="_blank" rel="noreferrer">{locator}<ArrowUpRight size={12} /></a>
  return <code>{locator}</code>
}

export function WorkArtifactSection({ api, work, readOnly = false, onWorkUpdated }: {
  api: WorkbenchRemote
  work: Work
  readOnly?: boolean
  onWorkUpdated: (work: Work) => void
}) {
  const [artifacts, setArtifacts] = useState<Artifact[]>(work.artifacts ?? [])
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [stepFilter, setStepFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [expandedId, setExpandedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<Dialog>()
  const [reason, setReason] = useState('')
  const [actionError, setActionError] = useState('')
  const idempotencyKeys = useRef(new Map<string, string>())
  const idempotencyKey = (scope: string): string => {
    let key = idempotencyKeys.current.get(scope)
    if (!key) { key = newIdempotencyKey(scope); idempotencyKeys.current.set(scope, key) }
    return key
  }

  const loadArtifacts = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true)
    else setLoading(true)
    setError('')
    try {
      const rows = await value(listWorkArtifactRows(api, work.workId))
      setArtifacts(rows)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [api, work.workId])

  useEffect(() => { void loadArtifacts(); }, [loadArtifacts, work.revision])

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return artifacts.filter(artifact =>
      (!needle || [artifactDisplayTitle(artifact), artifact.artifactId, artifact.type, ...artifact.versions.flatMap(version => version.sourceRefs.map(source => source.sourceId))].join(' ').toLocaleLowerCase().includes(needle)) &&
      (!stepFilter || artifact.stepId === stepFilter) &&
      (!statusFilter || artifact.status === statusFilter),
    ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }, [artifacts, query, stepFilter, statusFilter])

  const refreshWork = async () => {
    const updated = await value(api.getWork(work.workId))
    if (!updated) throw new Error('工作任务已不存在，无法刷新成果状态')
    onWorkUpdated(updated)
    setArtifacts(updated.artifacts)
  }

  const startReview = async (artifact: Artifact, decision: ArtifactDecision) => {
    if (busy) return
    setBusy(true); setActionError('')
    try {
      await value(api.startWorkArtifactReview({
        workId: work.workId, decisionId: decision.decisionId,
        expectedWorkRevision: work.revision, expectedArtifactRevision: artifact.revision,
        idempotencyKey: idempotencyKey('review-start:' + decision.decisionId),
      }))
      idempotencyKeys.current.delete('review-start:' + decision.decisionId)
      try { await refreshWork() }
      catch (cause) { setActionError('评审已开始，但任务状态刷新失败；请刷新详情。' + errorText(cause)) }
    } catch (cause) { setActionError(errorText(cause)) }
    finally { setBusy(false) }
  }

  const submitDialog = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!dialog || !reason.trim() || busy) return
    setBusy(true); setActionError('')
    let committed = false
    try {
      if (dialog.kind === 'submit') {
        await value(api.submitWorkArtifact({
          workId: work.workId, artifactId: dialog.artifact.artifactId,
          expectedWorkRevision: work.revision, expectedArtifactRevision: dialog.artifact.revision,
          artifactVersion: dialog.artifact.latestVersion, idempotencyKey: idempotencyKey('submit:' + dialog.artifact.artifactId + ':' + dialog.artifact.latestVersion),
          rationale: reason.trim(),
        }))
      } else {
        await value(api.decideWorkArtifact({
          workId: work.workId, decisionId: dialog.decision.decisionId,
          expectedWorkRevision: work.revision, expectedArtifactRevision: dialog.artifact.revision,
          decision: dialog.outcome, reason: reason.trim(), idempotencyKey: idempotencyKey('resolve:' + dialog.decision.decisionId + ':' + dialog.outcome),
        }))
      }
      idempotencyKeys.current.delete(dialog.kind === 'submit' ? 'submit:' + dialog.artifact.artifactId + ':' + dialog.artifact.latestVersion : 'resolve:' + dialog.decision.decisionId + ':' + dialog.outcome)
      setDialog(undefined); setReason('')
      committed = true
    } catch (cause) { setActionError(errorText(cause)) }
    if (committed) {
      try { await refreshWork() }
      catch (cause) { setActionError('操作已提交，但任务状态刷新失败；请刷新详情。' + errorText(cause)) }
    }
    setBusy(false)
  }

  return <section className="twb-work-artifacts">
    <div className="twb-work-artifacts-head">
      <div><h3><FileCheck2 size={16} />成果与正式资产</h3><p>记录成果版本、人工评审与晋升结果。</p></div>
      <div className="twb-work-artifacts-actions">
        <span>{artifacts.length} 项成果</span>
        <button type="button" disabled={loading || refreshing} onClick={() => void loadArtifacts(true)}><RefreshCw size={13} className={refreshing ? 'twb-spin' : ''} />刷新</button>
      </div>
    </div>
    <div className="twb-work-artifact-filters">
      <input aria-label="搜索成果" placeholder="搜索成果名称、编号或来源…" value={query} onChange={event => setQuery(event.target.value)} />
      <select aria-label="按步骤筛选成果" value={stepFilter} onChange={event => setStepFilter(event.target.value)}>
        <option value="">全部步骤</option>{work.steps.map(step => <option key={step.stepId} value={step.stepId}>{step.title}</option>)}
      </select>
      <select aria-label="按成果状态筛选" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
        <option value="">全部状态</option>{Object.entries(artifactStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    {error && <div className="twb-alert" role="alert"><strong>成果读取失败</strong><span>{error}</span><button type="button" onClick={() => void loadArtifacts(true)}>重试</button></div>}
    {loading && !artifacts.length ? <Loading label="正在读取任务成果…" />
      : !visible.length ? <Empty title={artifacts.length ? '没有匹配的成果' : '当前工作任务还没有成果'}>
          <p>{artifacts.length ? '调整步骤、状态或关键词筛选。' : '执行结果、分析文档和测试报告可以作为成果追加到此 Work；生成成果不会自动成为正式项目资产。'}</p>
          {(query || stepFilter || statusFilter) && <button type="button" onClick={() => { setQuery(''); setStepFilter(''); setStatusFilter('') }}>清除筛选</button>}
        </Empty>
      : <ul className="twb-work-artifact-list">
        {visible.map(artifact => {
          const review = latestReview(work, artifact)
          const pending = review?.status === 'pending' ? review : undefined
          const promotions = work.artifactPromotions.filter(item => item.artifactId === artifact.artifactId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          const expanded = expandedId === artifact.artifactId
          const previous = artifact.supersedesArtifactId ? artifacts.find(item => item.artifactId === artifact.supersedesArtifactId) : undefined
          const successors = artifacts.filter(item => item.supersedesArtifactId === artifact.artifactId)
          return <li key={artifact.artifactId} className={expanded ? 'is-expanded' : ''}>
            <button type="button" className="twb-work-artifact-summary" aria-expanded={expanded} onClick={() => setExpandedId(expanded ? '' : artifact.artifactId)}>
              <span className="twb-work-artifact-icon"><FileCheck2 size={16} /></span>
              <span className="twb-work-artifact-main"><strong>{artifactDisplayTitle(artifact)}</strong><small>{artifactTypes[artifact.type]} · v{artifact.latestVersion} · 修订 {artifact.revision} · 更新于 {formatTime(artifact.updatedAt)}</small></span>
              <Badge tone={artifactTones[artifact.status]}>{artifactStatuses[artifact.status]}</Badge>
              <span className="twb-work-artifact-chevron">{expanded ? '收起' : '详情'}</span>
            </button>
            {expanded && <div className="twb-work-artifact-detail">
              <dl className="twb-work-artifact-meta">
                <div><dt>成果 ID</dt><dd><code>{artifact.artifactId}</code></dd></div>
                <div><dt>所属步骤</dt><dd>{work.steps.find(step => step.stepId === artifact.stepId)?.title || (artifact.stepId ? artifact.stepId : '任务级成果')}</dd></div>
                <div><dt>创建人 / 时间</dt><dd>{artifact.createdBy} · {formatTime(artifact.createdAt)}</dd></div>
                <div><dt>任务修订</dt><dd>v{artifact.workRevision}</dd></div>
                {previous && <div><dt>替代来源</dt><dd>{previous.title} · {previous.artifactId.slice(0, 8)}</dd></div>}
                {!!successors.length && <div><dt>后续版本</dt><dd>{successors.map(artifactDisplayTitle).join('、')}</dd></div>}
              </dl>
              <section className="twb-work-artifact-subsection">
                <h4><History size={13} />不可变版本 <span>{artifact.versions.length}</span></h4>
                <ol className="twb-work-artifact-versions">{[...artifact.versions].reverse().map(version => <li key={version.version}>
                  <div className="twb-work-artifact-version-head"><strong>v{version.version}</strong><Badge tone={artifactTones[version.status]}>{artifactStatuses[version.status]}</Badge><small>{formatTime(version.createdAt)} · {version.createdBy}</small></div>
                  <div className="twb-work-artifact-version-locator">{sourceLocator(version.locator)}</div>
                  <div className="twb-work-artifact-version-meta">
                    {version.mediaType && <span>{version.mediaType}</span>}
                    {version.checksum && <code>SHA256 {version.checksum}</code>}
                    {version.runId && <code>Run {version.runId}</code>}
                  </div>
                  {!!version.sourceRefs.length && <ul className="twb-work-artifact-sources">{version.sourceRefs.map((source, index) => <li key={`${source.sourceType}:${source.sourceId}:${index}`}>
                    <Badge tone="gray">{sourceTypes[source.sourceType] || source.sourceType}</Badge><strong>{source.sourceId}</strong>
                    {source.projectId && <small>Project {source.projectId}</small>}
                    {source.sourceRevision && <small>Revision {source.sourceRevision}</small>}
                    {source.locator && sourceLocator(source.locator)}
                    {source.checksum && <code>SHA256 {source.checksum}</code>}
                  </li>)}</ul>}
                </li>)}</ol>
              </section>
              <section className="twb-work-artifact-subsection">
                <h4><ShieldCheck size={13} />评审决策 <span>{work.artifactDecisions.filter(item => item.artifactId === artifact.artifactId && item.decisionType === 'artifact_review').length}</span></h4>
                {work.artifactDecisions.filter(item => item.artifactId === artifact.artifactId && item.decisionType === 'artifact_review').length
                  ? <ol className="twb-work-artifact-decisions">{work.artifactDecisions.filter(item => item.artifactId === artifact.artifactId && item.decisionType === 'artifact_review').map(decision => <li key={decision.decisionId}>
                    <div><Badge tone={decision.status === 'approved' ? 'green' : decision.status === 'rejected' ? 'red' : 'amber'}>{decisionStatuses[decision.status]}</Badge><strong>v{decision.artifactVersion} · 修订 {decision.artifactRevision}</strong><small>{decision.requestedBy} · {formatTime(decision.createdAt)}</small></div>
                    <p>{decision.rationale}</p>
                    {decision.reviewStartedAt && <small>开始评审：{formatTime(decision.reviewStartedAt)}</small>}
                    {decision.decidedAt && <small>决策：{decision.decidedBy} · {formatTime(decision.decidedAt)} · {decision.resolutionReason}</small>}
                  </li>)}</ol>
                  : <p className="twb-muted">尚未提交人工评审。</p>}
                <div className="twb-work-artifact-review-actions">
                  {!readOnly && artifact.status === 'generated' && <button type="button" disabled={busy} onClick={() => { setReason(''); setActionError(''); setDialog({ kind: 'submit', artifact }) }}>提交评审</button>}
                  {!readOnly && artifact.status === 'submitted' && pending && !pending.reviewStartedAt && <button type="button" disabled={busy} onClick={() => void startReview(artifact, pending)}>开始评审</button>}
                  {!readOnly && artifact.status === 'under_review' && pending && <>
                    <button type="button" disabled={busy} className="twb-primary" onClick={() => { setReason(''); setActionError(''); setDialog({ kind: 'resolve', artifact, decision: pending, outcome: 'approved' }) }}><Check size={12} />批准</button>
                    <button type="button" disabled={busy} className="twb-danger" onClick={() => { setReason(''); setActionError(''); setDialog({ kind: 'resolve', artifact, decision: pending, outcome: 'rejected' }) }}><X size={12} />拒绝</button>
                  </>}
                  {artifact.status === 'rejected' && <small className="twb-muted">该版本已拒绝；请先追加新 locator 的版本，再重新提交。</small>}
                </div>
              </section>
              <section className="twb-work-artifact-subsection">
                <h4><ArrowUpRight size={13} />正式资产晋升 <span>{promotions.length}</span></h4>
                {promotions.length ? <ul className="twb-work-artifact-promotions">{promotions.map(promotion => {
                  const status = promotionStatuses[promotion.status]
                  const decision = work.artifactDecisions.find(item => item.decisionId === promotion.decisionId)
                  return <li key={promotion.promotionId}>
                    <div><Badge tone={status.tone}>{status.label}</Badge><strong>{promotionTypes[promotion.targetType]}</strong><small>Project {promotion.projectId} · 成果 v{promotion.artifactVersion}</small></div>
                    {promotion.targetAssetId && <p>正式资产：<code>{promotion.targetAssetId}</code> · revision {promotion.targetRevision}{promotion.targetVersionId ? ` · Version ${promotion.targetVersionId}` : ''}</p>}
                    {promotion.errorMessage && <p className="twb-tone-red">{promotion.errorCode} · {promotion.errorMessage}</p>}
                    {decision && <small>晋升理由：{decision.rationale} · {decision.decidedBy || decision.requestedBy}</small>}
                  </li>
                })}</ul> : <p className="twb-muted">尚未晋升到 Project 正式资产。只有已接受成果可进入晋升流程。</p>}
              </section>
            </div>}
          </li>
        })}
      </ul>}
    {actionError && <div className="twb-alert" role="alert"><strong>评审操作失败</strong><span>{actionError}</span><button type="button" onClick={() => setActionError('')}>关闭</button></div>}
    {dialog && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(undefined) }}>
      <form className="twb-work-dialog twb-work-transition-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-work-artifact-dialog-title" onSubmit={submitDialog}>
        <header><div><h2 id="twb-work-artifact-dialog-title">{dialog.kind === 'submit' ? '提交成果评审' : dialog.outcome === 'approved' ? '批准成果' : '拒绝成果'}</h2><p>{artifactDisplayTitle(dialog.artifact)} · v{dialog.artifact.latestVersion} · 操作绑定当前成果版本。</p></div><button type="button" aria-label="关闭评审窗口" disabled={busy} onClick={() => setDialog(undefined)}><X size={16} /></button></header>
        <label className="twb-work-form-field"><span>{dialog.kind === 'submit' ? '提交说明' : '决策理由'} <i>必填</i></span><textarea required minLength={1} maxLength={2000} rows={4} autoFocus value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder={dialog.kind === 'submit' ? '说明本版本的交付内容与评审重点。' : '说明批准依据或拒绝原因。'} /></label>
        <footer><button type="button" disabled={busy} onClick={() => setDialog(undefined)}>取消</button><button type="submit" className={dialog.kind === 'resolve' && dialog.outcome === 'rejected' ? 'twb-danger' : 'twb-primary'} disabled={busy || !reason.trim()}>{busy ? '正在提交…' : '确认'}</button></footer>
      </form>
    </div>}
  </section>
}
