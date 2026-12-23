import React, { useEffect, useState } from 'react'
import { GitCompare, History, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type {
  RequirementRow,
  RequirementVersion,
  RequirementVersionActivationPreflightResult,
  RequirementVersionApproveRequest,
  RequirementVersionCompareResult,
  RequirementVersionListResult,
} from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { errorText, value } from '../api.js'
import { RequirementTracePanel } from './RequirementTracePanel.js'
import { Badge, Field, dialogKeys, formatTime, useDialogFocus } from '../ui.js'

export interface RequirementVersionApprovalDraft {
  requirementVersionId: string
  request: RequirementVersionApproveRequest['request']
}

export interface RequirementVersionDocGate {
  blocked: boolean
  warning: boolean
  reason: string
}

export interface RequirementVersionDialogViewProps {
  requirementId: string
  requirementTitle: string
  tracePanel?: React.ReactNode
  traceOnly?: boolean
  list?: RequirementVersionListResult
  loading?: boolean
  preflight?: RequirementVersionActivationPreflightResult
  compare?: RequirementVersionCompareResult
  actionError?: string
  busy?: boolean
  /** 模块产品文档门槛：阻塞时禁用「评审并启用」，人工审批仍可单独记录。 */
  docGate?: RequirementVersionDocGate
  onClose?: () => void
  /** 文档门槛阻塞时跳到产品文档页，避免用户停在死路。 */
  onOpenDocs?: () => void
  /** 历史需求没有版本依据时，从死路给出下一步：打开「完善此需求」生成可评审版本。 */
  onRefine?: () => void
  onApprove?: (approval: RequirementVersionApprovalDraft) => Promise<void> | void
  /** 评审并启用：内部串人工审批 → 预检 → activate，成功后刷新版本与资产。 */
  onApproveAndActivate?: (approval: RequirementVersionApprovalDraft) => Promise<void> | void
  onPreflight?: (requirementVersionId: string) => Promise<void> | void
  onCompare?: (fromVersionId: string, toVersionId: string) => Promise<void> | void
}

const STATUS_LABELS: Record<RequirementVersion['status'], string> = {
  active: 'Active（当前基线）',
  draft: 'Draft（待审批）',
  review: 'Review（待审批）',
  superseded: 'Superseded（已被替代）',
}

function idempotencyKey(): string {
  const source = globalThis.crypto
  if (source && typeof source.randomUUID === 'function') return source.randomUUID()
  return `approval-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function resultError(result: { errorCode?: string; errorMessage?: string } | undefined): string {
  if (!result) return ''
  return [result.errorCode, result.errorMessage].filter(Boolean).join('：')
}

/** 需求版本记录只展示记录并完成人工审批；实际启用留给后续通过执行引用预检的独立流程。 */
export function RequirementVersionDialogView(props: RequirementVersionDialogViewProps) {
  const element = useDialogFocus<HTMLDivElement>()
  const close = props.onClose || (() => undefined)
  const versions = props.list?.versions || []
  const versionsById = new Map(versions.map(version => [version.requirementVersionId, version]))
  const initialApprovalTarget = versions.find(version => version.requirementVersionId === props.list?.latestVersionId && (version.status === 'draft' || version.status === 'review'))
    || versions.find(version => version.status === 'draft' || version.status === 'review')
    || versions.find(version => version.requirementVersionId === props.list?.latestVersionId)
    || versions[0]
  const [approvalTargetId, setApprovalTargetId] = useState(initialApprovalTarget?.requirementVersionId || '')
  const [reviewer, setReviewer] = useState('')
  const [reason, setReason] = useState('')
  const [revision, setRevision] = useState(props.list?.revision ?? 0)
  const [requestKey, setRequestKey] = useState(idempotencyKey)
  const [fromVersionId, setFromVersionId] = useState(versions[0]?.requirementVersionId || '')
  const [toVersionId, setToVersionId] = useState(versions[versions.length - 1]?.requirementVersionId || '')
  const [localBusy, setLocalBusy] = useState(false)
  const [localError, setLocalError] = useState('')

  useEffect(() => {
    const target = versions.find(version => version.requirementVersionId === props.list?.latestVersionId && (version.status === 'draft' || version.status === 'review'))
      || versions.find(version => version.status === 'draft' || version.status === 'review')
      || versions.find(version => version.requirementVersionId === props.list?.latestVersionId)
      || versions[0]
    setApprovalTargetId(target?.requirementVersionId || '')
    setRevision(props.list?.revision ?? 0)
    setRequestKey(idempotencyKey())
    setFromVersionId(versions[0]?.requirementVersionId || '')
    setToVersionId(versions[versions.length - 1]?.requirementVersionId || '')
  }, [props.list?.revision, props.list?.latestVersionId, props.list?.versions])

  const approvalTarget = versionsById.get(approvalTargetId)
  const preflightError = props.preflight && !props.preflight.ok ? resultError(props.preflight) : ''
  const listError = props.list && !props.list.ok ? resultError(props.list) : ''
  const compareError = props.compare && !props.compare.ok ? resultError(props.compare) : ''
  const approvalReady = !!props.onApprove && !!approvalTarget && !!reviewer.trim() && !!reason.trim() && revision >= 0
  const working = !!props.busy || localBusy
  const compareReady = !!props.onCompare && !!fromVersionId && !!toVersionId && fromVersionId !== toVersionId

  const submitApproval = async () => {
    if (!approvalReady || !approvalTarget || !props.onApprove) return
    setLocalBusy(true)
    setLocalError('')
    try {
      await props.onApprove({
        requirementVersionId: approvalTarget.requirementVersionId,
        request: {
          decision: 'approved',
          reviewer: reviewer.trim(),
          reason: reason.trim(),
          expectedRevision: revision,
          idempotencyKey: requestKey,
          contentHash: approvalTarget.contentHash,
        },
      })
      setReason('')
      setRequestKey(idempotencyKey())
    } catch (error) {
      setLocalError(errorText(error))
    } finally {
      setLocalBusy(false)
    }
  }

  const submitApproveAndActivate = async () => {
    if (!approvalReady || !approvalTarget || !props.onApproveAndActivate || props.docGate?.blocked) return
    setLocalBusy(true)
    setLocalError('')
    try {
      await props.onApproveAndActivate({
        requirementVersionId: approvalTarget.requirementVersionId,
        request: {
          decision: 'approved',
          reviewer: reviewer.trim(),
          reason: reason.trim(),
          expectedRevision: revision,
          idempotencyKey: requestKey,
          contentHash: approvalTarget.contentHash,
        },
      })
      setReason('')
      setRequestKey(idempotencyKey())
    } catch (error) {
      setLocalError(errorText(error))
    } finally {
      setLocalBusy(false)
    }
  }
  const runPreflight = async () => {
    if (!approvalTarget || !props.onPreflight || working) return
    setLocalBusy(true)
    setLocalError('')
    try { await props.onPreflight(approvalTarget.requirementVersionId) }
    catch (error) { setLocalError(errorText(error)) }
    finally { setLocalBusy(false) }
  }

  const runCompare = async () => {
    if (!compareReady || !props.onCompare) return
    setLocalBusy(true)
    setLocalError('')
    try { await props.onCompare(fromVersionId, toVersionId) }
    catch (error) { setLocalError(errorText(error)) }
    finally { setLocalBusy(false) }
  }

  if(props.traceOnly)return <div className="twb-project-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)close()}}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-version-dialog" role="dialog" aria-modal="true" aria-label={`交付追溯 ${props.requirementId}`} onKeyDown={dialogKeys(element,close)}>
      <div className="twb-project-heading"><div><h2><History size={18} />交付追溯</h2><p><code>{props.requirementId}</code> {props.requirementTitle}</p></div><button onClick={close} aria-label="关闭交付追溯"><X size={16}/></button></div>
      {props.loading&&<p role="status">正在读取需求版本…</p>}
      {props.actionError&&<p role="alert">版本记录读取失败：{props.actionError}</p>}
      {props.list?.legacyUnversioned&&<p className="twb-tone-amber">历史需求尚无可核对的不可变版本，不推断历史版本归属。</p>}
      {props.tracePanel}
      <div className="twb-project-actions"><button onClick={close}>关闭</button></div>
    </div>
  </div>

  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div ref={element} tabIndex={-1} className="twb-project-dialog twb-req-version-dialog" role="dialog" aria-modal="true" aria-label={`版本记录 ${props.requirementId}`} onKeyDown={dialogKeys(element, close)}>
      <div className="twb-project-heading"><div><h2><History size={18} />需求版本记录</h2><p><code>{props.requirementId}</code> {props.requirementTitle || '未命名需求'} · revision {props.list?.revision ?? '待确认'}</p></div><button aria-label={`关闭版本记录 ${props.requirementId}`} onClick={close}><X size={17} /></button></div>

      {props.loading && <div className="twb-alert" role="status"><RefreshCw size={15} />版本记录加载中…</div>}
      {listError && <div className="twb-alert" role="alert"><strong>{props.list?.errorCode || '版本记录读取失败'}</strong><p>{props.list?.errorMessage || '服务端未返回业务错误消息。'}</p></div>}
      {(props.actionError || localError) && <div className="twb-alert" role="alert"><strong>操作未完成</strong><p>{props.actionError || localError}</p></div>}
      {props.docGate?.blocked && <div className="twb-alert" role="alert"><strong>先完成模块产品文档</strong><p>{props.docGate.reason}</p>{props.onOpenDocs && <button onClick={() => props.onOpenDocs?.()}>打开产品文档</button>}</div>}
      {props.docGate?.warning && !props.docGate.blocked && <div className="twb-alert" role="status"><strong>产品文档待确认</strong><p>{props.docGate.reason}</p></div>}

      {!props.loading && !listError && props.list?.legacyUnversioned && !versions.length && <div className="twb-alert" role="status"><strong>历史需求 · 版本未确认</strong><p>该需求没有可核对的不可变版本依据。不得据此反推或伪造历史版本；需先补齐迁移依据。</p>{props.onRefine && <button className="twb-primary" onClick={() => props.onRefine?.()}>完善此需求（生成可评审版本）</button>}</div>}

      {!!versions.length && <section className="twb-req-version-list" aria-label={`需求版本列表 ${props.requirementId}`}>
        {versions.map(version => {
          const latest = version.requirementVersionId === props.list?.latestVersionId
          const active = version.requirementVersionId === props.list?.activeVersionId || version.status === 'active'
          return <article className={`twb-req-version${active ? ' twb-req-version-active' : ''}`} key={version.requirementVersionId}>
            <div className="twb-req-version-head"><div><strong>{STATUS_LABELS[version.status]}</strong><code>{version.requirementVersionId}</code></div><div className="twb-flags">{active && <Badge tone="blue">Active（当前基线）</Badge>}{latest && <Badge tone="purple">Latest（最新）</Badge>}</div></div>
            <p><strong>{version.content.title || '未命名需求'}</strong> · {version.content.moduleId || '未分组'}</p>
            <p className="twb-preserve">{version.content.description || '未填写需求正文。'}</p>
            <dl className="twb-req-version-meta"><div><dt>内容哈希</dt><dd><code>{version.contentHash}</code></dd></div><div><dt>格式</dt><dd>{version.contentHashFormat}</dd></div><div><dt>创建</dt><dd>{formatTime(version.createdAt)} · {version.createdBy}</dd></div><div><dt>来源版本</dt><dd>{version.sourceVersionId ? <code>{version.sourceVersionId}</code> : '无'}</dd></div>{version.baseVersionId && <div><dt>修订基线</dt><dd><code>{version.baseVersionId}</code></dd></div>}</dl>
            <details><summary>验收标准（{version.content.acceptanceCriteria.length}）</summary><ul>{version.content.acceptanceCriteria.map(criterion => <li key={criterion.acId}><code>{criterion.acId}</code> {criterion.text}</li>)}</ul></details>
            <details><summary>人工审批记录（{version.approvals.length}）</summary>{version.approvals.length ? <ul>{version.approvals.map(approval => <li key={approval.approvalId}><strong>{approval.reviewer}</strong> · {formatTime(approval.approvedAt)}<p>{approval.reason}</p><code>{approval.approvalId}</code></li>)}</ul> : <p className="twb-muted">尚无人工审批记录。</p>}</details>
            {version.activation && <p className="twb-muted">启用记录：{formatTime(version.activation.activatedAt)} · {version.activation.activatedBy}</p>}
            {version.activation?.deliveryPending === true && <p className="twb-ac-warn-text" role="status">启用事件待投递，宿主将自动重试。</p>}
            {version.activation?.deliveryPending === false && <p className="twb-muted">启用事件已投递并收到回执。</p>}
          </article>
        })}
      </section>}

      {!!versions.length && <section className="twb-req-version-tools">
        <div>
          <h3><ShieldCheck size={16} />人工审批</h3>
          <p className="twb-muted">「评审并启用」会依次记录人工审批、执行启用预检并切换基线版本；单步按钮保留给需要分开操作的场景。</p>
          <div className="twb-form-grid">
            <Field title="待审批版本"><select aria-label="待审批版本" value={approvalTargetId} onChange={event => setApprovalTargetId(event.target.value)}>{versions.map(version => <option key={version.requirementVersionId} value={version.requirementVersionId}>{version.requirementVersionId} · {STATUS_LABELS[version.status]}</option>)}</select></Field>
            <Field title={`审批 revision（当前 ${props.list?.revision ?? '待确认'}）`}><input aria-label="审批 revision" type="number" min={0} value={revision} onChange={event => setRevision(Number(event.target.value))} /></Field>
            <Field title="审批人（必填）"><input aria-label="审批人" value={reviewer} placeholder="姓名或角色" onChange={event => setReviewer(event.target.value)} /></Field>
            <Field title="幂等键（UUID）"><input aria-label="审批幂等键" readOnly value={requestKey} /></Field>
          </div>
          <Field title="审批依据（必填）"><textarea aria-label="审批依据" rows={3} value={reason} placeholder="说明评审依据、范围和仍然存在的风险" onChange={event => setReason(event.target.value)} /></Field>
          {preflightError && <div className="twb-alert" role="alert"><strong>{props.preflight?.errorCode || '启用预检失败'}</strong><p>{props.preflight?.errorMessage || '无法确认执行引用状态。'}</p><small>执行引用未知或确实存在时保持 fail-closed，启用按钮不可用；人工审批仍可独立记录。</small></div>}
          {props.preflight?.ok && <div className="twb-alert" role="status"><strong>启用预检通过</strong><p>revision {props.preflight.revision ?? '待确认'} · {props.preflight.approvalId || '尚无审批记录'}</p></div>}
          <div className="twb-project-actions"><button disabled={!approvalTarget || !props.onPreflight || working} onClick={() => { void runPreflight() }}><ShieldCheck size={15} />{working ? '处理中…' : '检查启用条件'}</button><button disabled={!approvalReady || working} onClick={() => { void submitApproval() }}>{working ? '处理中…' : '记录人工审批'}</button><button className="twb-primary" disabled={!approvalReady || !props.onApproveAndActivate || working || !!props.docGate?.blocked} title={props.docGate?.blocked ? props.docGate.reason : undefined} onClick={() => { void submitApproveAndActivate() }}>{working ? '处理中…' : '评审并启用'}</button></div>
        </div>

        <div>
          <h3><GitCompare size={16} />版本比较</h3>
          <div className="twb-form-grid"><Field title="从版本"><select aria-label="从版本" value={fromVersionId} onChange={event => setFromVersionId(event.target.value)}>{versions.map(version => <option key={version.requirementVersionId} value={version.requirementVersionId}>{version.requirementVersionId}</option>)}</select></Field><Field title="到版本"><select aria-label="到版本" value={toVersionId} onChange={event => setToVersionId(event.target.value)}>{versions.map(version => <option key={version.requirementVersionId} value={version.requirementVersionId}>{version.requirementVersionId}</option>)}</select></Field></div>
          <button disabled={!compareReady || working} onClick={() => { void runCompare() }}><GitCompare size={15} />比较版本</button>
          {compareError && <div className="twb-alert" role="alert"><strong>{props.compare?.errorCode || '版本比较失败'}</strong><p>{props.compare?.errorMessage || '服务端未返回业务错误消息。'}</p></div>}
          {props.compare?.ok && <div className="twb-req-version-compare" role="status"><strong>{props.compare.sameContent ? '内容相同' : `变更字段：${(props.compare.changedFields || []).join('、') || '待确认'}`}</strong><details><summary>查看比较依据</summary><p>From <code>{props.compare.fromVersionId}</code> → To <code>{props.compare.toVersionId}</code></p></details></div>}
        </div>
      </section>}

      {props.tracePanel}
      <div className="twb-project-actions"><button onClick={close}>关闭</button></div>
    </div>
  </div>
}

export function RequirementVersionDialog({ store, projectId, requirement, onClose, onRefine, docGate, onOpenDocs, onOpenTicket, traceInitiallyOpen }: {
  store: WorkbenchStore
  projectId: string
  requirement: RequirementRow
  onClose: () => void
  docGate?: RequirementVersionDocGate
  onOpenDocs?: () => void
  onRefine?: () => void
  onOpenTicket?: (ticketId:string)=>void
  traceInitiallyOpen?:boolean
}) {
  const [list, setList] = useState<RequirementVersionListResult>()
  const [preflight, setPreflight] = useState<RequirementVersionActivationPreflightResult>()
  const [compare, setCompare] = useState<RequirementVersionCompareResult>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    void value(store.api.requirementVersionList({ projectId, requirementId: requirement.id }))
      .then(result => { if (live) setList(result) })
      .catch(cause => { if (live) setError(errorText(cause)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [projectId, requirement.id, store])

  const approve = async ({ requirementVersionId, request }: RequirementVersionApprovalDraft) => {
    setBusy(true)
    setError('')
    try {
      const result = await value(store.api.requirementVersionApprove({ projectId, requirementVersionId, request }))
      if (result.ok === false) {
        setError(resultError(result) || '人工审批未完成')
        return
      }
      const refreshed = await value(store.api.requirementVersionList({ projectId, requirementId: requirement.id }))
      setList(refreshed)
    } finally { setBusy(false) }
  }

  const approveAndActivate = async ({ requirementVersionId, request }: RequirementVersionApprovalDraft) => {
    setBusy(true)
    setError('')
    try {
      const approved = await value(store.api.requirementVersionApprove({ projectId, requirementVersionId, request }))
      if (approved.ok === false) { setError(resultError(approved) || '人工审批未完成'); return }
      const preflightResult = await value(store.api.requirementVersionActivationPreflight({ projectId, requirementVersionId }))
      setPreflight(preflightResult)
      if (preflightResult.ok === false) { setError(resultError(preflightResult) || '启用预检未通过'); return }
      const assets = store.getSnapshot().assets
      const now = new Date()
      const activated = await value(store.api.requirementVersionActivate({
        projectId,
        requirementVersionId,
        request: {
          expectedRevision: preflightResult.revision ?? approved.revision ?? request.expectedRevision,
          idempotencyKey: idempotencyKey(),
          evidence: {
            complete: true,
            checkedAt: now.toISOString(),
            validUntil: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
            requirementRevision: preflightResult.revision ?? request.expectedRevision,
            contentHash: preflightResult.contentHash ?? request.contentHash ?? '',
            productAssetRevision: assets?.productDocs ? `product-docs@${assets.generatedAt}` : 'none@0',
            testCaseRevision: `functional@${assets?.summary.functionalCases ?? 0}`,
          },
        },
      }))
      if (activated.ok === false) { setError(resultError(activated) || '启用未完成'); return }
      setList(await value(store.api.requirementVersionList({ projectId, requirementId: requirement.id })))
      void store.loadAssets(true)
      store.notify(activated.eventDeliveryPending ? '需求版本已启用；执行侧回执待恢复。' : '需求版本已启用为基线。')
    } finally { setBusy(false) }
  }

  const runPreflight = async (requirementVersionId: string) => {
    setBusy(true)
    setError('')
    try { setPreflight(await value(store.api.requirementVersionActivationPreflight({ projectId, requirementVersionId }))) }
    finally { setBusy(false) }
  }

  const runCompare = async (fromVersionId: string, toVersionId: string) => {
    setBusy(true)
    setError('')
    try { setCompare(await value(store.api.requirementVersionCompare({ projectId, fromVersionId, toVersionId }))) }
    finally { setBusy(false) }
  }

  return <RequirementVersionDialogView
    requirementId={requirement.id}
    requirementTitle={requirement.title}
    traceOnly={traceInitiallyOpen}
    tracePanel={onOpenTicket&&<RequirementTracePanel key={`${projectId}:${requirement.id}`} store={store} projectId={projectId} requirementId={requirement.id} versions={list?.versions||[]} initiallyOpen={traceInitiallyOpen} onOpenTicket={onOpenTicket}/>}
    onRefine={onRefine}
    docGate={docGate}
    onOpenDocs={onOpenDocs}
    list={list}
    loading={loading}
    preflight={preflight}
    compare={compare}
    actionError={error}
    busy={busy}
    onClose={onClose}
    onApprove={approve}
    onApproveAndActivate={approveAndActivate}
    onPreflight={runPreflight}
    onCompare={runCompare}
  />
}
