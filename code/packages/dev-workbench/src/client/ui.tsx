import React, { Component, useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, CircleHelp, FileSearch, RefreshCw, Search, X } from 'lucide-react'
import type { AgentContext, AgentServices } from './agent.js'
import type { SectionId } from './navigation.js'
import type { ViewFilter, WorkbenchState, WorkbenchStore } from './store.js'

// 页面提供任务目标与页面专属字段；工作台补齐工作区、项目和路径上下文。
export interface ModuleProps { store: WorkbenchStore; state: WorkbenchState; navigate: (section: SectionId) => void; onAgent: (context: Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext>) => void; services?: AgentServices }
const names: Record<string, string> = { queued: '排队中', starting: '启动中', running: '运行中', stopping: '正在停止', cancelling: '正在取消', 'cleanup-failed': '清理失败 · 可重试停止', cancelled: '已取消', succeeded: '已完成', completed: '已完成', complete: '分析完成', incomplete: '未完成', 'pending-agent': '待 Agent 分析', draft: '草稿', reviewed: '已审阅', accepted: '已采纳', implemented: '已实施', rejected: '已否决', archived: '已归档', passed: '通过', failed: '失败', error: '错误', interrupted: '已中断', orphaned: '已中断', pass: '通过', warn: '待确认', fail: '未通过', success: '通过', skipped: '跳过' }
export type Tone = 'blue' | 'purple' | 'amber' | 'red' | 'green' | 'gray'
/** 隔离模块渲染错误，并通过上下文变化时的重新挂载恢复。 */
export class ErrorBoundary extends Component<{ title: string; children: React.ReactNode; onClose?: () => void }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error): { error: Error } { return { error } }
  componentDidCatch(error: Error, info: React.ErrorInfo): void { console.error('Workbench module failed', { title: this.props.title, error, componentStack: info.componentStack }) }
  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return <section data-twb-render-error="" className="twb-card"><div className="twb-alert" role="alert"><strong>{this.props.title}加载失败</strong><span>{this.state.error.message || String(this.state.error)}</span></div><div className="twb-inline-actions"><button onClick={() => this.setState({ error: undefined })}><RefreshCw size={14} />重试</button>{this.props.onClose && <button onClick={() => { this.setState({ error: undefined }); this.props.onClose?.() }}>关闭</button>}</div></section>
  }
}export function Badge({ tone = 'gray', children, className = '' }: { tone?: Tone; children: React.ReactNode; className?: string }) { return <span className={`twb-badge twb-tone-${tone} ${className}`.trim()}>{children}</span> }
export function statusTone(value: string): Tone {
  const status = value.trim().toLowerCase()
  if (['passed', 'pass', 'success'].includes(status)) return 'green'
  if (['failed', 'fail', 'error', 'cleanup-failed', 'blocked', 'invalid'].includes(status)) return 'red'
  if (['starting', 'running', 'succeeded', 'completed', 'complete', 'reviewed', 'implemented', 'associated'].includes(status)) return 'blue'
  if (['suggested', 'agent', 'scenario'].includes(status)) return 'purple'
  if (['queued', 'draft', 'pending', 'pending-agent', 'pending-review', 'warn', 'warning', 'stopping', 'cancelling', 'interrupted', 'orphaned', 'incomplete', 'delayed'].includes(status)) return 'amber'
  return 'gray'
}
export type StatusNamespace = 'work' | 'execution' | 'acceptance' | 'ticket'
export interface StatusPresentation { label: string; tone: Tone }
const s = (label: string, tone: Tone): StatusPresentation => ({ label,tone })
const WORK_STATES = { draft:s('草稿','gray'), ready:s('待开始','blue'), in_progress:s('进行中','blue'), waiting_human:s('待我处理','amber'), blocked:s('已阻塞','red'), completed:s('已完成','green'), canceled:s('已取消','gray'), failed:s('执行失败','red') }
export const WORK_PRIORITY_LABELS = { low:'低', normal:'普通', high:'高', urgent:'紧急' }
export const WORK_STATUS_LABELS = Object.fromEntries(Object.entries(WORK_STATES).map(([key,entry])=>[key,entry.label])) as Record<keyof typeof WORK_STATES,string>
const executionStates = { queued:s('排队中','amber'), starting:s('启动中','blue'), running:s('运行中','blue'), succeeded:s('执行成功','blue'), completed:s('执行完成','blue'), passed:s('测试通过','green'), failed:s('执行失败','red'), error:s('执行错误','red'), blocked:s('已阻塞','red'), cancelled:s('已取消','gray'), canceled:s('已取消','gray'), stopping:s('正在停止','amber'), cancelling:s('正在取消','amber'), 'cleanup-failed':s('清理失败 · 可重试停止','red'), interrupted:s('已中断','amber'), orphaned:s('已中断','amber'), timed_out:s('执行超时','red'), skipped:s('跳过','gray'), rejected:s('已拒绝','red') }
const acceptanceStates = { pass:s('已验收','green'), passed:s('已验收','green'), pending:s('待验收','amber'), review:s('待评审','amber'), needs_review:s('待重新评审','amber'), incomplete:s('证据未齐','amber'), failed:s('验收未通过','red'), fail:s('验收未通过','red'), skipped:s('未验收（跳过）','gray') }
const ticketStates = { created:s('未派工','gray'), planning:s('规划中','amber'), ready:s('待启动','gray'), assigned:s('已分派，等待执行','amber'), in_progress:s('进行中','blue'), review:s('待评审或验收','amber'), blocked:s('已阻塞','red'), paused:s('已暂停','gray'), failed:s('执行失败','red'), completed:s('已完成','green'), cancelled:s('已取消','gray'), canceled:s('已取消','gray') }
const stateTables: Record<StatusNamespace,Record<string,StatusPresentation>> = { work:WORK_STATES, execution:executionStates, acceptance:acceptanceStates, ticket:ticketStates }
/** Explicit provenance: execution success is not a formal acceptance decision. */
export function presentStatus(value: string, namespace: StatusNamespace): StatusPresentation {
  const table = stateTables[namespace]
  const key = (value || '').trim().toLowerCase()
  return Object.hasOwn(table,key) ? table[key] : s('未知状态','gray')
}
const QUIET_AMBER_STATUSES = new Set(['queued', 'draft', 'planning', 'assigned', 'stopping', 'cancelling'])
export function isActionableStatus(value: string, resolvedTone: Tone): boolean {
  if (resolvedTone === 'red') return true
  if (resolvedTone !== 'amber') return false
  return !QUIET_AMBER_STATUSES.has((value || '').trim().toLowerCase())
}
export function Status({ value, tone, namespace }: { value: string; tone?: Tone; namespace?: StatusNamespace }) {
  const presentation = namespace ? presentStatus(value,namespace) : {label:names[value.trim().toLowerCase()] || value || '未知',tone:statusTone(value)}
  const resolvedTone = tone || presentation.tone
  const emphasis = isActionableStatus(value, resolvedTone) ? 'attention' : 'quiet'
  return <span data-status-emphasis={emphasis} className={`twb-badge twb-status twb-status-${emphasis} twb-tone-${resolvedTone}`}>{presentation.label}</span>
}
/** 宿主回报的状态与消息常常是裸英文枚举（如 `completed`），表格里要按同一张表翻成中文。 */
export function statusName(value: string): string { return names[(value || '').trim().toLowerCase()] || '' }
/** 宿主时间字段是 ISO 字符串，直接渲染会露出毫秒与时区；统一按本地时间显示到分钟。 */
export function formatTime(value: string | undefined): string {
  const raw = (value || '').trim()
  if (!raw) return '——'
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return raw
  const pad = (input: number): string => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
export function Flag({ label, ok, pending = false, quality = false }: { label: string; ok: boolean; pending?: boolean; quality?: boolean }) { return <Badge tone={pending ? 'gray' : ok ? quality ? 'green' : 'blue' : 'red'}>{label} · {pending ? '待核验' : ok ? '是' : '否'}</Badge> }
export function priorityTone(value: string): Tone {
  const level = value.trim().toLowerCase()
  if (['p0', 's0', 's1', 'critical', 'blocker', 'high', '高', '严重', '致命', '高风险'].includes(level)) return 'red'
  if (['p1', 's2', 'major', 'medium', '中', '中风险'].includes(level)) return 'amber'
  if (['p2', 'p3', 's3', 's4', 'minor', 'low', '低', '低风险'].includes(level)) return 'blue'
  return 'gray'
}
/** 缺陷状态与严重程度在页面上用中文标签，与筛选下拉同口径；未知值原样显示，避免新状态被吞掉。 */
export const DEFECT_STATUS_LABELS: Record<string, string> = { new: '新登记', open: '待修复', fixed: '已修复，待回归', resolved: '已解决（历史兼容）', verified: '回归通过', closed: '已关闭', reopened: '重新打开', blocked: '阻塞' }
export const SEVERITY_LABELS: Record<string, string> = { low: '低', medium: '中', high: '高' }
export function defectStatusLabel(value: string): string { const key = value.trim().toLowerCase(); return DEFECT_STATUS_LABELS[key] || value || '未知状态' }
export function Priority({ value, fallback = '未定级' }: { value: string; fallback?: string }) { return <Badge tone={priorityTone(value)}>{SEVERITY_LABELS[value.trim().toLowerCase()] || value || fallback}</Badge> }
export function DefectStatus({ value }: { value: string }) {
  const status = value.trim().toLowerCase()
  const tone: Tone = ['open', 'new', 'reopened', 'blocked', '打开', '新建', '重新打开', '阻塞'].includes(status) ? 'red' : ['resolved', 'fixed', 'in-progress', 'investigating', 'pending-regression', '已解决', '已修复', '处理中', '待回归'].includes(status) ? 'amber' : ['closed', 'verified', '已关闭', '已验证'].includes(status) ? 'blue' : 'gray'
  return <Badge tone={tone}>{defectStatusLabel(value)}</Badge>
}
export function Method({ value }: { value: string }) {
  const method = value.trim().toUpperCase()
  const tone: Tone = ['GET', 'HEAD'].includes(method) ? 'blue' : method === 'POST' ? 'purple' : ['PUT', 'PATCH'].includes(method) ? 'amber' : method === 'DELETE' ? 'red' : 'gray'
  return <Badge tone={tone} className="twb-method">{value || '未知方法'}</Badge>
}
export function Field({ title, children }: { title: string; children: React.ReactNode }) { return <label className="twb-field"><span>{title}</span>{children}</label> }
/**
 * 编号列表输入：每敲一个字就把解析结果同步给父级，blur 只负责把显示归一成「a, b」。
 * 只在 blur 提交会让「输入完直接点保存」读到上一帧的空数组——保存按钮的 mousedown 先触发 blur，
 * click 的闭包仍是旧值，正当输入被当成没填。
 */
/**
 * 编号列表输入：每敲一个字就把解析结果同步给父级，blur 只负责把显示归一成「a, b」。
 * 只在 blur 提交会让「输入完直接点保存」读到上一帧的空数组——保存按钮的 mousedown 先触发 blur，
 * click 的闭包仍是旧值，正当输入被当成没填。
 */
export function parseIdList(raw: string): string[] {
  return [...new Set(raw.split(/[,，\s]+/).filter(Boolean))]
}
export function IdListField({ title, values, onChange }: { title: string; values: string[]; onChange: (values: string[]) => void }) {
  const [text, setText] = useState(values.join(', ')); const identity = values.join('\u0000')
  const lastEmitted = useRef(identity)
  useEffect(() => {
    if (identity === lastEmitted.current) return
    lastEmitted.current = identity
    setText(identity.split('\u0000').filter(Boolean).join(', '))
  }, [identity])
  const emit = (raw: string) => {
    const next = parseIdList(raw)
    const key = next.join('\u0000')
    if (key === lastEmitted.current) return
    lastEmitted.current = key
    onChange(next)
  }
  const commit = () => { setText(parseIdList(text).join(', ')); emit(text) }
  return <Field title={title}><input value={text} placeholder="多个编号用逗号或空格分隔" onChange={event => { setText(event.target.value); emit(event.target.value) }} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} /></Field>
}
/** 说明提示：标题旁的 `?`，悬停或键盘聚焦才展开；点击钉住，Esc 关闭。
 *  页面/卡片的「这是做什么的」说明走这里，错误、禁用原因、必填与不可逆后果仍直接内联。
 *  没有说明文案时不渲染图标——只有 `?` 没有内容比不放图标更让人困惑。 */
export function Hint({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const popupId = useId()
  if (!text || !text.trim()) return null
  return <span className="twb-help" onMouseLeave={() => setOpen(false)}>
    <button type="button" className="twb-help-trigger" aria-label={`说明：${text}`} aria-expanded={open} aria-controls={popupId} onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false) } }}><CircleHelp size={13} aria-hidden="true" /></button>
    <span id={popupId} className="twb-help-pop" role="tooltip" data-open={open ? 'true' : undefined}>{text}</span>
  </span>
}
/** 卡片只有一种形态：标题行（可选图标、说明、动作）+ 正文。正文默认包进 twb-card-body 拿统一留白；
 *  整幅铺满的列表、表格、工具条自带内距时传 body={false}。新页面一律用它，不要再裸写 section.twb-card。 */
export function Card({ title, icon, description, hint, actions, label, className = '', body = true, children }: { title?: React.ReactNode; icon?: React.ReactNode; description?: React.ReactNode; hint?: string; actions?: React.ReactNode; label?: string; className?: string; body?: boolean; children?: React.ReactNode }) {
  return <section className={`twb-card ${className}`.trim()} aria-label={label || (typeof title === 'string' ? title : undefined)}>{title && <div className="twb-section-head"><div><h2>{icon}{title}{hint && <Hint text={hint} />}</h2>{description}</div>{actions && <div className="twb-flags">{actions}</div>}</div>}{children && (body ? <div className="twb-card-body">{children}</div> : children)}</section>
}
export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) { return <div className="twb-empty"><FileSearch size={27} strokeWidth={1.5} /><h3>{title}</h3><div className="twb-muted">{children}</div>{action && <div className="twb-empty-actions">{action}</div>}</div> }
export function Metric({ label, value, note, onClick, disabled = false, tone = 'gray' }: { label: string; value: React.ReactNode; note: string; onClick?: () => void; disabled?: boolean; tone?: Tone }) { const content = <><span>{label}</span><strong>{value}</strong><p>{note}{onClick && <ArrowRight size={13} />}</p></>; const className = `twb-metric twb-metric-${tone}`; if (onClick) return <button className={`${className} twb-metric-button`} onClick={onClick}>{content}</button>; return <div className={disabled ? `${className} twb-metric-disabled` : className} aria-disabled={disabled || undefined}>{content}</div> }
export function Loading({ label = '正在加载…' }: { label?: string }) { return <div className="twb-inline-loading" role="status"><RefreshCw size={16} className="twb-spin" />{label}</div> }
export function Source({ value }: { value: string }) { return value ? <span className="twb-source" title={value}>来源 · {value}</span> : <span className="twb-muted">未记录来源</span> }
export function SelectAll({ checked, partial, onChange, disabled = false }: { checked: boolean; partial: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) { const ref = useRef<HTMLInputElement>(null); useEffect(() => { if (ref.current) ref.current.indeterminate = partial }, [partial]); return <input ref={ref} type="checkbox" aria-label="选择全部当前可见执行项" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /> }
export function Filters({ filter, onChange, modules, statuses, priorities, placeholder = '搜索名称或编号', statusLabel = '状态', extra }: { filter: ViewFilter; onChange: (patch: Partial<ViewFilter>) => void; modules: string[]; statuses?: { value: string; label: string }[]; priorities?: (string | { value: string; label: string })[]; placeholder?: string; statusLabel?: string; extra?: React.ReactNode }) {
  return <div className="twb-asset-filters"><label className="twb-search"><Search size={15} /><input aria-label="搜索内容" value={filter.query} placeholder={placeholder} onChange={event => onChange({ query: event.target.value })} /></label><select aria-label="按模块筛选" value={filter.module} onChange={event => onChange({ module: event.target.value })}><option value="">全部模块</option>{modules.map(value => <option key={value}>{value}</option>)}</select>{statuses && <select aria-label={`按${statusLabel}筛选`} value={filter.status} onChange={event => onChange({ status: event.target.value })}><option value="">全部{statusLabel}</option>{statuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>}{priorities && <select aria-label="按风险或优先级筛选" value={filter.priority} onChange={event => onChange({ priority: event.target.value })}><option value="">全部等级</option>{priorities.map(item => { const option = typeof item === 'string' ? { value: item, label: item } : item; return <option key={option.value} value={option.value}>{option.label}</option> })}</select>}{extra}</div>
}
/** 只有一页数据时不渲染分页：页码、上一页、下一页对所有条目都不可用，只是占一行。 */
export function Pagination({ offset, count, total, limit = 20, onChange, busy = false }: { offset: number; count: number; total: number; limit?: number; onChange: (offset: number) => void; busy?: boolean }) { if (!total || total <= limit) return null; return <div className="twb-pagination"><span>{total ? `${offset + 1}–${offset + count} / ${total}` : '0 项'}</span><div><button disabled={busy || offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>上一页</button><button disabled={busy || offset + count >= total} onClick={() => onChange(offset + limit)}>下一页</button></div></div> }
export function distinct(values: readonly string[]): string[] { return [...new Set(values.filter(Boolean))].sort() }
/** 下钻高亮持续时长：2 秒足够看清目标，又不让列表长时间停留在一行被选中的错觉。 */
export const ANCHOR_HIGHLIGHT_MS = 2000
/** 搜索词与记录稳定 ID 完全相等时才视为下钻锚点；模糊搜索不参与定位。 */
export function isAnchorTarget(query: string, id: string): boolean { return !!id && query.trim() === id }
/** 驾驶舱下钻：把锚点行滚到视口中央、短暂高亮并接管焦点；返回列表容器 ref。 */
export function useAnchorReveal<T extends HTMLElement>(anchorId: string, ready: boolean) {
  const container = useRef<T>(null)
  useEffect(() => {
    const id = anchorId.trim()
    if (!ready || !id) return
    const target = Array.from(container.current?.querySelectorAll<HTMLElement>('[data-anchor-id]') || []).find(node => isAnchorTarget(anchorId, node.dataset.anchorId || ''))
    if (!target) return
    const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
    // 焦点跟到目标行：读屏会朗读行标题，键盘用户不必再从列表头开始找。
    if (target instanceof HTMLDetailsElement) {
      target.open = true
      target.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true })
    } else {
      target.focus?.({ preventScroll: true })
    }
    target.classList.add('twb-anchor')
    const timer = window.setTimeout(() => target.classList.remove('twb-anchor'), ANCHOR_HIGHLIGHT_MS)
    return () => { window.clearTimeout(timer); target.classList.remove('twb-anchor') }
  }, [anchorId, ready])
  return container
}
/** 自绘弹窗的键盘闭环：挂载时把焦点移进弹窗（否则 Esc 事件根本到不了弹窗），卸载时还原到触发按钮。 */
export function dialogFocusable(element: HTMLElement): HTMLElement[] {
  return Array.from(element.querySelectorAll<HTMLElement>(
    'button, select, input, textarea, a[href], summary, [tabindex], [contenteditable="true"]'
  )).filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[hidden], [inert]') &&
    node.getClientRects().length > 0 && node.ownerDocument.defaultView?.getComputedStyle(node).visibility === 'visible')
    .sort((a, b) => (a.tabIndex || Number.MAX_SAFE_INTEGER) - (b.tabIndex || Number.MAX_SAFE_INTEGER))
}

export function useDialogFocus<T extends HTMLElement>(active = true) {
  const element = useRef<T>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const previousActive = useRef(false)
  if (active && !previousActive.current && typeof document !== 'undefined') returnTo.current = document.activeElement as HTMLElement | null
  previousActive.current = active
  useEffect(() => {
    if (!active) return
    const target = element.current
    if (!target) return
    const controls = dialogFocusable(target)
    const initial = controls.find(node => node.hasAttribute('data-dialog-initial-focus'))
      ?? controls.find(node => node.matches('input,textarea,select')) ?? controls[0]
    if (initial) initial.focus({ preventScroll: true })
    else { target.tabIndex = -1; target.focus({ preventScroll: true }) }
    const trigger = returnTo.current
    return () => { if (trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true }) }
  }, [active])
  return element
}

export function trapDialogTab(element: HTMLElement, event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>): void {
  if (event.key !== 'Tab') return
  const controls = dialogFocusable(element)
  const first = controls[0], last = controls[controls.length - 1]
  if (!first || !last) { event.preventDefault(); element.tabIndex = -1; element.focus(); return }
  const focused = element.ownerDocument.activeElement
  if (!controls.includes(focused as HTMLElement) || (event.shiftKey ? focused === first : focused === last)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus({ preventScroll: true })
  }
}

export function useDraftClose(
  onClose: () => void,
  busy: boolean,
  options?: { dirty?: boolean; active?: boolean },
) {
  const changed = useRef(false)
  const [confirming, setConfirming] = useState(false)
  const continueRef = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const wasConfirming = useRef(false)
  const active = options?.active ?? true

  useEffect(() => {
    if (!active) {
      previousFocus.current = null
      wasConfirming.current = false
      setConfirming(false)
    }
  }, [active])

  useEffect(() => {
    if (confirming) {
      wasConfirming.current = true
      continueRef.current?.focus({ preventScroll: true })
      return
    }
    if (wasConfirming.current) {
      wasConfirming.current = false
      const target = previousFocus.current
      previousFocus.current = null
      if (target && target !== document.body && target.isConnected && !target.matches(':disabled')) {
        target.focus({ preventScroll: true })
      }
    }
  }, [confirming])

  const markChanged = () => { changed.current = true }
  const cancelConfirm = () => { setConfirming(false) }
  const discard = () => {
    if (busy) return
    previousFocus.current = null
    wasConfirming.current = false
    changed.current = false
    setConfirming(false)
    onClose()
  }
  const close = () => {
    if (busy) return
    if (confirming) {
      cancelConfirm()
      return
    }
    const isDirty = options?.dirty !== undefined ? options.dirty : changed.current
    if (isDirty) {
      previousFocus.current = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
      setConfirming(true)
      return
    }
    changed.current = false
    onClose()
  }
  const confirmPrompt = confirming ? (
    <div className="twb-alert" role="alert">
      <span>有未保存的修改。</span>
      <div className="twb-inline-actions">
        <button type="button" ref={continueRef} onClick={cancelConfirm}>继续编辑</button>
        <button type="button" className="twb-danger" disabled={busy} onClick={discard}>放弃修改</button>
      </div>
    </div>
  ) : null
  return { markChanged, close, confirming, cancelConfirm, discard, confirmPrompt }
}

/** Escape closes the nearest dialog; Tab cycles through its visible enabled controls. */
export function dialogKeys(element: React.RefObject<HTMLElement | null>, onClose: () => void) {
  return (event: React.KeyboardEvent) => {
    const target = element.current
    if (!target || event.defaultPrevented || (event.target instanceof Element && event.target.closest('[role="dialog"]') !== target)) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return }
    trapDialogTab(target, event)
  }
}

export function WorkReasonDialog({ className, titleId, title, reason, saving, blocked, error, placeholder, children, onReason, onClose, onSubmit, onClearError }: {
  className: string; titleId: string; title: string; reason: string; saving: boolean; blocked?: boolean; error?: string; placeholder?: string
  children?: React.ReactNode; onReason: (text: string) => void; onClose: () => void
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; onClearError?: () => void
}) {
  const dialog = useDialogFocus<HTMLFormElement>()
  const close = () => { if (!saving) onClose() }
  return <div className="twb-work-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <form className={'twb-work-dialog ' + className} ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={onSubmit} onKeyDown={dialogKeys(dialog, close)}>
      <header><div><h2 id={titleId}>{title}</h2><p>状态变更会写入任务历史，不能通过覆盖记录撤销。</p></div><button type="button" aria-label="关闭状态操作" disabled={saving} onClick={close}><X size={17} /></button></header>
      {children}
      <label className="twb-work-form-field"><span>变更原因 <i>必填</i></span><textarea required maxLength={1000} rows={4} data-dialog-initial-focus value={reason} disabled={saving} placeholder={placeholder} onChange={event => onReason(event.target.value)} /></label>
      {error && <div className="twb-alert" role="alert"><strong>状态变更失败</strong><span>{error}</span>{onClearError && <button type="button" onClick={onClearError}>关闭</button>}</div>}
      <footer><button type="button" disabled={saving} onClick={close}>取消</button><button type="submit" className="twb-primary" disabled={saving || blocked || !reason.trim()}>{saving ? '正在保存…' : '确认变更'}</button></footer>
    </form>
  </div>
}
