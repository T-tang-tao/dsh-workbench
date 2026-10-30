import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, Bot, Check, Circle, GitBranch, LoaderCircle, RefreshCw, RotateCcw, Send, Square, X } from 'lucide-react'
import type { AgentServices } from '../agent.js'
import { sendSessionMessage } from '../agent.js'
import type { CodeAcquisition, ProjectInitDraft, ProjectInitDraftPatch, ProjectInitGitPolicy, ProjectInitMode, ProjectInitProgress, ProjectInitResult } from '../../shared/api.js'
import type { WorkbenchStore } from '../store.js'
import { Badge, Field } from '../ui.js'

const SOURCE_LABELS = {
  unified: '新建统一仓库项目',
  existing: '接入已有项目',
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

const GIT_LABELS: Record<ProjectInitGitPolicy, string> = {
  init: '初始化独立仓库',
  skip: '不初始化 Git',
  preserve: '保持现有 Git 拓扑',
}

const STATE_LABELS: Record<ProjectInitProgress['state'], string> = {
  prepared: '等待确认',
  running: '正在初始化',
  completed: '已完成',
  failed: '初始化失败',
  cancelled: '已取消',
}

const STAGE_LABELS: Record<string, string> = {
  'validating-plan': '检查计划',
  'preparing-staging': '准备暂存目录',
  'acquiring-code': '获取代码',
  'creating-workspace': '创建项目目录',
  'generating-requirement': '生成需求草稿',
  'handling-git': '处理 Git',
  validating: '检查',
  publishing: '发布',
  registering: '登记并打开项目',
  completed: '完成',
  cancelled: '已取消',
}

const terminal = (state?: ProjectInitProgress['state']): boolean => state === 'completed' || state === 'failed' || state === 'cancelled'

function toneOf(state?: ProjectInitProgress['state']): 'gray' | 'blue' | 'green' | 'red' | 'amber' {
  if (state === 'completed') return 'green'
  if (state === 'failed') return 'red'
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
      <div><dt>首条需求</dt><dd>{result.requirementId ? '已创建' : '—'}</dd></div>
      <div><dt>代码仓库</dt><dd>{result.gitStatus.project.isRepository ? `${result.gitStatus.project.branch || '已初始化'}${result.gitStatus.project.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></div>
      <div><dt>文档仓库</dt><dd>{result.gitStatus.assets.isRepository ? `${result.gitStatus.assets.branch || '已初始化'}${result.gitStatus.assets.dirty ? ' · 有未提交变更' : ''}` : '未初始化'}</dd></div>
    </dl>
    <details className="twb-identity"><summary>初始化详细信息</summary><dl className="twb-init-facts"><div><dt>项目标识</dt><dd>{result.projectId || '—'}</dd></div><div><dt>项目目录</dt><dd><code>{result.projectRoot || '—'}</code></dd></div><div><dt>项目数据目录</dt><dd><code>{result.assetsDir || '—'}</code></dd></div><div><dt>首条需求</dt><dd>{result.requirementId ? <><code>{result.requirementId}</code><small>{result.requirementPath}</small></> : '—'}</dd></div></dl></details>
    <FileList title="实际创建文件" items={result.createdFiles} empty="本次没有创建文件。" />
    <section className="twb-init-plan-files"><h4>检查结果</h4>{result.validations.length ? <ul>{result.validations.map((item, index) => <li key={`${item.name}:${index}`}><span className={item.ok ? 'twb-good' : 'twb-danger'}>{item.ok ? '通过' : '失败'}</span> {item.name}{item.detail ? <small>{item.detail}</small> : null}</li>)}</ul> : <p className="twb-muted">没有检查记录。</p>}</section>
    <FileList title="未执行项" items={result.notExecuted} empty="没有未执行项。" />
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
export function ProjectInitPanel({ store, services, sessionId }: { store: WorkbenchStore; services: AgentServices; sessionId?: string }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const storedSession = state.projectInit
  const session = !sessionId || storedSession?.sessionId === sessionId ? storedSession : undefined
  const status = session?.status
  const plan = status?.plan
  const draft = plan ? (session?.planEdits ?? plan.draft) : undefined
  const result = status?.result
  const [adjusting, setAdjusting] = useState(false)
  const [adjustment, setAdjustment] = useState('')
  const [working, setWorking] = useState<'adjust' | 'analyze' | 'cancel' | 'apply' | ''>('')
  const [localError, setLocalError] = useState('')
  const [localNotice, setLocalNotice] = useState('')
  const [restoredFor, setRestoredFor] = useState('')
  const initId = session?.initId || ''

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
    const refresh = async () => {
      const next = await store.refreshProjectInit(initId)
      if (!disposed && terminal(next?.state)) return
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 1800)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [store, initId, status?.state])

  if (!session) {
    const restoring = !!sessionId && restoredFor !== sessionId && store.hasPersistedProjectInitSession(sessionId)
    return <div className="twb twb-init-panel twb-init-panel-empty" aria-live="polite">
      <div className="twb-init-panel-empty-icon">{restoring ? <LoaderCircle size={24} className="twb-init-spin" /> : <Bot size={24} />}</div>
      <h2>{restoring ? '正在恢复初始化草稿…' : '尚未打开初始化草稿'}</h2>
      <p>{restoring ? '正在按当前对话恢复项目来源与方案，请稍候。' : '从「项目 → 新建 / 接入项目」开始，Agent 会在对话中确认目标与来源，再把方案交给你确认。'}</p>
    </div>
  }

  const canEdit = !!plan && status?.state === 'prepared' && !session.executing && !session.planInvalidated && working === ''
  const executable = !!plan && !!status && !session.executing && !session.planInvalidated && !session.planEditsDirty && working === '' && !plan.blockingIssues.length && status.state === 'prepared'
  const editDraft = (patch: ProjectInitDraftPatch) => store.editProjectInitPlan(session.initId, patch)
  const applyEdits = async () => {
    setWorking('apply'); setLocalError(''); setLocalNotice('')
    try {
      const applied = await store.applyProjectInitPlanEdits(session.initId)
      if (applied) setLocalNotice('方案修改已应用，核对下方文件与阻塞项后即可确认初始化。')
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }
  const sendAdjustment = async () => {
    const text = adjustment.trim()
    if (!text) return
    setWorking('adjust'); setLocalError(''); setLocalNotice('')
    try {
      await sendSessionMessage(services, session.sessionId, `请先不要执行初始化。我要调整当前方案：\n${text}\n请更新确认项并重新提交初始化方案。`)
      store.invalidateProjectInitPlan(session.initId)
      setAdjustment(''); setAdjusting(false); setLocalNotice('调整意见已发送。等待 Agent 更新方案后再执行。')
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }
  const analyzeOnly = async () => {
    setWorking('analyze'); setLocalError(''); setLocalNotice('')
    try {
      await sendSessionMessage(services, session.sessionId, '请仅继续分析当前项目初始化方案，不要创建目录、下载代码、初始化 Git 或执行任何写操作；请明确列出仍需用户决定的事项。')
      store.invalidateProjectInitPlan(session.initId)
      setLocalNotice('已请求 Agent 继续分析。方案更新后再确认执行。')
    } catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }
  const cancel = async () => {
    setWorking('cancel'); setLocalError(''); setLocalNotice('')
    try { await store.cancelProjectInit(session.initId); setLocalNotice('已请求取消。取消后不会登记该项目。') }
    catch (error) { setLocalError(error instanceof Error ? error.message : String(error)) }
    finally { setWorking('') }
  }

  return <div className="twb twb-init-panel">
    <header className="twb-init-panel-head">
      <div><h2>初始化草稿</h2><p>确认项目、目录与 Git 设置后执行。</p></div>
      <Badge tone={toneOf(status?.state)}>{status ? STATE_LABELS[status.state] : '正在沟通'}</Badge>
    </header>

    <section className="twb-init-panel-intro">
      <div><span>项目来源</span><strong>{SOURCE_LABELS[session.source]}</strong></div>
      <div><span>你的原始描述</span><p>{session.brief}</p></div>
      {session.path && <div><span>本地目录</span><code>{session.path}</code></div>}
      {session.remoteUrl && <div><span>远端仓库</span><code>{session.remoteUrl}{session.branch ? ` · ${session.branch}` : ''}</code></div>}
    </section>

    {status && <section className="twb-init-progress" aria-live="polite">
      <div className="twb-init-panel-section-head"><div><h3>执行进度</h3><p>{status.error || (status.state === 'prepared' ? 'Agent 仍在确认方案；你确认后才会创建或修改项目文件。' : STAGE_LABELS[status.stage] || status.stage)}</p></div>{!terminal(status.state) && <button className="twb-link" disabled={working !== '' || session.executing} onClick={() => { void store.refreshProjectInit(session.initId) }}><RefreshCw size={13} />刷新</button>}</div>
      <StageList status={status} />
    </section>}

    {plan && draft ? <section className="twb-init-plan" aria-label="初始化方案">
      <div className="twb-init-panel-section-head"><div><h3>初始化方案</h3><p>核对目录、Git 与首条需求。</p></div>{session.planInvalidated ? <Badge tone="amber">方案更新中</Badge> : session.planEditsDirty ? <Badge tone="amber">待应用</Badge> : plan.blockingIssues.length ? <Badge tone="red">{plan.blockingIssues.length} 个阻塞项</Badge> : status.state === 'prepared' ? <Badge tone="green">可确认</Badge> : <Badge tone="red">不可执行</Badge>}</div>
      {session.planInvalidated && <div className="twb-init-warning" role="status"><AlertTriangle size={16} /><div><strong>方案正在更新</strong><p>Agent 正在根据调整意见或分析结果更新方案；新方案就绪前不能执行。</p></div></div>}
      {status.state === 'failed' && <div className="twb-init-blocker" role="alert"><AlertTriangle size={16} /><div><strong>上次初始化失败</strong><p>项目尚未创建。请让 Agent 重新检查并生成新方案。</p></div></div>}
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
        <InitField title="项目模式"><select aria-label="初始化项目模式" value={draft.mode} disabled={!canEdit} onChange={event => editDraft({ mode: event.target.value as ProjectInitMode })}>{Object.entries(MODE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="代码获取"><select aria-label="初始化代码获取方式" value={draft.acquisition} disabled={!canEdit} onChange={event => editDraft({ acquisition: event.target.value as CodeAcquisition })}>{Object.entries(ACQUISITION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="项目目录" wide><input aria-label="初始化项目目录" value={draft.projectRoot} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ projectRoot: event.target.value })} /></InitField>
        <InitField title="项目数据目录" wide><input aria-label="初始化项目数据目录" value={draft.assetsDir} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ assetsDir: event.target.value })} /></InitField>
        <InitField title="项目 Git"><select aria-label="初始化项目 Git 策略" value={draft.projectGit} disabled={!canEdit} onChange={event => editDraft({ projectGit: event.target.value as ProjectInitGitPolicy })}>{(Object.entries(GIT_LABELS) as [ProjectInitGitPolicy, string][]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="文档 Git"><select aria-label="初始化文档 Git 策略" value={draft.workspaceGit} disabled={!canEdit} onChange={event => editDraft({ workspaceGit: event.target.value as ProjectInitGitPolicy })}>{(Object.entries(GIT_LABELS) as [ProjectInitGitPolicy, string][]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InitField>
        <InitField title="远端仓库地址" wide><input aria-label="初始化远端仓库地址" value={draft.remoteUrl} disabled={!canEdit} spellCheck={false} placeholder="https://git.example.com/team/project.git" onChange={event => editDraft({ remoteUrl: event.target.value })} /></InitField>
        <InitField title="远端分支"><input aria-label="初始化远端分支" value={draft.branch} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ branch: event.target.value })} /></InitField>
        <InitField title="代码子目录"><input aria-label="初始化代码子目录" value={draft.sourceRepo} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ sourceRepo: event.target.value })} /></InitField>
        <InitField title="本地代码目录" wide><input aria-label="初始化本地代码目录" value={draft.localCodePath} disabled={!canEdit} spellCheck={false} onChange={event => editDraft({ localCodePath: event.target.value })} /></InitField>
      </div>
      <section className="twb-init-requirement twb-init-requirement-editor">
        <div className="twb-init-requirement-head"><h4>第一条需求草稿</h4><Badge tone="purple">草稿</Badge></div>
        <div className="twb-init-fields twb-init-requirement-fields">
          <InitField title="需求标题"><input aria-label="初始化需求标题" value={draft.requirementDraft.title} disabled={!canEdit} onChange={event => editDraft({ requirementDraft: { title: event.target.value } })} /></InitField>
          <InitField title="模块标识"><input aria-label="初始化需求模块标识" value={draft.requirementDraft.moduleId} disabled={!canEdit} onChange={event => editDraft({ requirementDraft: { moduleId: event.target.value } })} /></InitField>
          <InitField title="需求描述" wide><textarea className="twb-init-prose" aria-label="初始化需求描述" rows={4} placeholder="说明要解决的问题、目标用户与核心范围。" value={draft.requirementDraft.description} disabled={!canEdit} onChange={event => editDraft({ requirementDraft: { description: event.target.value } })} /></InitField>
          <InitField title="验收要点" wide><textarea className="twb-init-prose" aria-label="初始化需求验收要点" rows={4} placeholder="每行写一条可验证的验收条件，例如：项目可通过工作台打开。" value={draft.requirementDraft.acceptance} disabled={!canEdit} onChange={event => editDraft({ requirementDraft: { acceptance: event.target.value } })} /></InitField>
        </div>
      </section>
      <div className="twb-init-plan-file-grid">
        <FileList title="将创建" items={plan.actions.create} empty="没有计划创建的文件。" />
        <FileList title="将下载" items={plan.actions.clone ? [plan.actions.clone] : []} empty="不会下载代码。" />
        <FileList title="将保留" items={plan.actions.preserve} empty="没有需要特别保留的内容。" />
        <FileList title="不修改" items={plan.actions.never} empty="没有额外限制。" />
      </div>
      {!!plan.warnings.length && <div className="twb-init-warning" role="status"><AlertTriangle size={16} /><div><strong>警告</strong><ul>{plan.warnings.map((item, index) => <li key={`${item}:${index}`}>{item}</li>)}</ul></div></div>}
      {!!plan.blockingIssues.length && <div className="twb-init-blocker" role="alert"><AlertTriangle size={16} /><div><strong>确认前必须解决</strong><ul>{plan.blockingIssues.map((item, index) => <li key={`${item}:${index}`}>{item}</li>)}</ul><p>回到左侧对话调整方案，或先还原方案值；当前修改不能直接执行。</p></div></div>}
      {!plan.blockingIssues.length && !session.planEditsDirty && <p className="twb-init-confirm-note"><GitBranch size={14} />确认后按方案执行；不会自动 commit 或 push。失败时不登记项目。</p>}
    </section> : <section className="twb-init-waiting"><Bot size={18} /><div><strong>Agent 正在确认项目边界</strong><p>回答左侧问题后，方案将在这里显示。</p></div></section>}

    {result && <ResultView result={result} />}
    {session.error && <div className="twb-alert" role="alert"><strong>状态读取失败</strong><p>{session.error}</p></div>}
    {localError && <div className="twb-alert" role="alert"><strong>操作失败</strong><p>{localError}</p></div>}
    {localNotice && <p className="twb-init-notice" role="status">{localNotice}</p>}
    {adjusting && <section className="twb-init-adjust"><label htmlFor={`project-init-adjust-${session.initId}`}>要调整什么？</label><textarea id={`project-init-adjust-${session.initId}`} rows={4} value={adjustment} placeholder="例如：文档目录独立管理；先不拉取代码；调整项目名称或目录。" onChange={event => setAdjustment(event.target.value)} /><div><button disabled={!adjustment.trim() || working === 'adjust'} onClick={() => { void sendAdjustment() }}><Send size={14} />{working === 'adjust' ? '正在发送…' : '发送调整意见'}</button><button disabled={working === 'adjust'} onClick={() => setAdjusting(false)}>收起</button></div></section>}

    <div className="twb-init-actions">
      <button className="twb-primary twb-init-execute" aria-label="确认并初始化" title={session.planEditsDirty ? '请先点击「应用修改」' : undefined} disabled={!executable} onClick={() => { if (plan && status) void store.executeProjectInit(session.initId, plan.planDigest, status.expectedRevision) }}>{working === 'apply' ? <><LoaderCircle size={15} className="twb-init-spin" />正在应用修改…</> : session.planEditsDirty ? <><AlertTriangle size={15} />先应用修改</> : session.executing || status?.state === 'running' ? <><LoaderCircle size={15} className="twb-init-spin" />正在初始化…</> : status?.state === 'completed' ? <><Check size={15} />已完成</> : status?.state === 'cancelled' ? <><X size={15} />已取消</> : <><Check size={15} />确认并初始化</>}</button>
      <button disabled={session.executing || working !== ''} onClick={() => setAdjusting(value => !value)}><RefreshCw size={14} />调整方案</button>
      <button disabled={session.executing || working !== ''} onClick={() => { void analyzeOnly() }}><Bot size={14} />{working === 'analyze' ? '正在发送…' : '仅分析'}</button>
      <button className="twb-danger" disabled={session.executing || working === 'cancel' || terminal(status?.state)} onClick={() => { void cancel() }}><Square size={13} />{working === 'cancel' ? '正在取消…' : '取消初始化'}</button>
    </div>
  </div>
}
