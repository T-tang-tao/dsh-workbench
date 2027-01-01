import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, ChevronRight, FolderOpen, History, AlertTriangle, Bot, Check, Circle, GitBranch, LoaderCircle, RefreshCw, RotateCcw, Send, Square, X } from 'lucide-react'
import type { AgentServices } from '../agent.js'
import { sendSessionMessage } from '../agent.js'
import type { CodeAcquisition, ProjectInitDocsSource, ProjectInitDraft, ProjectInitDraftPatch, ProjectInitGitPolicy, ProjectInitMode, ProjectInitPlan, ProjectInitProgress, ProjectInitRemoteLayout, ProjectInitResult } from '../../shared/api.js'
import { redactEvidenceText } from '../../shared/evidence-redaction.js'
import { type ProjectInitSession, canComposeProjectInitialization, canCancelProjectInitialization, type WorkbenchStore } from '../store.js'
import { Badge, Field } from '../ui.js'

const SOURCE_LABELS = {
  unified: '新建统一仓库项目',
  existing: '接入已有项目',
  repository: '从 GitHub 仓库开始',
  'remote-code-separate-docs': '远端代码 + 独立文档',
  unsure: '由 Agent 判断',
} as const

const MODE_LABELS = {
  unified: '统一仓库项目',
  existing: '接入已有项目',
  'remote-code-separate-docs': '远端代码 + 独立文档',
} as const

const ACQUISITION_LABELS = {
  empty: '创建空代码目录',
  clone: '下载远端代码',
  'local-existing': '引用本地已有代码',
  'remote-only': '只登记远端仓库，不下载代码',
} as const

const REMOTE_LAYOUT_LABELS: Record<ProjectInitRemoteLayout, string> = {
  'project-root': '远端根就是项目根（可含 code/ 与 workspace/）',
  'code-only': '远端只有代码（克隆到 code/）',
}

const DOCS_SOURCE_LABELS: Record<ProjectInitDocsSource, string> = {
  create: '新建或补齐文档骨架',
  'local-existing': '复用本地已有文档',
  clone: '克隆独立文档仓库',
  preserve: '已有清单只登记',
}

const GIT_LABELS: Record<ProjectInitGitPolicy, string> = {
  init: '初始化独立仓库',
  skip: '不初始化 Git',
  preserve: '保持现有 Git 拓扑',
}

import { canConfirmInitDefaults } from '../desktop-retest.js'

const STATE_LABELS: Record<ProjectInitProgress['state'], string> = {
  prepared: '等待确认',
  running: '正在初始化',
  completed: '已完成',
  failed: '初始化失败',
  cancelled: '已取消',
  interrupted: '已中断',
}

const STAGE_LABELS: Record<string, string> = {
  'validating-source': '核对来源目录',
  'acquiring-source': '获取项目来源',
  'analyzing-source': '分析项目结构',
  'freezing-plan': '冻结初始化方案',
  'validating-plan': '检查计划',
  'preparing-staging': '准备暂存目录',
  'acquiring-code': '获取代码',
  'creating-workspace': '创建项目目录',
  'handling-git': '处理 Git',
  validating: '检查',
  publishing: '发布',
  registering: '登记并打开项目',
  completed: '完成',
  cancelled: '已取消',
}

const terminal = (state?: ProjectInitProgress['state']): boolean => state === 'completed' || state === 'failed' || state === 'cancelled' || state === 'interrupted'

/** Host 新补的状态字段（api.ts 未声明时按局部交叉类型读取，避免改动共享类型）。 */
type InitStatusExtras = { cancelledAt?: string }
type PendingDecision = { field: string; label: string; value: string }

/** 用户跳过、由默认值补上的决定：必须显式标注，不能静默冻结（FB-20261031-005）。 */
function pendingDecisionsOf(plan?: ProjectInitPlan): PendingDecision[] {
  const list = plan?.pendingDecisions
  return Array.isArray(list) ? list : []
}

/** 本地化时间戳：取消时间、方案重算时间要可核对（FB-20261031-046/047）。 */
function formatMoment(value?: string): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`
}

const shortHash = (value?: string): string => (value ? value.slice(0, 12) : '—')

/** 方案更新看门狗：发送调整后长时间没有新方案时必须给超时与重试入口（FB-20261031-006）。 */
export const ADJUST_TIMEOUT_SECONDS = 45
const ADJUST_TIMEOUT_MS = ADJUST_TIMEOUT_SECONDS * 1000

/** 超时告警：重试发送 = 再发一次同样的调整请求；撤回调整 = 不再等新方案，按当前冻结方案继续。 */
export function AdjustTimeoutNotice({ digest, busy, onRetry, onRetract, retractDisabled = false }: { digest: string; busy: boolean; onRetry: () => void; onRetract: () => void; retractDisabled?: boolean }) {
  return <div className="twb-init-warning" role="alert"><AlertTriangle size={16} /><div><strong>超过 {ADJUST_TIMEOUT_SECONDS} 秒没有收到新方案</strong><p>调整意见已发送，但方案摘要仍是 <code>{shortHash(digest)}</code>，可能仍在处理或已失败。可以重试发送，或撤回调整后按当前方案继续。</p><div className="twb-init-edit-actions"><button aria-label="重试发送调整意见" disabled={busy} onClick={onRetry}><Send size={13} />重试发送</button><button aria-label="撤回调整" disabled={busy || retractDisabled} onClick={onRetract}><RotateCcw size={13} />撤回调整</button></div></div></div>
}

function toneOf(state?: ProjectInitProgress['state']): 'gray' | 'blue' | 'green' | 'red' | 'amber' {
  if (state === 'completed') return 'green'
  if (state === 'failed') return 'red'
  if (state === 'interrupted') return 'red'
  if (state === 'cancelled') return 'gray'
  if (state === 'running') return 'blue'
  if (state === 'prepared') return 'amber'
  return 'gray'
}

function FileList({ title, items, empty }: { title: string; items: readonly string[]; empty: string }) {
  return <section className="twb-init-plan-files">
    <h4>{title}</h4>
    {items.length ? <ul>{items.map(item => <li key={item}><code>{item}</code></li>)}</ul> : <p className="twb-muted">{empty}</p>}
  </section>
}


function InitField({ title, wide = false, children }: { title: string; wide?: boolean; children: React.ReactNode }) {
  return <div className={wide ? 'twb-init-field-wide' : undefined}><Field title={title}>{children}</Field></div>
}
function ResultView({ result }: { result: ProjectInitResult }) {
  return <section className={`twb-init-result twb-init-result-${result.state}`} aria-label="初始化结果">
    <div className="twb-init-result-head"><div><h3>{result.state === 'completed' ? '初始化完成' : result.state === 'cancelled' ? '初始化已取消' : '初始化未完成'}</h3><p>{result.projectName || '未生成项目'}</p></div><Badge tone={result.state === 'completed' ? 'green' : result.state === 'cancelled' ? 'gray' : 'red'}>{result.state === 'completed' ? '已完成' : '未完成'}</Badge></div>
    <dl className="twb-init-facts">
      <div><dt>代码来源</dt><dd>{result.sourceStatus || '—'}</dd></div>
      <div><dt>文档来源</dt><dd>{result.docsStatus || '—'}</dd></div>
      <div><dt>需求台账</dt><dd>{result.requirementId ? `已写入 ${result.requirementId}` : '空骨架（业务需求进入项目后按需登记）'}</dd></div>
      <div><dt>代码仓库</dt><dd>{result.gitStatus.project.isRepository ? `${result.gitStatus.project.branch || '已初始化'}${result.gitStatus.project.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></div>
      <div><dt>文档仓库</dt><dd>{result.gitStatus.assets.isRepository ? `${result.gitStatus.assets.branch || '已初始化'}${result.gitStatus.assets.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></div>
    </dl>
    <p className="twb-init-scope">本次只完成工程初始化：不写业务需求，也不创建首次 Git 提交。业务需求请进入项目后按需登记，不需要可以跳过；需要首次提交时由你在项目里确认后执行。</p>
    <details className="twb-identity"><summary>初始化详细信息</summary><dl className="twb-init-facts"><div><dt>项目标识</dt><dd>{result.projectId || '—'}</dd></div><div><dt>项目目录</dt><dd><code>{result.projectRoot || '—'}</code></dd></div><div><dt>项目数据目录</dt><dd><code>{result.assetsDir || '—'}</code></dd></div><div><dt>需求台账</dt><dd>{result.requirementId ? <><code>{result.requirementId}</code><small>{result.requirementPath}</small></> : <span>未写入任何业务需求；台账保持空骨架，业务需求请进入项目后按需登记（不需要可跳过）。</span>}</dd></div></dl></details>
    <FileList title="实际创建文件" items={result.createdFiles} empty="本次没有创建文件。" />
    <section className="twb-init-plan-files"><h4>检查结果</h4>{result.validations.length ? <ul>{result.validations.map((item, index) => <li key={`${item.name}:${index}`}><span className={item.ok ? 'twb-good' : 'twb-danger'}>{item.ok ? '通过' : '失败'}</span> {item.name}{item.detail ? <small>{item.detail}</small> : null}</li>)}</ul> : <p className="twb-muted">没有检查记录。</p>}</section>
    <FileList title="未执行项" items={result.notExecuted} empty="未读到未执行项清单，本次范围请按「初始化只做工程事务」核对。" />
    <FileList title="警告" items={result.warnings} empty="没有额外警告。" />
    <FileList title="错误" items={result.errors} empty="没有错误。" />
  </section>
}

function StageList({ status }: { status: ProjectInitProgress }) {
  const activeIndex = status.stages.indexOf(status.stage)
  return <ol className="twb-init-stages" aria-label="初始化阶段">
    {status.stages.map((stage, index) => {
      const done = status.state === 'completed' || (activeIndex >= 0 && index < activeIndex)
      const active = status.state === 'running' && stage === status.stage
      const failed = status.state === 'failed' && stage === status.stage
      const cancelled = status.state === 'cancelled' && stage === status.stage
      return <li key={stage} className={done ? 'done' : active ? 'active' : failed ? 'failed' : cancelled ? 'cancelled' : 'pending'}>
        {done ? <Check size={14} /> : active ? <LoaderCircle size={14} className="twb-init-spin" /> : failed ? <AlertTriangle size={14} /> : cancelled ? <X size={14} /> : <Circle size={14} />}
        <span>{STAGE_LABELS[stage] || stage}</span>
      </li>
    })}
  </ol>
}

/** 右栏初始化草稿：结构化编辑只保存在客户端；冻结与执行仍以 Host 计划为准。 */
type SavedInitialization = ReturnType<WorkbenchStore['savedProjectInitializations']>[number]

export function InitHistoryList({ entries, expanded, open }: {
  entries: SavedInitialization[]
  expanded: boolean
  open: (item: SavedInitialization) => void
}) {
  const [shown, setShown] = useState(expanded)
  return <details className="twb-progress-init-history" aria-label="项目初始化历史" open={shown}
    onToggle={event => setShown(event.currentTarget.open)}>
    <summary><History size={16} aria-hidden />初始化历史 <span>{entries.length}</span><ChevronRight size={15} aria-hidden /></summary>
    {entries.map(item => {
      const brief = redactEvidenceText(item.brief || '').trim()
      const title = redactEvidenceText(item.label)
      return <button key={item.sessionId} type="button" onClick={() => open(item)} title={title}>
        <FolderOpen size={18} aria-hidden />
        <span><strong>{title}</strong><small>{SOURCE_LABELS[item.source] || '项目初始化'}{brief && !brief.startsWith(title) ? ' · ' + brief : ''}</small></span>
        <ChevronRight size={16} aria-hidden />
      </button>
    })}
  </details>
}

export function InitPageHeading({ session, back }: { session?: ProjectInitSession; back: () => void }) {
  const status = session?.status?.initId === session?.initId ? session?.status : undefined
  const name = status?.result?.projectName || status?.plan?.draft.name
  return <header className="twb-init-page-heading">
    <button type="button" onClick={back}><ArrowLeft size={16} aria-hidden />返回项目推进</button>
    <h1>{name ? redactEvidenceText(name) : (terminal(status?.state) ? '初始化记录' : '项目初始化')}</h1>
  </header>
}

function InitRecord({ session, status }: { session: ProjectInitSession; status: ProjectInitProgress }) {
  const result = status.result
  const draft = status.plan?.draft
  const cancelled = status.state === 'cancelled'
  const time = formatMoment((cancelled && (status as ProjectInitProgress & InitStatusExtras).cancelledAt) || status.updatedAt)
  return <aside className="twb-init-record" aria-label="初始化概览">
    <header><h2>初始化概览</h2><span data-state={status.state}>{STATE_LABELS[status.state]}</span></header>
    <dl>
      <div><dt>项目来源</dt><dd>{SOURCE_LABELS[session.source]}</dd></div>
      {session.brief && <div><dt>最初的目标</dt><dd>{redactEvidenceText(session.brief)}</dd></div>}
      {draft?.branch && <div><dt>分支</dt><dd>{draft.branch}</dd></div>}
      {status.updatedAt && <div><dt>{cancelled ? '取消时间' : '最后更新'}</dt><dd>{time}</dd></div>}
    </dl>
    {cancelled && <p role="status">未创建或修改任何项目文件，项目未登记；需要时请重新发起初始化。</p>}
    {(session.error || status.error) && <p role="alert">{redactEvidenceText(session.error || status.error || '')}</p>}
    {result && <details open={status.state !== 'completed'}><summary>执行结果与检查</summary><ResultView result={result} /></details>}
    {draft && <details><summary>查看当时的方案</summary><dl>
      <div><dt>项目标识</dt><dd>{draft.projectId}</dd></div>
      <div><dt>代码来源</dt><dd>{ACQUISITION_LABELS[draft.acquisition]}</dd></div>
      <div><dt>项目目录</dt><dd>{draft.projectRootRelative}</dd></div>
      <div><dt>文档目录</dt><dd>{draft.assetsDirRelative}</dd></div>
    </dl></details>}
    <details><summary>记录信息</summary><dl>
      <div><dt>初始化编号</dt><dd>{session.initId}</dd></div>
      <div><dt>会话编号</dt><dd>{session.sessionId}</dd></div>
    </dl></details>
  </aside>
}

export function ProjectInitPanel({ store, services, sessionId, immersive = false }: { store: WorkbenchStore; services: AgentServices; sessionId?: string; immersive?: boolean }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const storedSession = state.projectInit
  const session = !sessionId || storedSession?.sessionId === sessionId ? storedSession : undefined
  const status = session?.status
  const result = status?.result
  const [adjusting, setAdjusting] = useState(false)
  const [adjustment, setAdjustment] = useState('')
  const [working, setWorking] = useState<'adjust' | 'analyze' | 'cancel' | 'apply' | ''>('')
  const [localError, setLocalError] = useState('')
  const [localNotice, setLocalNotice] = useState('')
  const [restoredFor, setRestoredFor] = useState('')
  const [lastPlan, setLastPlan] = useState<{ initId: string; plan: ProjectInitPlan } | null>(null)
  const [stickyInvalid, setStickyInvalid] = useState<{ initId: string; digest: string } | null>(null)
  const [adjustWatch, setAdjustWatch] = useState<{ initId: string; digest: string; at: number } | null>(null)
  const [adjustTimedOut, setAdjustTimedOut] = useState(false)
  const initId = session?.initId || ''
  const livePlan = status?.plan
  // 轮询偶尔返回「无 plan」的瞬态：不能因此把方案区整块卸载（FB-20261031-019）。
  const stickyPlan = lastPlan && lastPlan.initId === initId ? lastPlan.plan : undefined
  const plan = livePlan || stickyPlan
  const planStale = !livePlan && !!stickyPlan
  const draft = plan ? (session?.planEdits ?? plan.draft) : undefined
  const currentDigest = livePlan?.planDigest || status?.planDigest || ''
  const planInvalidated = !!session?.planInvalidated || (!!stickyInvalid && stickyInvalid.initId === initId)
  const cancelledAt = (status as (ProjectInitProgress & InitStatusExtras) | undefined)?.cancelledAt
  const pendingDecisions = pendingDecisionsOf(plan)
  const [acceptedDefaultsDigest, setAcceptedDefaultsDigest] = useState('')

  useEffect(() => {
    if (!sessionId || restoredFor === sessionId) return
    const current = store.getSnapshot().projectInit
    if (current?.sessionId === sessionId) { setRestoredFor(sessionId); return }
    if (!store.hasPersistedProjectInitSession(sessionId)) { setRestoredFor(sessionId); return }
    if (!state.workspace?.configured) return
    store.restoreProjectInitSession(sessionId)
    setRestoredFor(sessionId)
  }, [store, sessionId, restoredFor, state.workspace?.configured, state.workspace?.workspaceRoot])

  useEffect(() => {
    if (!initId || terminal(status?.state)) return
    let disposed = false
    let reading = false
    const refresh = async () => {
      if (reading || disposed) return
      reading = true
      try { await store.refreshProjectInit(initId) } finally { reading = false }
    }
    void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 1800)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [store, initId, status?.state])

  useEffect(() => {
    if (!initId || !livePlan) return
    setLastPlan({ initId, plan: livePlan })
  }, [initId, livePlan])

  useEffect(() => {
    if (!initId) { setStickyInvalid(null); return }
    if (session?.planInvalidated) {
      if (!currentDigest) return
      if (stickyInvalid?.initId === initId && stickyInvalid.digest === currentDigest) return
      setStickyInvalid({ initId, digest: currentDigest })
      return
    }
    if (!stickyInvalid || stickyInvalid.initId !== initId) return
    // 方案摘要没变说明 Agent 还没提交新方案：失效态不能被轮询瞬态静默解除。
    if (!currentDigest || currentDigest === stickyInvalid.digest) return
    setStickyInvalid(null)
  }, [initId, session?.planInvalidated, currentDigest, stickyInvalid])

  useEffect(() => {
    if (!adjustWatch) { setAdjustTimedOut(false); return }
    if (currentDigest && adjustWatch.digest && currentDigest !== adjustWatch.digest) {
      setAdjustWatch(null); setAdjustTimedOut(false); return
    }
    const remaining = ADJUST_TIMEOUT_MS - (Date.now() - adjustWatch.at)
    if (remaining <= 0) { setAdjustTimedOut(true); return }
    const timer = window.setTimeout(() => setAdjustTimedOut(true), remaining)
    return () => { window.clearTimeout(timer) }
  }, [adjustWatch, currentDigest])

  if (!session) {
    const restoring = !!sessionId && restoredFor !== sessionId && store.hasPersistedProjectInitSession(sessionId)
    return <div className="twb twb-init-panel twb-init-panel-empty" aria-live="polite">
      <div className="twb-init-panel-empty-icon">{restoring ? <LoaderCircle size={24} className="twb-init-spin" /> : <Bot size={24} />}</div>
      <h2>{restoring ? '正在恢复初始化草稿…' : '尚未打开初始化草稿'}</h2>
      <p>{restoring ? '正在按当前对话恢复项目来源与方案，请稍候。' : '从「项目 → 新建 / 接入项目」开始，Agent 会在对话中确认目标与来源，再把方案交给你确认。'}</p>
    </div>
  }

  if (immersive && status && status.initId === session.initId && terminal(status.state)
      && (!status.recovery || status.recovery.recommended === 'none')) {
    return <InitRecord session={session} status={status} />
  }
  const canCompose = canComposeProjectInitialization(session)
  const currentSession = () => {
    const live=store.getSnapshot().projectInit
    return live?.initId===session.initId&&live.sessionId===session.sessionId?live:undefined
  }
  const requireCompose = () => {
    const live=currentSession()
    if(live&&canComposeProjectInitialization(live))return true
    setLocalError('当前会话状态不可操作，请先重新核对。')
    return false
  }
  const canEdit = canCompose && !!plan && !planStale && status?.state === 'prepared' && !session.executing && !planInvalidated && working === ''
  const canRetract = !!status?.plan
  const executable = canCompose && !!plan && canConfirmInitDefaults(plan, acceptedDefaultsDigest) && !!status && !planStale && !session.executing && !planInvalidated && !session.planEditsDirty && working === '' && !plan.blockingIssues.length && status.state === 'prepared'
  const editDraft = (patch: ProjectInitDraftPatch) => store.editProjectInitPlan(session.initId, patch)
  const schemeFacts = (next?: ProjectInitProgress): string => {
    const planDigest = next?.plan?.planDigest || next?.planDigest || ''
    return `方案摘要 ${shortHash(planDigest)} · 数据版本 ${shortHash(next?.expectedRevision)}`
  }
  const startAdjustWatch = () => {
    setAdjustTimedOut(false)
    setAdjustWatch({ initId: session.initId, digest: currentDigest, at: Date.now() })
  }
  const applyEdits = async () => {
    if(!requireCompose())return
    setWorking('apply'); setLocalError(''); setLocalNotice('')
    try {
      const applied = await store.applyProjectInitPlanEdits(session.initId)
      // 重算成功后必须能看到可核对的 revision/digest（FB-20261031-047）。
      if (applied) setLocalNotice(`方案已重新计算：${schemeFacts(store.getSnapshot().projectInit?.status)}；核对后可确认初始化。`)
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }
  const sendAdjustment = async (text = adjustment.trim()) => {
    if (!text || !requireCompose()) return
    setWorking('adjust'); setLocalError(''); setLocalNotice('')
    try {
      await sendSessionMessage(services, session.sessionId, `请先不要执行初始化。我要调整当前方案：\n${text}\n请更新确认项并重新提交初始化方案。`, { reveal: !immersive })
      store.invalidateProjectInitPlan(session.initId)
      setAdjustment(text); setAdjusting(false)
      setLocalNotice(`调整意见已发送（${formatMoment(new Date().toISOString())}）。等待 Agent 更新方案；超过 ${Math.round(ADJUST_TIMEOUT_MS / 1000)} 秒没有新方案会提示重试。`)
      startAdjustWatch()
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); setAdjustWatch(null) }
    finally { setWorking('') }
  }
  const analyzeOnly = async () => {
    if(!requireCompose())return
    setWorking('analyze'); setLocalError(''); setLocalNotice('')
    try {
      await sendSessionMessage(services, session.sessionId, '请仅继续分析当前项目初始化方案，不要创建目录、下载代码、初始化 Git 或执行任何写操作；请明确列出仍需用户决定的事项。', { reveal: !immersive })
      store.invalidateProjectInitPlan(session.initId)
      setLocalNotice('已请求 Agent 继续分析。方案更新后再确认执行。')
      startAdjustWatch()
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)); setAdjustWatch(null) }
    finally { setWorking('') }
  }
  const retractAdjustment = () => {
    // 撤回=不再等新方案（清本地失效态，保留调整意见原文）；重试=再发一次同样的请求。
    store.clearPlanInvalidation(session.initId)
    setStickyInvalid(null); setAdjustWatch(null); setAdjustTimedOut(false)
    setLocalError(''); setLocalNotice('已撤回调整，当前方案可以继续初始化。')
  }
  const retryAdjustment = async () => {
    const text = adjustment.trim()
    if (!text) { setAdjusting(true); setAdjustTimedOut(false); return }
    await sendAdjustment(text)
  }
  const cancel = async () => {
    const live=currentSession()
    if(!live||!canCancelProjectInitialization(live)){setLocalError('当前会话状态不可取消，请先重新核对。');return}
    setWorking('cancel'); setLocalError(''); setLocalNotice('')
    try {
      store.clearError()
      await store.cancelProjectInit(session.initId)
      const snapshot = store.getSnapshot()
      const after = snapshot.projectInit
      // store 把后端失败收进快照（session.error 或全局 error）：必须按快照确认，不能只弹「已请求取消」（FB-20261031-007）。
      const failure = after?.error || snapshot.error
      if (failure) { setLocalError(failure); return }
      const state = after?.status?.state
      if (!state) { setLocalError('取消请求没有回执，请刷新后核对会话状态。'); return }
      if (state !== 'cancelled') { setLocalError(`取消未生效：会话仍处于「${STATE_LABELS[state]}」状态，请稍后重试或刷新。`); return }
      setAdjustWatch(null); setAdjustTimedOut(false); setAdjusting(false)
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }

  return <div className="twb twb-init-panel twb-init-panel-active">
    <div className="twb-init-panel-scroll">
    <header className="twb-init-panel-head">
      <div><h2>初始化草稿</h2><p>确认项目、目录与 Git 设置后执行。</p></div>
      <Badge tone={status?.state === 'prepared' && livePlan?.blockingIssues.length ? 'red' : toneOf(status?.state)}>{status?.state === 'prepared' && livePlan?.blockingIssues.length ? '待解决阻塞项' : status ? STATE_LABELS[status.state] : '正在沟通'}</Badge>
    </header>

    <section className="twb-init-panel-intro">
      <div><span>项目来源</span><strong>{SOURCE_LABELS[session.source]}</strong></div>
      <div><span>你的原始描述</span><p>{session.brief}</p></div>
      {session.path && <div><span>本地目录</span><code>{session.path}</code></div>}
      {session.remoteUrl && <div><span>远端仓库</span><code>{session.remoteUrl}{session.branch ? ` · ${session.branch}` : ''}</code></div>}
    </section>

    {status && <section className="twb-init-progress" aria-live="polite">
      <div className="twb-init-panel-section-head"><div><h3>执行进度</h3><p>{status.state === 'cancelled' ? '已取消，未执行任何初始化步骤。' : status.error || (status.state === 'prepared' ? (!livePlan ? '正在等待初稿。' : livePlan.blockingIssues.length ? '方案存在阻塞项，解决后才能初始化。' : planInvalidated ? '方案正在更新，暂时不能初始化。' : session.planEditsDirty ? '修改尚未应用，先更新方案。' : pendingDecisions.length ? '草稿已生成，还有待确认事项。' : '方案已就绪，确认后才会创建或修改项目文件。') : STAGE_LABELS[status.stage] || status.stage)}</p></div>{!terminal(status.state) && <button className="twb-link" disabled={working !== '' || session.executing} onClick={() => { void store.refreshProjectInit(session.initId) }}><RefreshCw size={13} />刷新</button>}</div>
      <StageList status={status} />
      {typeof status.attempt === 'number' && status.attempt > 0 && <p className="twb-muted">第 {status.attempt} 次尝试{status.heartbeatAt ? ` · 心跳 ${status.heartbeatAt}` : ''}</p>}
      {status.state === 'interrupted' && <div className="twb-init-blocker" role="alert"><AlertTriangle size={16} /><div><strong>初始化已中断</strong><p>{status.error || '进程心跳超时，产物已保留，可先对账再重做。'}</p></div></div>}
      {status.recovery && status.recovery.recommended !== 'none' && <div className="twb-init-warning" role="status"><AlertTriangle size={16} /><div><strong>上次残留需要对账</strong><p>{status.recovery.reason}</p>{status.recovery.leftovers.length > 0 && <ul className="twb-init-scan-warnings">{status.recovery.leftovers.map(item => <li key={item}><code>{item}</code></li>)}</ul>}<div className="twb-init-edit-actions">{status.recovery.recommended === 'adopt' && <button disabled={working !== ''} onClick={() => { void store.resolveProjectInitRecovery(session.initId, 'adopt') }}>只补登记</button>}{status.recovery.recommended === 'cleanup' && <button disabled={working !== ''} onClick={() => { void store.resolveProjectInitRecovery(session.initId, 'cleanup') }}>清理本次残留</button>}<button disabled={working !== ''} onClick={() => { void store.resolveProjectInitRecovery(session.initId, 'preserve') }}>保留并手工处理</button></div></div></div>}
    </section>}

    {plan && draft ? <section className="twb-init-plan" aria-label="初始化方案">
      <div className="twb-init-panel-section-head"><div><h3>初始化方案</h3><p>核对目录与 Git 设置（初始化不写业务需求，也不做首次提交）。</p></div>{status?.state === 'completed' ? <Badge tone="green">已执行</Badge> : status?.state === 'cancelled' ? <Badge tone="gray">已取消</Badge> : status?.state === 'running' ? <Badge tone="blue">正在执行</Badge> : planInvalidated ? <Badge tone="amber">方案更新中</Badge> : session.planEditsDirty ? <Badge tone="amber">待应用</Badge> : plan.blockingIssues.length ? <Badge tone="red">{plan.blockingIssues.length} 个阻塞项</Badge> : pendingDecisions.length ? <Badge tone="amber">{pendingDecisions.length} 项按默认值待定</Badge> : status?.state === 'prepared' ? <Badge tone="green">可确认</Badge> : <Badge tone="red">不可执行</Badge>}</div>
      {planInvalidated && <div className="twb-init-warning" role="status"><AlertTriangle size={16} /><div><strong>方案正在更新</strong><p>Agent 正在根据调整意见或分析结果更新方案；新方案就绪前不能执行。不想再等待可以撤回调整，按当前方案继续。</p><div className="twb-init-edit-actions"><button aria-label="撤回调整" disabled={working !== '' || session.executing || !canRetract} onClick={retractAdjustment}><RotateCcw size={13} />撤回调整</button></div></div></div>}
      {adjustTimedOut && <AdjustTimeoutNotice digest={currentDigest} busy={working !== '' || session.executing} retractDisabled={!canRetract} onRetry={() => { void retryAdjustment() }} onRetract={retractAdjustment} />}
      {planStale && <p className="twb-init-stale" role="status">状态刷新时方案一度缺失，这里显示的是上一次读到的方案（摘要 <code>{shortHash(currentDigest)}</code>）；刷新前不能执行。</p>}
      {status?.state === 'failed' && <div className="twb-init-blocker" role="alert"><AlertTriangle size={16} /><div><strong>上次初始化失败</strong><p>项目尚未创建。请让 Agent 重新检查并生成新方案。</p></div></div>}
      <div className="twb-init-edit-toolbar">
        <div><strong>可调整项</strong><span>{session.planEditsDirty ? '有未应用的修改；应用后会重新计算方案。' : '可调整 Agent 已识别的内容；应用后才会重新计算方案。'}</span></div>
        {session.planEditsDirty && <div className="twb-init-edit-actions">
          <button className="twb-primary" disabled={session.executing || working !== ''} onClick={() => { void applyEdits() }}>{working === 'apply' ? <><LoaderCircle size={13} className="twb-init-spin" />正在应用…</> : <><Check size={13} />应用修改</>}</button>
          <button disabled={session.executing || working !== ''} onClick={() => store.resetProjectInitPlanEdits(session.initId)}><RotateCcw size={13} />还原方案值</button>
        </div>}
      </div>
      {session.planEditsDirty && <div className="twb-init-dirty" role="status"><AlertTriangle size={16} /><div><strong>有未应用的修改</strong><p>当前展示仍按原方案计算。点击上方「应用修改」重新冻结方案后即可确认初始化；也可以还原为方案原值。</p></div></div>}
      <div className="twb-init-fields">
        <InitField title="项目名称"><input aria-label="初始化项目名称" value={draft.name} disabled={!canEdit} onChange={event => editDraft({ name: event.target.value })} /></InitField>
        <InitField title="项目标识"><input aria-label="初始化项目标识" value={draft.projectId} disabled={!canEdit} onChange={event => editDraft({ projectId: event.target.value })} /></InitField>
        <InitField title="项目模式"><select aria-label="初始化项目模式" value={draft.mode} disabled={!canEdit} onChange={event => { const mode = event.target.value as ProjectInitMode; editDraft(mode === 'remote-code-separate-docs' ? { mode, remoteLayout: 'code-only' } : { mode }) }}>{Object.entries(MODE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="代码获取"><select aria-label="初始化代码获取方式" value={draft.acquisition} disabled={!canEdit} onChange={event => editDraft({ acquisition: event.target.value as CodeAcquisition })}>{Object.entries(ACQUISITION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        {draft.acquisition === 'clone' && draft.mode !== 'remote-code-separate-docs' && <InitField title="远端布局"><select aria-label="初始化远端布局" value={draft.remoteLayout || 'code-only'} disabled={!canEdit} onChange={event => editDraft({ remoteLayout: event.target.value as ProjectInitRemoteLayout })}>{Object.entries(REMOTE_LAYOUT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>}
        <InitField title="文档来源"><select aria-label="初始化文档来源" value={draft.docsSource || 'create'} disabled={!canEdit} onChange={event => editDraft({ docsSource: event.target.value as ProjectInitDocsSource })}>{Object.entries(DOCS_SOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="项目目录" wide><input aria-label="初始化项目目录" value={draft.projectRoot} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ projectRoot: event.target.value })} /></InitField>
        <InitField title="项目数据目录" wide><input aria-label="初始化项目数据目录" value={draft.assetsDir} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ assetsDir: event.target.value })} /></InitField>
        <InitField title="项目 Git"><select aria-label="初始化项目 Git 策略" value={draft.projectGit} disabled={!canEdit} onChange={event => editDraft({ projectGit: event.target.value as ProjectInitGitPolicy })}>{(Object.entries(GIT_LABELS) as [ProjectInitGitPolicy, string][]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="文档 Git"><select aria-label="初始化文档 Git 策略" value={draft.workspaceGit} disabled={!canEdit} onChange={event => editDraft({ workspaceGit: event.target.value as ProjectInitGitPolicy })}>{(Object.entries(GIT_LABELS) as [ProjectInitGitPolicy, string][]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="远端仓库地址" wide><input aria-label="初始化远端仓库地址" value={draft.remoteUrl} disabled={!canEdit} spellCheck={false} placeholder="https://git.example.com/team/project.git" onChange={event => editDraft({ remoteUrl: event.target.value })} /></InitField>
        {(draft.remoteUrl.trim() || draft.acquisition === 'clone') && <InitField title="远端分支"><input aria-label="初始化远端分支" value={draft.branch} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ branch: event.target.value })} /></InitField>}
        {draft.docsSource === 'clone' && <>
          <InitField title="文档远端地址" wide><input aria-label="初始化文档远端地址" value={draft.docsRemoteUrl || ''} disabled={!canEdit} spellCheck={false} placeholder="https://git.example.com/team/docs.git" onChange={event => editDraft({ docsRemoteUrl: event.target.value })} /></InitField>
          <InitField title="文档分支"><input aria-label="初始化文档分支" value={draft.docsBranch || ''} disabled={!canEdit} spellCheck={false} placeholder={draft.branch || 'main'} onChange={event => editDraft({ docsBranch: event.target.value })} /></InitField>
        </>}
        <InitField title="代码子目录"><input aria-label="初始化代码子目录" value={draft.sourceRepo} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ sourceRepo: event.target.value })} /></InitField>
        <InitField title="本地代码目录" wide><input aria-label="初始化本地代码目录" value={draft.localCodePath} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ localCodePath: event.target.value })} /></InitField>
      </div>
      <p className="twb-init-plan-meta" aria-label="方案核对信息">方案摘要 <code>{shortHash(plan.planDigest)}</code> · 数据版本 <code>{shortHash(status?.expectedRevision)}</code></p>
      {!!pendingDecisions.length && <div className="twb-init-pending" role="status"><AlertTriangle size={16} /><div><strong>{pendingDecisions.length} 项决定未经你确认，暂用默认值</strong><ul>{pendingDecisions.map(item => <li key={item.field}><span>{item.label}</span>：<code>{item.value}</code>（待定，未确认）</li>)}</ul><p>这些值来自跳过或未回答的问题；请先核对这些值，再勾选接受当前方案的默认值；也可以修改或请 Agent 重新准备方案。</p></div></div>}
      <div className="twb-init-plan-file-grid">
        <FileList title="将创建" items={plan.actions.create} empty="没有计划创建的文件。" />
        <FileList title="将下载" items={[plan.actions.clone, plan.actions.docsClone].filter((value): value is string => !!value)} empty="不会下载代码或文档。" />
        <FileList title="将保留" items={plan.actions.preserve} empty="没有需要特别保留的内容。" />
        <FileList title="不修改" items={plan.actions.never} empty="没有额外限制。" />
      </div>
      {!!plan.warnings.length && <div className="twb-init-warning" role="status"><AlertTriangle size={16} /><div><strong>警告</strong><ul>{plan.warnings.map((item, index) => <li key={`${item}:${index}`}>{item}</li>)}</ul></div></div>}
      {!!plan.blockingIssues.length && <div className="twb-init-blocker" role="alert"><AlertTriangle size={16} /><div><strong>确认前必须解决</strong><ul>{plan.blockingIssues.map((item, index) => <li key={`${item}:${index}`}>{item}</li>)}</ul><p>回到左侧对话调整方案，或先还原方案值；当前修改不能直接执行。</p></div></div>}
      {!plan.blockingIssues.length && !session.planEditsDirty && <p className="twb-init-confirm-note"><GitBranch size={14} />确认后按方案执行；不会自动 commit 或 push。失败时不登记项目。</p>}
    </section> : <section className="twb-init-waiting" aria-live="polite"><LoaderCircle size={18} className="twb-init-spin" /><div><strong>等待初始化方案</strong><p>如果左侧已有问题卡，请先回答。草稿就绪后会显示在这里，确认前不会创建项目文件。</p></div></section>}
    {status?.state === 'cancelled' && <section className="twb-init-cancelled" aria-label="取消确认" role="status">
      <div className="twb-init-panel-section-head"><div><h3>初始化已取消</h3><p>本会话已终止，不再继续任何步骤。</p></div><Badge tone="gray">已取消</Badge></div>
      <dl className="twb-init-facts">
        <div><dt>取消时间</dt><dd>{formatMoment(cancelledAt || status.updatedAt)}</dd></div>
        <div><dt>确认结果</dt><dd>未创建或修改任何项目文件，项目未登记；需要时请重新发起初始化。</dd></div>
      </dl>
    </section>}

    {result && <ResultView result={result} />}
    {session.error && <div className="twb-alert" role="alert"><strong>状态读取失败</strong><p>{session.error}</p></div>}
    {!!state.error && <div className="twb-alert" role="alert"><strong>操作失败</strong><p>{state.error}</p></div>}
    {localError && <div className="twb-alert" role="alert"><strong>操作失败</strong><p>{localError}</p></div>}
    {localNotice && <p className="twb-init-notice" role="status">{localNotice}</p>}
    {adjusting && canCompose && <section className="twb-init-adjust"><label htmlFor={`project-init-adjust-${session.initId}`}>要调整什么？</label><textarea id={`project-init-adjust-${session.initId}`} rows={4} value={adjustment} placeholder="例如：文档目录独立管理；先不拉取代码；调整项目名称或目录。" onChange={event => setAdjustment(event.target.value)} /><div><button disabled={!adjustment.trim() || working === 'adjust'} onClick={() => { void sendAdjustment() }}><Send size={14} />{working === 'adjust' ? '正在发送…' : '发送调整意见'}</button><button disabled={working === 'adjust'} onClick={() => setAdjusting(false)}>收起</button></div></section>}

    </div>
    <div className="twb-init-footer">
      {!!pendingDecisions.length && plan && status?.state === 'prepared' && <label className="twb-init-defaults-confirm">
        <input type="checkbox" checked={acceptedDefaultsDigest === plan.planDigest} disabled={planInvalidated || session.planEditsDirty || session.executing} onChange={event => setAcceptedDefaultsDigest(event.target.checked ? plan.planDigest : '')} />
        已核对并接受当前方案的 {pendingDecisions.length} 项待定默认值
      </label>}
      <div className="twb-init-actions">
      <button className="twb-primary twb-init-execute" aria-label="确认并初始化" title={session.planEditsDirty ? '请先点击「应用修改」' : undefined} disabled={!executable} onClick={() => { if (plan && status && requireCompose()) void store.executeProjectInit(session.initId, plan.planDigest, status.expectedRevision, acceptedDefaultsDigest) }}>{working === 'apply' ? <><LoaderCircle size={15} className="twb-init-spin" />正在应用修改…</> : session.planEditsDirty ? <><AlertTriangle size={15} />先应用修改</> : session.executing || status?.state === 'running' ? <><LoaderCircle size={15} className="twb-init-spin" />正在初始化…</> : status?.state === 'completed' ? <><Check size={15} />已完成</> : status?.state === 'cancelled' ? <><X size={15} />已取消</> : <><Check size={15} />确认并初始化</>}</button>
      <button disabled={session.executing || working !== '' || !canCompose} title={!canCompose ? '当前状态不可向 Agent 发送消息' : undefined} onClick={() => setAdjusting(value => !value)}><RefreshCw size={14} />调整方案</button>
      <button disabled={session.executing || working !== '' || !canCompose} title={!canCompose ? '当前状态不可向 Agent 发送消息' : undefined} onClick={() => { void analyzeOnly() }}><Bot size={14} />{working === 'analyze' ? '正在发送…' : '仅分析'}</button>
      <button className="twb-danger" disabled={session.executing || working === 'cancel' || !canCancelProjectInitialization(session)} onClick={() => { void cancel() }}><Square size={13} />{working === 'cancel' ? '正在取消…' : '取消初始化'}</button>
      </div>
    </div>
  </div>
}
