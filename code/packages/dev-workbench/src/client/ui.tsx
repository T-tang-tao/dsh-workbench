import React, { Component, useEffect, useRef, useState } from 'react'
import { ArrowRight, FileSearch, RefreshCw, Search } from 'lucide-react'
import type { AgentContext, AgentServices } from './agent.js'
import type { SectionId } from './navigation.js'
import type { ViewFilter, WorkbenchState, WorkbenchStore } from './store.js'

// onAgent receives the task draft plus any handoff fields a module owns (preset, mode,
// module scope, existing IDs); the page fills workspace, project and project path.
export interface ModuleProps { store: WorkbenchStore; state: WorkbenchState; navigate: (section: SectionId) => void; onAgent: (context: Pick<AgentContext, 'objective' | 'expected'> & Partial<AgentContext>) => void; services?: AgentServices }
const names: Record<string, string> = { queued: '排队中', starting: '启动中', running: '运行中', stopping: '正在停止', cancelling: '正在取消', 'cleanup-failed': '清理失败 · 可重试停止', cancelled: '已取消', succeeded: '已完成', completed: '已完成', complete: '分析完成', 'pending-agent': '待 Agent 分析', draft: '草稿', reviewed: '已审阅', archived: '已归档', passed: '通过', failed: '失败', error: '错误', interrupted: '已中断', orphaned: '已中断', pass: '通过', warn: '待确认', fail: '未通过', success: '通过', skipped: '跳过' }
export type Tone = 'blue' | 'purple' | 'amber' | 'red' | 'green' | 'gray'
/** Keep one failing module from blanking the shell; reset by remounting on context changes. */
export class ErrorBoundary extends Component<{ title: string; children: React.ReactNode; onClose?: () => void }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error): { error: Error } { return { error } }
  componentDidCatch(error: Error, info: React.ErrorInfo): void { console.error('Workbench module failed', { title: this.props.title, error, componentStack: info.componentStack }) }
  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return <section className="twb-card"><div className="twb-alert" role="alert"><strong>{this.props.title}加载失败</strong><span>{this.state.error.message || String(this.state.error)}</span></div><div className="twb-inline-actions"><button onClick={() => this.setState({ error: undefined })}><RefreshCw size={14} />重试</button>{this.props.onClose && <button onClick={() => { this.setState({ error: undefined }); this.props.onClose?.() }}>关闭</button>}</div></section>
  }
}export function Badge({ tone = 'gray', children, className = '' }: { tone?: Tone; children: React.ReactNode; className?: string }) { return <span className={`twb-badge twb-tone-${tone} ${className}`.trim()}>{children}</span> }
export function statusTone(value: string): Tone {
  const status = value.trim().toLowerCase()
  if (['passed', 'pass', 'success'].includes(status)) return 'green'
  if (['failed', 'fail', 'error', 'cleanup-failed', 'blocked', 'invalid'].includes(status)) return 'red'
  if (['starting', 'running', 'succeeded', 'completed', 'complete', 'reviewed', 'implemented', 'associated'].includes(status)) return 'blue'
  if (['suggested', 'agent', 'scenario'].includes(status)) return 'purple'
  if (['queued', 'draft', 'pending', 'pending-agent', 'pending-review', 'warn', 'warning', 'stopping', 'cancelling', 'interrupted', 'orphaned', 'delayed'].includes(status)) return 'amber'
  return 'gray'
}
export function Status({ value, tone }: { value: string; tone?: Tone }) { return <Badge tone={tone || statusTone(value)}>{names[value.trim().toLowerCase()] || value || '未知'}</Badge> }
export function Flag({ label, ok, pending = false, quality = false }: { label: string; ok: boolean; pending?: boolean; quality?: boolean }) { return <Badge tone={pending ? 'gray' : ok ? quality ? 'green' : 'blue' : 'red'}>{label} · {pending ? '待核验' : ok ? '是' : '否'}</Badge> }
export function priorityTone(value: string): Tone {
  const level = value.trim().toLowerCase()
  if (['p0', 's0', 's1', 'critical', 'blocker', 'high', '高', '严重', '致命', '高风险'].includes(level)) return 'red'
  if (['p1', 's2', 'major', 'medium', '中', '中风险'].includes(level)) return 'amber'
  if (['p2', 'p3', 's3', 's4', 'minor', 'low', '低', '低风险'].includes(level)) return 'blue'
  return 'gray'
}
export function Priority({ value, fallback = '未定级' }: { value: string; fallback?: string }) { return <Badge tone={priorityTone(value)}>{value || fallback}</Badge> }
export function DefectStatus({ value }: { value: string }) {
  const status = value.trim().toLowerCase()
  const tone: Tone = ['open', 'new', 'reopened', 'blocked', '打开', '新建', '重新打开', '阻塞'].includes(status) ? 'red' : ['resolved', 'fixed', 'in-progress', 'investigating', 'pending-regression', '已解决', '已修复', '处理中', '待回归'].includes(status) ? 'amber' : ['closed', 'verified', '已关闭', '已验证'].includes(status) ? 'blue' : 'gray'
  return <Badge tone={tone}>{value || '未登记状态'}</Badge>
}
export function Method({ value }: { value: string }) {
  const method = value.trim().toUpperCase()
  const tone: Tone = ['GET', 'HEAD'].includes(method) ? 'blue' : method === 'POST' ? 'purple' : ['PUT', 'PATCH'].includes(method) ? 'amber' : method === 'DELETE' ? 'red' : 'gray'
  return <Badge tone={tone} className="twb-method">{value || '未知方法'}</Badge>
}
export function Field({ title, children }: { title: string; children: React.ReactNode }) { return <label className="twb-field"><span>{title}</span>{children}</label> }
export function IdListField({ title, values, onChange }: { title: string; values: string[]; onChange: (values: string[]) => void }) {
  const [text, setText] = useState(values.join(', ')); const identity = values.join('\u0000')
  useEffect(() => { setText(values.join(', ')) }, [identity])
  const commit = () => { const next = [...new Set(text.split(/[,，\s]+/).filter(Boolean))]; setText(next.join(', ')); if (next.join('\u0000') !== identity) onChange(next) }
  return <Field title={title}><input value={text} placeholder="多个 ID 用逗号或空格分隔" onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} /></Field>
}
export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) { return <div className="twb-empty"><FileSearch size={27} strokeWidth={1.5} /><h3>{title}</h3><div className="twb-muted">{children}</div>{action && <div className="twb-empty-actions">{action}</div>}</div> }
export function Metric({ label, value, note, onClick, disabled = false, tone = 'gray' }: { label: string; value: React.ReactNode; note: string; onClick?: () => void; disabled?: boolean; tone?: Tone }) { const content = <><span>{label}</span><strong>{value}</strong><p>{note}{onClick && <ArrowRight size={13} />}</p></>; const className = `twb-metric twb-metric-${tone}`; if (onClick) return <button className={`${className} twb-metric-button`} onClick={onClick}>{content}</button>; return <div className={disabled ? `${className} twb-metric-disabled` : className} aria-disabled={disabled || undefined}>{content}</div> }
export function Loading({ label = '正在读取资产快照…' }: { label?: string }) { return <div className="twb-inline-loading" role="status"><RefreshCw size={16} className="twb-spin" />{label}</div> }
export function Source({ value }: { value: string }) { return value ? <span className="twb-source" title={value}>来源 · {value}</span> : <span className="twb-muted">来源未登记</span> }
export function SelectAll({ checked, partial, onChange, disabled = false }: { checked: boolean; partial: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) { const ref = useRef<HTMLInputElement>(null); useEffect(() => { if (ref.current) ref.current.indeterminate = partial }, [partial]); return <input ref={ref} type="checkbox" aria-label="选择全部当前可见执行项" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /> }
export function Filters({ filter, onChange, modules, statuses, priorities, placeholder = '搜索名称或稳定 ID' }: { filter: ViewFilter; onChange: (patch: Partial<ViewFilter>) => void; modules: string[]; statuses?: { value: string; label: string }[]; priorities?: string[]; placeholder?: string }) {
  return <div className="twb-asset-filters"><label className="twb-search"><Search size={15} /><input aria-label="搜索资产" value={filter.query} placeholder={placeholder} onChange={event => onChange({ query: event.target.value })} /></label><select aria-label="按模块筛选" value={filter.module} onChange={event => onChange({ module: event.target.value })}><option value="">全部模块</option>{modules.map(value => <option key={value}>{value}</option>)}</select>{statuses && <select aria-label="按状态筛选" value={filter.status} onChange={event => onChange({ status: event.target.value })}><option value="">全部状态</option>{statuses.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>}{priorities && <select aria-label="按风险或优先级筛选" value={filter.priority} onChange={event => onChange({ priority: event.target.value })}><option value="">全部等级</option>{priorities.map(value => <option key={value}>{value}</option>)}</select>}</div>
}
export function Pagination({ offset, count, total, limit = 20, onChange, busy = false }: { offset: number; count: number; total: number; limit?: number; onChange: (offset: number) => void; busy?: boolean }) { return <div className="twb-pagination"><span>{total ? `${offset + 1}–${offset + count} / ${total}` : '0 项'}</span><div><button disabled={busy || offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>上一页</button><button disabled={busy || offset + count >= total} onClick={() => onChange(offset + limit)}>下一页</button></div></div> }
export function distinct(values: readonly string[]): string[] { return [...new Set(values.filter(Boolean))].sort() }
