import React, { useEffect, useMemo, useState } from 'react'
import type { CreateTicketInput, StageName, TicketView } from '../shared/api.ts'
import { draftRequestId, resultDraft, toolArg } from './draft.ts'
import type { SuperagentServices } from './session.ts'
import type { SuperagentStore } from './store.ts'

const DEFAULT_STAGES: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']
const TYPE_LABEL: Record<string, string> = {
  requirement: '需求任务',
  bug: '缺陷修复',
  analysis: '问题分析',
  development: '开发任务',
}
const DEFAULT_ACCEPTANCE = '完成标题描述的目标，并通过人工验收。'

export interface TaskDraftCardProps {
  callId: string
  phase?: 'preparing' | 'start' | 'result'
  block?: unknown
  /** Dock variant receives the parsed draft directly; inline tool view reads `block`. */
  draft?: Record<string, unknown>
  variant?: 'dock' | 'inline'
  store: SuperagentStore
  services: SuperagentServices
  onDismiss?: (callId: string) => void
  onView?: (ticketId: string) => void
  onDirtyChange?: (callId: string, dirty: boolean) => void
  onComplete?: (ticketId: string) => void
}

function stageNames(value: unknown): StageName[] {
  if (!Array.isArray(value)) return DEFAULT_STAGES
  const allowed = DEFAULT_STAGES as string[]
  const names = value.filter((item): item is StageName => typeof item === 'string' && allowed.includes(item))
  return names.length > 0 ? names : DEFAULT_STAGES
}

function storedTicket(callId: string): string {
  try { return window.localStorage.getItem(`dsh.superagent.draft.${callId}.ticket`) ?? '' } catch { return '' }
}

function rememberTicket(callId: string, ticketId: string): void {
  try { window.localStorage.setItem(`dsh.superagent.draft.${callId}.ticket`, ticketId) } catch { /* private mode */ }
}

/**
 * One draft, two presentations: the dock shows the editable card above the
 * composer; the old tool-call position keeps a read-only receipt so history is
 * still understandable and there is only one execution entry.
 */
export function TaskDraftCard({
  callId, phase = 'result', block, draft: suppliedDraft, variant = 'dock',
  store, services, onDismiss, onView, onDirtyChange, onComplete,
}: TaskDraftCardProps) {
  const draft = useMemo(() => suppliedDraft ?? resultDraft(block), [suppliedDraft, block])
  const pick = (key: string): unknown => toolArg<unknown>((block as { args?: unknown } | undefined)?.args, key) ?? draft?.[key]
  const originValue = pick('origin') as CreateTicketInput['origin'] | undefined
  const origin = originValue as { title?: string; kind?: string; id?: string } | undefined
  const projectId = String(pick('projectId') ?? '')
  const kind = String(pick('kind') ?? 'requirement')
  const stages = useMemo(() => stageNames(pick('stages')), [block, draft])
  const agentId = pick('agentId') as string | undefined
  const priority = pick('priority') as 'P0' | 'P1' | 'P2' | undefined
  const autonomy = pick('autonomy') as 'manual' | 'confirm' | 'auto' | undefined

  const initialTitle = String(pick('title') ?? '')
  const initialGoal = String(pick('goal') ?? '')
  const initialAcceptance = useMemo(() => {
    const supplied = pick('acceptance') as { text?: string }[] | undefined
    const lines = Array.isArray(supplied)
      ? supplied.map(item => item.text?.trim()).filter((item): item is string => Boolean(item))
      : []
    return lines.length > 0 ? lines.join('\n') : DEFAULT_ACCEPTANCE
  }, [block, draft])

  const [title, setTitle] = useState(initialTitle)
  const [goal, setGoal] = useState(initialGoal)
  const [acceptance, setAcceptance] = useState(initialAcceptance)
  const [touched, setTouched] = useState(false)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ticketId, setTicketId] = useState(() => storedTicket(callId))
  const [started, setStarted] = useState(false)

  useEffect(() => {
    if (touched) return
    setTitle(initialTitle)
    setGoal(initialGoal)
    setAcceptance(initialAcceptance)
  }, [initialTitle, initialGoal, initialAcceptance, touched])

  useEffect(() => { onDirtyChange?.(callId, touched || editing) }, [callId, editing, onDirtyChange, touched])

  useEffect(() => {
    if (ticketId) rememberTicket(callId, ticketId)
  }, [callId, ticketId])

  const acceptanceLines = acceptance.split('\n').map(item => item.trim()).filter(Boolean)
  const draftReady = Boolean(projectId && title.trim() && goal.trim())
  const complete = Boolean(ticketId)

  const edit = (update: () => void): void => {
    setTouched(true)
    setEditing(true)
    setError('')
    update()
  }

  const reset = (): void => {
    setTitle(initialTitle)
    setGoal(initialGoal)
    setAcceptance(initialAcceptance)
    setTouched(false)
    setEditing(false)
    setError('')
  }

  const execute = async (): Promise<void> => {
    if (busy || complete) return
    if (!draftReady) { setError('这张任务卡缺少项目、标题或目标，无法执行'); return }
    const cleanTitle = title.trim()
    const cleanGoal = goal.trim()
    if (!cleanTitle || !cleanGoal) { setError('标题和目标不能为空'); return }
    const acLines = acceptanceLines
    if (acLines.length === 0) { setError('至少保留一条验收标准'); return }
    setBusy(true)
    setError('')
    const input: CreateTicketInput = {
      projectId,
      title: cleanTitle,
      goal: cleanGoal,
      kind,
      stages,
      acceptance: acLines.map(text => ({ text })),
      plan: stages.map((stage, index) => ({
        id: `step-${index + 1}`,
        title: stage,
        stage,
        agentId: agentId ?? '',
        instruction: cleanGoal,
      })),
      // The same draft stays one Ticket even when the tool was called twice or
      // the card is clicked again after a reload.
      requestId: draftRequestId(callId),
      ...(originValue ? { origin: originValue } : {}),
      ...(agentId ? { agentId } : {}),
      ...(priority ? { priority } : {}),
      ...(autonomy ? { autonomy } : {}),
    }
    let created: string | undefined
    try {
      const ticket = await store.createFromDraft(input)
      created = ticket.ticketId
      setTicketId(ticket.ticketId)
      rememberTicket(callId, ticket.ticketId)
      // The host may return an existing Ticket on a retried request; never start
      // an already-completed/bocked task from a stale card.
      if (ticket.status === 'READY') {
        const next: TicketView = await store.startTicket(ticket.ticketId)
        setStarted(next.status === 'IN_PROGRESS' || next.status === 'ASSIGNED')
      } else {
        setStarted(true)
      }
      store.notify(`已创建 ${ticket.ticketId} 并交给 Agent 执行`)
      setEditing(false)
      onComplete?.(ticket.ticketId)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(created
        ? `${created} 已创建，但启动失败：${message}。可在这里重试，或去 SuperAgent 看板手动启动。`
        : message)
    } finally {
      setBusy(false)
    }
  }

  if (phase === 'preparing' || phase === 'start') {
    return <div className="sa-draft-card pending">正在整理任务卡…</div>
  }
  if (!draft) {
    return <div className="sa-draft-card failed">任务草稿生成失败。请让主控 Agent 重新整理，或直接在右侧「写需求」中提交。</div>
  }

  if (variant === 'inline') {
    return (
      <section className="sa-draft-card inline" aria-label="任务草稿回执">
        <header className="sa-draft-head">
          <span className="sa-draft-kicker">任务草稿</span>
          <span className="sa-draft-type">{TYPE_LABEL[kind] ?? kind}</span>
        </header>
        <div className="sa-draft-inline-body">
          <strong>{title || '未命名需求'}</strong>
          <span>任务卡已移到输入框上方，可在那里修改并交给 Agent。</span>
        </div>
      </section>
    )
  }

  return (
    <section className={`sa-draft-card${complete ? ' done' : ''}`} aria-label="任务草稿">
      <header className="sa-draft-head">
        <span className="sa-draft-kicker">需求任务卡</span>
        <span className="sa-draft-type">{TYPE_LABEL[kind] ?? kind}</span>
        {origin?.title && <span className="sa-draft-origin">来源：{origin.title}</span>}
        {origin?.id && <span className="sa-draft-ref">{origin.id}</span>}
      </header>

      {complete ? (
        <div className="sa-draft-body sa-draft-summary">
          <h3>{title || '未命名需求'}</h3>
          <p>{goal || '主控 Agent 还没有给出目标。'}</p>
          <span className="sa-draft-count">{acceptanceLines.length} 条验收标准 · 项目 {projectId || '未指定'}</span>
        </div>
      ) : editing ? (
        <div className="sa-draft-fields">
          <label className="sa-field">
            <span>标题</span>
            <input value={title} onChange={event => edit(() => setTitle(event.target.value))} maxLength={120} />
          </label>
          <label className="sa-field">
            <span>目标</span>
            <textarea value={goal} onChange={event => edit(() => setGoal(event.target.value))} rows={3} />
          </label>
          <label className="sa-field">
            <span>验收标准 <em>每行一条</em></span>
            <textarea value={acceptance} onChange={event => edit(() => setAcceptance(event.target.value))} rows={3} />
          </label>
        </div>
      ) : (
        <div className="sa-draft-body sa-draft-summary">
          <h3>{title || '未命名需求'}</h3>
          <p>{goal || '主控 Agent 还没有给出目标。'}</p>
          <span className="sa-draft-count">{acceptanceLines.length} 条验收标准 · 项目 {projectId || '未指定'}</span>
        </div>
      )}

      <footer className="sa-draft-foot">
        {complete ? (
          <>
            <span className="sa-draft-done">
              {started ? `已创建 ${ticketId} 并交给 Agent 执行。` : `已创建 ${ticketId}。`}
            </span>
            <span className="sa-draft-spacer" />
            <button className="sa-btn" onClick={() => onView?.(ticketId)}>查看任务</button>
            <button className="sa-btn ghost" onClick={() => onDismiss?.(callId)}>关闭</button>
          </>
        ) : (
          <>
            <span className="sa-draft-hint">
              {editing ? '改完可直接交给 Agent；修改只影响这张卡。' : '先看一眼，确认或修改后再交给 Agent。'}
            </span>
            <span className="sa-draft-spacer" />
            {editing
              ? <button className="sa-btn ghost" onClick={() => setEditing(false)} disabled={busy}>完成修改</button>
              : <button className="sa-btn ghost" onClick={() => setEditing(true)} disabled={busy}>修改</button>}
            {touched && <button className="sa-btn ghost" onClick={reset} disabled={busy}>撤销</button>}
            <button className="sa-btn primary" onClick={() => void execute()} disabled={busy || !draftReady}>
              {busy ? '正在创建并启动…' : '保存并交给 Agent 执行'}
            </button>
          </>
        )}
      </footer>
      {error && <p className="sa-draft-error">{error}</p>}
      {!draftReady && !complete && <p className="sa-draft-error">缺少项目、标题或目标，主控 Agent 需要先补全草稿。</p>}
      <span className="sa-draft-project">{projectId ? `项目 ${projectId}` : '未指定项目'}</span>
    </section>
  )
}
