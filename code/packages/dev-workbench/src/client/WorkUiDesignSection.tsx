import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Camera, FileText, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { ArtifactDecision, ProjectRow, UiDesignCapabilities, UiDesignDraft, UiDesignVersionSummary, UiDesignVersionView, Work } from '../shared/api.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { Badge, Empty, Loading, type Tone } from './ui.js'

const levelLabels: Record<string, string> = {
  none: '无 UI 影响', minor: '局部修订', major: '重要变化', new: '新页面/新流程', unknown: '待确认',
}
const levelTones: Record<string, Tone> = {
  none: 'gray', minor: 'blue', major: 'amber', new: 'blue', unknown: 'red',
}

/** 证据图有效尺寸过小（1×1 占位）时空白边框看起来像加载失败；换成明确的占位说明。 */
function EvidenceImage({ src, alt }: { src: string; alt: string }) {
  const [placeholder, setPlaceholder] = useState(false)
  if (placeholder) return <div className="twb-ui-design-shot-placeholder"><FileText size={18} />占位截图（无有效画面）</div>
  return <img src={src} alt={alt} onLoad={event => { const image = event.currentTarget; if (image.naturalWidth <= 1 && image.naturalHeight <= 1) setPlaceholder(true) }} />
}
const versionStatusLabels: Record<string, string> = {
  generated: '已生成', submitted: '待评审', under_review: '评审中', accepted: '已批准',
  rejected: '已拒绝', archived: '已归档', superseded: '已被替代',
}
const versionStatusTones: Record<string, Tone> = {
  generated: 'blue', submitted: 'amber', under_review: 'amber', accepted: 'green',
  rejected: 'red', archived: 'gray', superseded: 'gray',
}
const capabilityLabels: Record<string, string> = {
  available: '可用', unavailable: '不可用', blocked: '已阻塞', unknown: '未探测',
}

type Dialog =
  | { kind: 'impact' }
  | { kind: 'register' }
  | { kind: 'qa' }
  | { kind: 'refine' }
  | { kind: 'review'; action: 'submit' | 'approve' | 'reject'; version: UiDesignVersionSummary; decision?: ArtifactDecision }

function idempotencyKey(prefix: string): string {
  return `ui-design:${prefix}:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}

function latestImpact(work: Work): { level: string; reason: string; recordedAt: string } | null {
  const artifact = (work.artifacts ?? []).find(item => item.versions[item.versions.length - 1]?.metadata.uiKind === 'impact')
  const version = artifact?.versions[artifact.versions.length - 1]
  if (!version) return null
  return {
    level: String(version.metadata.level || 'unknown'),
    reason: String(version.metadata.reason || ''),
    recordedAt: String(version.metadata.recordedAt || ''),
  }
}

function pendingDecision(work: Work, artifactId: string): ArtifactDecision | undefined {
  return [...(work.artifactDecisions ?? [])]
    .filter(item => item.artifactId === artifactId && item.decisionType === 'artifact_review' && item.status === 'pending')
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
}

export function WorkUiDesignSection({ api, work, readOnly = false, onWorkUpdated }: {
  api: WorkbenchRemote
  work: Work
  readOnly?: boolean
  onWorkUpdated: (work: Work) => void
}) {
  const projectId = work.projectLinks[0]?.projectId ?? ''
  const impact = useMemo(() => latestImpact(work), [work])
  const [capabilities, setCapabilities] = useState<UiDesignCapabilities | null>(null)
  const [versions, setVersions] = useState<UiDesignVersionSummary[]>([])
  const [selected, setSelected] = useState<{ designId: string; version: number } | null>(null)
  const [detail, setDetail] = useState<UiDesignVersionView | null>(null)
  const [shots, setShots] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [drafts, setDrafts] = useState<UiDesignDraft[]>([])
  const [draftsLoading, setDraftsLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [level, setLevel] = useState(impact?.level ?? 'unknown')
  const [reason, setReason] = useState('')
  const [selectedDraft, setSelectedDraft] = useState('')
  const [projects, setProjects] = useState<ProjectRow[]>([])
  const [linkProjectId, setLinkProjectId] = useState('')
  const [linking, setLinking] = useState(false)
  const [qaSummary, setQaSummary] = useState('')
  const [qaBrowser, setQaBrowser] = useState<'used' | 'unavailable' | 'unknown'>('unavailable')
  const [qaClassification, setQaClassification] = useState<'expected' | 'implementation-regression' | 'design-baseline-change-required' | 'environment-noise' | 'inconclusive'>('inconclusive')
  const [qaSeverity, setQaSeverity] = useState<'blocker' | 'major' | 'minor' | 'info'>('minor')
  const [qaNote, setQaNote] = useState('')
  const [refineNode, setRefineNode] = useState('')
  const [refineInstruction, setRefineInstruction] = useState('')
  const [refineExpected, setRefineExpected] = useState('')
  const [refineAllowTokens, setRefineAllowTokens] = useState(false)
  const [refineAllowShared, setRefineAllowShared] = useState(false)

  useEffect(() => {
    if (projectId) return
    let active = true
    void value(api.workspace()).then(workspace => {
      if (active) setProjects(workspace.projects)
    }).catch(() => undefined)
    return () => { active = false }
  }, [api, projectId])

  const linkProject = async (): Promise<void> => {
    if (!linkProjectId || linking) return
    setLinking(true)
    setError('')
    try {
      await value(api.linkWorkProject({
        workId: work.workId,
        projectId: linkProjectId,
        relationType: 'context',
        isPrimary: false,
        expectedWorkRevision: work.revision,
      }))
      await syncWork()
      setNotice('已关联项目，可以开始登记设计版本')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLinking(false)
    }
  }

  const loadVersions = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    else setRefreshing(true)
    setError('')
    try {
      const list = await value(api.listUiDesignVersions(work.workId))
      setVersions(list.filter(item => item.uiKind === 'prototype'))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [api, work.workId])

  useEffect(() => { void loadVersions() }, [loadVersions])

  useEffect(() => {
    let active = true
    void value(api.getUiDesignCapabilities()).then(result => { if (active) setCapabilities(result) }).catch(() => undefined)
    return () => { active = false }
  }, [api])

  useEffect(() => {
    if (!selected && versions.length) setSelected({ designId: versions[0].designId, version: versions[0].designVersion })
  }, [versions, selected])

  useEffect(() => {
    if (!selected) { setDetail(null); return }
    let active = true
    setDetailLoading(true)
    setShots({})
    void value(api.getUiDesignVersion(work.workId, selected.designId, selected.version))
      .then(result => { if (active) setDetail(result) })
      .catch(cause => { if (active) setError(errorText(cause)) })
      .finally(() => { if (active) setDetailLoading(false) })
    return () => { active = false }
  }, [api, selected, work.workId, work.revision])

  useEffect(() => {
    const manifest = detail?.manifest
    if (!manifest || !projectId) { setShots({}); return }
    const evidence = manifest.evidence.slice(0, 4)
    if (!evidence.length) { setShots({}); return }
    let active = true
    void Promise.all(evidence.map(async item => {
      try {
        const file = await value(api.readUiDesignFile({
          workId: work.workId, projectId, designId: manifest.designId, version: manifest.version,
          path: item.path, encoding: 'base64',
        }))
        return [item.path, `data:${item.mediaType};base64,${file.content}`] as const
      } catch {
        return null
      }
    })).then(entries => {
      if (!active) return
      const output: Record<string, string> = {}
      for (const entry of entries) if (entry) output[entry[0]] = entry[1]
      setShots(output)
    })
    return () => { active = false }
  }, [api, detail, projectId, work.workId])

  const syncWork = async (): Promise<void> => {
    const latest = await value(api.getWork(work.workId))
    if (latest) onWorkUpdated(latest)
  }

  const openRegister = async (): Promise<void> => {
    if (!projectId) { setError('先为工作任务关联项目，才能登记原型版本'); return }
    setDialog({ kind: 'register' })
    setDraftsLoading(true)
    setDrafts([])
    setSelectedDraft('')
    try {
      const list = await value(api.listUiDesignDrafts({ workId: work.workId, projectId }))
      setDrafts(list)
      if (list.length) setSelectedDraft(`${list[0].designId}@${list[0].version}`)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setDraftsLoading(false)
    }
  }

  const submitImpact = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await value(api.recordUiImpact({
        workId: work.workId,
        expectedWorkRevision: work.revision,
        level: level as 'none' | 'minor' | 'major' | 'new' | 'unknown',
        reason: reason.trim(),
      }))
      await syncWork()
      await loadVersions(true)
      setDialog(null)
      setReason('')
      setNotice('UI 影响判定已保存')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const submitRegistration = async (): Promise<void> => {
    if (busy || !projectId) return
    const draft = drafts.find(item => `${item.designId}@${item.version}` === selectedDraft)
    if (!draft) { setError('请选择可登记的原型版本'); return }
    setBusy(true)
    setError('')
    try {
      const result = await value(api.registerUiDesignVersion({
        workId: work.workId,
        projectId,
        designId: draft.designId,
        version: draft.version,
        expectedWorkRevision: work.revision,
        idempotencyKey: idempotencyKey('register'),
      }))
      await syncWork()
      await loadVersions(true)
      setSelected({ designId: result.designId, version: result.designVersion })
      setDialog(null)
      setNotice(`已登记 ${result.designId} v${result.designVersion}`)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const submitReview = async (action: 'submit' | 'approve' | 'reject', version: UiDesignVersionSummary, decision?: ArtifactDecision): Promise<void> => {
    if (busy) return
    const text = reason.trim()
    if (!text) { setError('请填写评审原因'); return }
    setBusy(true)
    setError('')
    try {
      if (action === 'submit') {
        await value(api.submitWorkArtifact({
          workId: work.workId,
          artifactId: version.artifactId,
          expectedWorkRevision: work.revision,
          expectedArtifactRevision: version.artifactRevision,
          artifactVersion: version.artifactVersion,
          idempotencyKey: idempotencyKey('submit'),
          rationale: text,
        }))
      } else if (decision) {
        let workRevision = work.revision
        let artifactRevision = version.artifactRevision
        const currentArtifact = (work.artifacts ?? []).find(item => item.artifactId === version.artifactId)
        if (currentArtifact) artifactRevision = currentArtifact.revision
        // 决定之前必须先进入评审；startWorkArtifactReview 会把 submitted 推进到 under_review。
        if (currentArtifact?.status === 'submitted') {
          await value(api.startWorkArtifactReview({
            workId: work.workId,
            decisionId: decision.decisionId,
            expectedWorkRevision: workRevision,
            expectedArtifactRevision: currentArtifact.revision,
            idempotencyKey: idempotencyKey('review-start'),
          }))
          const [latestWork, latestArtifact] = await Promise.all([
            value(api.getWork(work.workId)),
            value(api.getWorkArtifact(work.workId, version.artifactId)),
          ])
          if (!latestWork || !latestArtifact) throw new Error('评审状态刷新失败，请重试')
          workRevision = latestWork.revision
          artifactRevision = latestArtifact.revision
        }
        await value(api.decideWorkArtifact({
          workId: work.workId,
          decisionId: decision.decisionId,
          expectedWorkRevision: workRevision,
          expectedArtifactRevision: artifactRevision,
          decision: action === 'approve' ? 'approved' : 'rejected',
          reason: text,
          idempotencyKey: idempotencyKey(action),
        }))
      }
      await syncWork()
      await loadVersions(true)
      setDialog(null)
      setReason('')
      setNotice(action === 'submit' ? '已提交评审' : action === 'approve' ? '已批准为任务基线' : '已驳回')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const generateHandoff = async (version: UiDesignVersionSummary): Promise<void> => {
    if (!projectId || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await value(api.generateUiHandoff({
        workId: work.workId, projectId, designId: version.designId, designVersion: version.designVersion, expectedWorkRevision: work.revision,
      }))
      await syncWork()
      await loadVersions(true)
      setNotice(`已生成交接 ${result.path}（新鲜度：${result.stale === 'unverified' ? '未验证' : result.stale}）`)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const promoteBaseline = async (version: UiDesignVersionSummary): Promise<void> => {
    if (!projectId || busy) return
    const manifestChecksum = detail?.manifest?.manifestChecksum ?? version.manifestChecksum
    if (!manifestChecksum) { setError('缺少 Manifest checksum，不能晋升项目设计资产'); return }
    setBusy(true)
    setError('')
    try {
      await value(api.promoteWorkArtifact({
        workId: work.workId,
        artifactId: version.artifactId,
        expectedWorkRevision: work.revision,
        expectedArtifactRevision: version.artifactRevision,
        artifactVersion: version.artifactVersion,
        projectId,
        targetType: 'ui_baseline',
        idempotencyKey: idempotencyKey('promote'),
        rationale: '批准的设计基线晋升为项目设计资产',
        payload: {
          designId: version.designId,
          designVersion: version.designVersion,
          manifestChecksum,
          screenIds: detail?.manifest?.screens.map(screen => screen.screenId) ?? [],
          requirementRefs: detail?.manifest?.sourceRefs.map(ref => ref.sourceId) ?? [],
        },
      }))
      await syncWork()
      await loadVersions(true)
      setNotice('已写入项目设计索引')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const submitQa = async (): Promise<void> => {
    if (!projectId || !selectedVersion || busy) return
    if (!qaSummary.trim()) { setError('请填写验收结论'); return }
    setBusy(true)
    setError('')
    try {
      const result = await value(api.recordUiQa({
        workId: work.workId,
        projectId,
        designId: selectedVersion.designId,
        designVersion: selectedVersion.designVersion,
        summary: qaSummary.trim(),
        browser: qaBrowser,
        findings: [{ classification: qaClassification, severity: qaSeverity, note: qaNote.trim() || qaSummary.trim() }],
        evidence: qaNote.trim() ? [{ kind: 'note', note: qaNote.trim() }] : [],
      }))
      await syncWork()
      await loadVersions(true)
      setDialog(null)
      setQaSummary('')
      setQaNote('')
      setNotice(`UI 验收已记录：${result.result === 'blocked' ? '浏览器/环境不可用，标记 blocked' : result.result === 'pass' ? '通过' : result.result === 'fail' ? '不通过' : '未验证'}`)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const submitRefine = async (): Promise<void> => {
    if (!projectId || !selectedVersion || busy) return
    if (!refineNode) { setError('请选择一个稳定节点再创建微调请求'); return }
    if (!refineInstruction.trim()) { setError('请填写微调要求'); return }
    setBusy(true)
    setError('')
    try {
      await value(api.createUiVisualEdit({
        workId: work.workId,
        projectId,
        designId: selectedVersion.designId,
        designVersion: selectedVersion.designVersion,
        target: { nodeId: refineNode },
        instruction: refineInstruction.trim(),
        scope: {
          allowedNodeIds: [refineNode],
          protectedNodeIds: [],
          allowTokenChanges: refineAllowTokens,
          allowSharedComponentChanges: refineAllowShared,
          allowRouteChanges: false,
          allowMockChanges: false,
        },
        expectedOutcome: refineExpected.split('\n').map(line => line.trim()).filter(Boolean),
      }))
      await syncWork()
      await loadVersions(true)
      setDialog(null)
      setRefineInstruction('')
      setRefineExpected('')
      setNotice('微调请求已记录（未执行文件修改）')
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const selectedVersion = selected ? versions.find(item => item.designId === selected.designId && item.designVersion === selected.version) : undefined
  const pending = selectedVersion ? pendingDecision(work, selectedVersion.artifactId) : undefined
  const promoted = selectedVersion
    ? (work.artifactPromotions ?? []).some(item => item.artifactId === selectedVersion.artifactId && item.artifactVersion === selectedVersion.artifactVersion && item.projectId === projectId && item.targetType === 'ui_baseline' && item.status === 'succeeded')
    : false

  return <section className="twb-card twb-work-detail-description" aria-labelledby="twb-ui-design-title">
    <div className="twb-work-detail-heading">
      <div>
        <h3 id="twb-ui-design-title">UI 设计</h3>
        <p>设计版本、静态证据与任务基线；实时预览不可用时只展示静态截图与产物。</p>
      </div>
      <div className="twb-flags">
        <Badge tone={impact ? (levelTones[impact.level] ?? 'gray') : 'gray'}>{impact ? levelLabels[impact.level] ?? impact.level : '尚未判定'}</Badge>
        <Badge tone={capabilities?.preview === 'available' ? 'green' : capabilities?.preview === 'blocked' ? 'red' : 'gray'}>
          预览{capabilities ? capabilityLabels[capabilities.preview] ?? capabilities.preview : '未探测'}
        </Badge>
        <button disabled={refreshing} onClick={() => { void loadVersions(true) }}><RefreshCw size={14} className={refreshing ? 'twb-spin' : ''} />刷新</button>
      </div>
    </div>

    {notice && <div className="twb-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
    {error && <div className="twb-alert" role="alert"><strong>UI 设计操作失败</strong><span>{error}</span><button type="button" onClick={() => setError('')}>关闭</button></div>}

    {impact ? <div className="twb-ui-design-impact">
      <div><strong>影响判定：{levelLabels[impact.level] ?? impact.level}</strong><p>{impact.reason || '未填写理由'}</p></div>
      <button disabled={readOnly} onClick={() => { setLevel(impact.level); setReason(impact.reason); setDialog({ kind: 'impact' }) }}>调整判定</button>
    </div> : <div className="twb-ui-design-impact">
      <div><strong>尚未记录 UI 影响</strong><p>开发前先判定是否涉及用户可见界面；unknown 不能当作 none。</p></div>
      <button className="twb-primary" disabled={readOnly} onClick={() => { setLevel('unknown'); setReason(''); setDialog({ kind: 'impact' }) }}>记录影响判定</button>
    </div>}

    {!projectId
      ? <div className="twb-ui-design-link">
        <p className="twb-muted">这个工作任务还没有关联项目。先关联项目，才能在设计工作区创建和登记原型版本。</p>
        {!readOnly && <div className="twb-ui-design-link-controls">
          <label><span>关联项目</span><select aria-label="关联项目" value={linkProjectId} disabled={linking} onChange={event => setLinkProjectId(event.target.value)}><option value="">选择项目</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name || project.id}</option>)}</select></label>
          <button className="twb-primary" disabled={linking || !linkProjectId} onClick={() => { void linkProject() }}>{linking ? '正在关联…' : '关联项目'}</button>
        </div>}
      </div>
      : loading
        ? <Loading label="正在读取设计版本…" />
        : versions.length === 0
          ? <Empty title="还没有已登记的设计版本">
            <p>原型由 UI 设计 Agent 写入项目根的 <code>.dsh-workbench/ui-prototypes/</code>；生成 manifest 后在这里登记。</p>
            <button className="twb-primary" disabled={readOnly} onClick={() => { void openRegister() }}>登记版本</button>
          </Empty>
          : <div className="twb-ui-design-layout">
            <div className="twb-ui-design-versions" role="list" aria-label="设计版本列表">
              <div className="twb-ui-design-versions-head"><strong>设计版本</strong><button disabled={readOnly} onClick={() => { void openRegister() }}>登记版本</button></div>
              {versions.map(item => <button key={item.artifactId} role="listitem" className={`twb-ui-design-version ${selected?.designId === item.designId && selected.version === item.designVersion ? 'is-active' : ''}`} onClick={() => setSelected({ designId: item.designId, version: item.designVersion })}>
                <span><strong>{item.designId}</strong> v{item.designVersion}</span>
                <span className="twb-flags"><Badge tone={versionStatusTones[item.status] ?? 'gray'}>{versionStatusLabels[item.status] ?? item.status}</Badge></span>
              </button>)}
            </div>
            <div className="twb-ui-design-detail">
              {detailLoading ? <Loading label="正在读取版本详情…" /> : !detail ? <Empty title="选择一个设计版本"><p>从左侧选择版本查看页面、场景与截图证据。</p></Empty> : <>
                <div className="twb-ui-design-detail-head">
                  <div><strong>{detail.summary.designId} v{detail.summary.designVersion}</strong><p>{detail.summary.title} · 更新于 {detail.summary.updatedAt}</p></div>
                  <div className="twb-flags">
                    <Badge tone={versionStatusTones[detail.summary.status] ?? 'gray'}>{versionStatusLabels[detail.summary.status] ?? detail.summary.status}</Badge>
                    {detail.summary.manifestChecksum && <Badge tone="gray">manifest {detail.summary.manifestChecksum.slice(0, 8)}</Badge>}
                  </div>
                </div>
                {detail.warnings.length > 0 && <div className="twb-alert" role="status"><strong>版本提示</strong><span>{detail.warnings.join('；')}</span></div>}
                {detail.manifest ? <>
                  <p className="twb-muted">入口路由 {detail.manifest.entryRoute || '未记录'} · 视口 {detail.manifest.viewports.join(' / ') || '未记录'} · 文件 {detail.files.length} 个</p>
                  <div className="twb-ui-design-table-wrap">
                    <table className="twb-ui-design-table"><caption>页面清单</caption><thead><tr><th>Screen</th><th>Route</th><th>状态</th><th>场景</th></tr></thead>
                      <tbody>{detail.manifest.screens.map(screen => <tr key={screen.screenId}><td>{screen.name}<small>{screen.screenId}</small></td><td><code>{screen.route}</code></td><td>{screen.reachableStates.join(' / ') || '未记录'}</td><td>{screen.mockScenarioRefs.join(' / ') || '未记录'}</td></tr>)}</tbody>
                    </table>
                  </div>
                  <div className="twb-ui-design-table-wrap">
                    <table className="twb-ui-design-table"><caption>Mock 场景</caption><thead><tr><th>场景</th><th>类别</th><th>数据来源</th></tr></thead>
                      <tbody>{detail.manifest.mockScenarios.map(scenario => <tr key={scenario.scenarioId}><td>{scenario.scenarioId}</td><td>{scenario.category}</td><td>{scenario.dataSource}</td></tr>)}</tbody>
                    </table>
                  </div>
                  <div className="twb-ui-design-evidence">
                    <div className="twb-ui-design-evidence-head"><strong><Camera size={14} /> 截图证据</strong><span>{detail.manifest.evidence.length ? `${detail.manifest.evidence.length} 张` : '未提供'}</span></div>
                    {detail.manifest.evidence.length === 0
                      ? <p className="twb-muted">没有截图证据；验收时必须标记 <code>unverified</code>，不能用通过色。</p>
                      : <div className="twb-ui-design-shots">{detail.manifest.evidence.slice(0, 4).map(item => <figure key={item.path}>
                        {shots[item.path] ? <EvidenceImage src={shots[item.path]} alt={`${item.screenId} ${item.viewport} ${item.scenario}`} /> : <div className="twb-ui-design-shot-placeholder"><FileText size={18} />未加载</div>}
                        <figcaption>{item.screenId} · {item.viewport} · {item.scenario}</figcaption>
                      </figure>)}</div>}
                  </div>
                </> : <p className="twb-muted">Manifest 暂不可读；版本记录仍保留。修复 store 文件后可重新刷新。</p>}
                {!readOnly && <div className="twb-ui-design-actions">
                  {pending
                    ? <><button className="twb-primary" disabled={busy} onClick={() => { setReason(''); setDialog({ kind: 'review', action: 'approve', version: detail.summary, decision: pending }) }}>批准基线</button><button className="twb-danger" disabled={busy} onClick={() => { setReason(''); setDialog({ kind: 'review', action: 'reject', version: detail.summary, decision: pending }) }}>驳回</button></>
                    : detail.summary.status === 'accepted'
                      ? <><button disabled={busy} onClick={() => { void generateHandoff(detail.summary) }}><ShieldCheck size={14} />生成开发交接</button><button disabled={busy} onClick={() => { setQaSummary(''); setQaNote(''); setDialog({ kind: 'qa' }) }}>记录 UI 验收</button>{promoted ? <Badge tone="green">已晋升项目资产</Badge> : <button disabled={busy} onClick={() => { void promoteBaseline(detail.summary) }}>晋升项目资产</button>}</>
                      : <button className="twb-primary" disabled={busy} onClick={() => { setReason(''); setDialog({ kind: 'review', action: 'submit', version: detail.summary }) }}>提交评审</button>}
                  <button disabled={busy} onClick={() => { void openRegister() }}>登记新版本</button>
                  <button disabled={busy || !detail.manifest} onClick={() => { const node = detail.manifest?.screens.flatMap(screen => screen.stableNodeIds)[0] ?? ''; setRefineNode(node); setRefineInstruction(''); setRefineExpected(''); setDialog({ kind: 'refine' }) }}>视觉微调</button>
                </div>}
              </>}
            </div>
          </div>}

    {dialog?.kind === 'impact' && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-ui-impact-title" onSubmit={event => { event.preventDefault(); void submitImpact() }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null) }}>
        <header><div><h2 id="twb-ui-impact-title">记录 UI 影响判定</h2><p>unknown 不当作 none；理由会写入任务成果。</p></div><button type="button" aria-label="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={17} /></button></header>
        <label className="twb-work-form-field"><span>等级</span><select value={level} disabled={busy} onChange={event => setLevel(event.target.value)}><option value="none">none · 无 UI 影响</option><option value="minor">minor · 局部修订</option><option value="major">major · 重要变化</option><option value="new">new · 新页面/新流程</option><option value="unknown">unknown · 待确认</option></select></label>
        <label className="twb-work-form-field"><span>理由 <i>必填</i></span><textarea required maxLength={4000} rows={4} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="说明依据：涉及页面、共享组件、设计系统影响或缺失上下文。" /></label>
        <footer><button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="submit" className="twb-primary" disabled={busy || !reason.trim()}>{busy ? '正在保存…' : '保存判定'}</button></footer>
      </form>
    </div>}

    {dialog?.kind === 'register' && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-ui-register-title" onSubmit={event => { event.preventDefault(); void submitRegistration() }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null) }}>
        <header><div><h2 id="twb-ui-register-title">登记设计版本</h2><p>从项目根的 <code>.dsh-workbench/ui-prototypes/</code> 读取 Manifest，校验后写入任务成果。</p></div><button type="button" aria-label="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={17} /></button></header>
        {draftsLoading ? <Loading label="正在扫描原型目录…" /> : drafts.length === 0
          ? <Empty title="没有可登记版本"><p>先让 UI 设计 Agent 在原型目录生成 <code>manifest.yaml</code>，或检查 Manifest 是否通过校验。</p></Empty>
          : <label className="twb-work-form-field"><span>可登记版本</span><select value={selectedDraft} disabled={busy} onChange={event => setSelectedDraft(event.target.value)}>{drafts.map(draft => <option key={`${draft.designId}@${draft.version}`} value={`${draft.designId}@${draft.version}`}>{draft.designId} v{draft.version}{draft.manifest ? ` · ${draft.manifest.screens.length} 个页面` : ' · Manifest 未通过校验'}</option>)}</select></label>}
        {drafts.some(draft => draft.warnings.length) && <p className="twb-muted">部分版本有校验警告；登记前请先修复 Manifest。</p>}
        <footer><button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="submit" className="twb-primary" disabled={busy || !selectedDraft}>{busy ? '正在登记…' : '登记版本'}</button></footer>
      </form>
    </div>}

    {dialog?.kind === 'review' && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-ui-review-title" onSubmit={event => { event.preventDefault(); void submitReview(dialog.action, dialog.version, dialog.decision) }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null) }}>
        <header><div><h2 id="twb-ui-review-title">{dialog.action === 'submit' ? '提交设计评审' : dialog.action === 'approve' ? '批准设计基线' : '驳回设计评审'}</h2><p>评审绑定精确版本；批准后该版本成为任务基线，后续修改生成后继版本。</p></div><button type="button" aria-label="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={17} /></button></header>
        <p className="twb-muted">{dialog.version.designId} v{dialog.version.designVersion} · {versionStatusLabels[dialog.version.status] ?? dialog.version.status}</p>
        <label className="twb-work-form-field"><span>{dialog.action === 'submit' ? '评审说明' : '决策原因'} <i>必填</i></span><textarea required maxLength={2000} rows={4} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
        <footer><button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="submit" className={dialog.action === 'reject' ? 'twb-danger' : 'twb-primary'} disabled={busy || !reason.trim()}>{busy ? '正在提交…' : dialog.action === 'submit' ? '提交评审' : dialog.action === 'approve' ? '确认批准' : '确认驳回'}</button></footer>
      </form>
    </div>}

    {dialog?.kind === 'qa' && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-ui-qa-title" onSubmit={event => { event.preventDefault(); void submitQa() }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null) }}>
        <header><div><h2 id="twb-ui-qa-title">记录 UI 验收</h2><p>没有真实浏览器或环境证据时结果标记 blocked，不显示通过；差异分类与证据会写入任务成果。</p></div><button type="button" aria-label="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={17} /></button></header>
        <label className="twb-work-form-field"><span>验收结论 <i>必填</i></span><textarea required maxLength={4000} rows={3} value={qaSummary} disabled={busy} onChange={event => setQaSummary(event.target.value)} placeholder="实际运行结果、与基线的主要差异和未验证项。" /></label>
        <label className="twb-work-form-field"><span>浏览器情况</span><select aria-label="浏览器情况" value={qaBrowser} disabled={busy} onChange={event => setQaBrowser(event.target.value as 'used' | 'unavailable' | 'unknown')}><option value="used">真实浏览器已执行</option><option value="unavailable">浏览器/环境不可用</option><option value="unknown">未确认</option></select></label>
        <label className="twb-work-form-field"><span>差异分类</span><select aria-label="差异分类" value={qaClassification} disabled={busy} onChange={event => setQaClassification(event.target.value as typeof qaClassification)}><option value="expected">expected</option><option value="implementation-regression">implementation-regression</option><option value="design-baseline-change-required">design-baseline-change-required</option><option value="environment-noise">environment-noise</option><option value="inconclusive">inconclusive</option></select></label>
        <label className="twb-work-form-field"><span>严重性</span><select aria-label="严重性" value={qaSeverity} disabled={busy} onChange={event => setQaSeverity(event.target.value as typeof qaSeverity)}><option value="blocker">blocker</option><option value="major">major</option><option value="minor">minor</option><option value="info">info</option></select></label>
        <label className="twb-work-form-field"><span>差异说明 / 证据</span><textarea maxLength={2000} rows={3} value={qaNote} disabled={busy} onChange={event => setQaNote(event.target.value)} placeholder="可选：证据路径、复现条件或具体差异。" /></label>
        <footer><button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="submit" className="twb-primary" disabled={busy || !qaSummary.trim()}>{busy ? '正在保存…' : '保存验收'}</button></footer>
      </form>
    </div>}
  {dialog?.kind === 'refine' && <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialog(null) }}>
      <form className="twb-work-dialog" role="dialog" aria-modal="true" aria-labelledby="twb-ui-refine-title" onSubmit={event => { event.preventDefault(); void submitRefine() }} onKeyDown={event => { if (event.key === 'Escape' && !busy) setDialog(null) }}>
        <header><div><h2 id="twb-ui-refine-title">创建视觉微调请求</h2><p>记录选中节点、范围锁定与预期结果；本步骤只登记请求，不执行文件修改。</p></div><button type="button" aria-label="关闭" disabled={busy} onClick={() => setDialog(null)}><X size={17} /></button></header>
        <label className="twb-work-form-field"><span>稳定节点</span><select aria-label="稳定节点" value={refineNode} disabled={busy} onChange={event => setRefineNode(event.target.value)}>{(detail?.manifest?.screens.flatMap(screen => screen.stableNodeIds) ?? []).map(node => <option key={node} value={node}>{node}</option>)}</select></label>
        <label className="twb-work-form-field"><span>微调要求 <i>必填</i></span><textarea required maxLength={4000} rows={3} value={refineInstruction} disabled={busy} onChange={event => setRefineInstruction(event.target.value)} placeholder="例如：仅调整当前卡片高度，其他卡片、导航和全局 token 不动。" /></label>
        <label className="twb-work-form-field"><span>预期结果（每行一条）</span><textarea maxLength={2000} rows={2} value={refineExpected} disabled={busy} onChange={event => setRefineExpected(event.target.value)} /></label>
        <label className="twb-work-form-check"><input type="checkbox" checked={refineAllowTokens} disabled={busy} onChange={event => setRefineAllowTokens(event.target.checked)} />允许修改全局 token</label>
        <label className="twb-work-form-check"><input type="checkbox" checked={refineAllowShared} disabled={busy} onChange={event => setRefineAllowShared(event.target.checked)} />允许修改共享组件</label>
        <footer><button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="submit" className="twb-primary" disabled={busy || !refineInstruction.trim() || !refineNode}>{busy ? '正在记录…' : '记录微调请求'}</button></footer>
      </form>
    </div>}
  </section>
}
