import React from 'react'
import { Info, RefreshCw, TriangleAlert } from 'lucide-react'
import { statusClass } from '../../../superagent/client/labels.js'
import { Badge, Empty, Loading, type Tone } from '../../ui.js'
import type { ProjectHealthLevel } from './agentCenterView.js'

/**
 * Agent Center 共用展示件与词表。
 *
 * 只做「同一状态在整页用同一句话/同一个色调」这一件事：
 * - 状态色仍由 labels.statusClass 决定，中文文案由本地词表给出，未收录的枚举原样显示；
 * - 空态、错误条、只读提示都走同一套组件，页面不再各写一版；
 * - 不引入新令牌、不做数据请求。
 */

/* ---------- 本地词表（不重复 SuperAgent 看板组件，仅补页面需要的枚举） ---------- */

export const REPORT_STATE_LABEL: Record<string, string> = { progress: '进展', ready: '待验收', blocked: '受阻', failed: '失败', dropped: '放弃' }
export const APPROVAL_STATUS_LABEL: Record<string, string> = { pending: '待处理', approved: '已批准', rejected: '已拒绝', expired: '已过期' }
export const ASSIGNMENT_STATUS_LABEL: Record<string, string> = { PENDING: '待执行', DISPATCHING: '派发中', RUNNING: '执行中', ENDED: '已结束' }
export const ASSIGNMENT_END_LABEL: Record<string, string> = { COMPLETED: '正常完成', FAILED: '失败结束', INTERRUPTED: '被中断', CANCELLED: '已取消', TIMEOUT: '超时' }
export const SESSION_STATUS_LABEL: Record<string, string> = { STARTING: '启动中', RUNNING: '运行中', SUCCEEDED: '已成功', FAILED: '失败', INTERRUPTED: '已中断', CANCELLED: '已取消', TIMED_OUT: '已超时' }
export const EVAL_GATE_LABEL: Record<string, string> = { PASS: '通过', FAIL: '未通过', INCOMPLETE: '不完整' }
export const DIAGNOSTIC_LABEL: Record<string, string> = { info: '提示', warning: '警告', error: '错误' }
export const REVIEW_TARGET_TEXT: Record<string, string> = { requirement: '需求审核', code: '代码审核', integration: '集成审核' }
export const REVIEW_SEVERITY_LABEL: Record<string, string> = { BLOCKER: '阻断', CRITICAL: '严重', MAJOR: '主要', MINOR: '次要', INFO: '提示' }
export const REVIEW_CATEGORY_LABEL: Record<string, string> = { FUNCTIONAL: '功能', ARCHITECTURE: '架构', QUALITY: '质量', SECURITY: '安全', TEST: '测试', MAINTAINABILITY: '可维护' }
export const COVERAGE_STATUS_LABEL: Record<string, string> = { covered: '已覆盖', partial: '部分覆盖', uncovered: '未覆盖' }
export const ACCEPTANCE_STATUS_LABEL: Record<string, string> = { pending: '待验证', met: '已满足', unmet: '未满足' }
export const AUTONOMY_LABEL: Record<string, string> = { manual: '手动推进', confirm: '确认后推进', auto: '自动推进' }
export const RESOURCE_MODE_LABEL: Record<string, string> = { worktree: '工作树隔离', directory: '目录隔离', 'shared-readonly': '共享只读' }
export const RESOURCE_STATUS_LABEL: Record<string, string> = { leased: '持有中', released: '已释放', failed: '失败' }
export const EVENT_KIND_LABEL: Record<string, string> = { message: '消息', report: '汇报', delegation: '委派', approval: '审批' }

/** 未收录的枚举值原样显示，避免把 Host 新状态吞成「未知」。 */
export function label(map: Record<string, string>, key: string | undefined, fallback = '未记录'): string {
  if (!key) return fallback
  return map[key] ?? key
}

/* ---------- 色调 ---------- */

/** labels.statusClass → ui.tsx 的 Tone；全页同一条映射。 */
export function toneOf(status: string | undefined): Tone {
  if (status === 'SUCCEEDED' || status === 'succeeded') return 'blue'
  if (['CANCELLED','cancelled','canceled'].includes(status ?? '')) return 'gray'
  if (['BLOCKED','blocked'].includes(status ?? '')) return 'red'
  const tone = statusClass(status ?? '')
  if (tone === 'ok') return 'green'
  if (tone === 'bad') return 'red'
  if (tone === 'warn') return 'amber'
  if (tone === 'active') return 'blue'
  return 'gray'
}

export const HEALTH_LABEL: Record<ProjectHealthLevel, string> = { ok: '正常', attention: '需关注', bad: '异常', unknown: '状态未知' }
const HEALTH_TONE: Record<ProjectHealthLevel, Tone> = { ok: 'green', attention: 'amber', bad: 'red', unknown: 'gray' }

export function HealthTag({ level }: { level: ProjectHealthLevel }): React.ReactElement {
  return <Badge tone={HEALTH_TONE[level]}>{HEALTH_LABEL[level]}</Badge>
}

export function StatusTag({ status, text }: { status: string | undefined; text: string }): React.ReactElement {
  return <Badge tone={text ? toneOf(status) : 'gray'}>{text || '状态待核实'}</Badge>
}

/** 项目根目录只展示末尾两段，完整路径放 title；空值不伪造。 */
export function shortRoot(root: string | undefined): string {
  const raw = (root || '').trim()
  if (!raw) return '未记录根目录'
  const parts = raw.split(/[\\/]+/).filter(Boolean)
  if (parts.length <= 2) return raw
  return `…/${parts.slice(-2).join('/')}`
}

/* ---------- 错误 / 提示条 ---------- */

export function Banner({ tone, title, detail, retry, onRetry, onDismiss, busy }: {
  tone: 'error' | 'warning' | 'info'
  title: string
  detail?: string
  retry?: string
  onRetry?: () => void
  onDismiss?: () => void
  busy?: boolean
}): React.ReactElement {
  return <div className={`twb-ac-banner twb-ac-banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
    {tone === 'error' ? <TriangleAlert size={15} aria-hidden="true" /> : <Info size={15} aria-hidden="true" />}
    <div className="twb-ac-banner-text">
      <strong>{title}</strong>
      {detail && <p>{detail}</p>}
    </div>
    <div className="twb-ac-banner-actions">
      {onRetry && <button type="button" disabled={busy} aria-busy={busy || undefined} onClick={onRetry}><RefreshCw size={13} className={busy ? 'twb-spin' : ''} />{busy ? '正在重试…' : (retry ?? '重试')}</button>}
      {onDismiss && <button type="button" onClick={onDismiss}>关闭</button>}
    </div>
  </div>
}

/* ---------- 小结构件 ---------- */

export function Progress({ passed, total, percent }: { passed: number; total: number; percent: number }): React.ReactElement {
  const safePercent = Math.min(100, Math.max(0, percent))
  return <div className="twb-ac-progress">
    <div className="twb-ac-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={Math.max(total, 0)} aria-valuenow={Math.min(passed, Math.max(total, 0))} aria-label={`阶段进度 ${passed}/${total}`}>
      <span style={{ width: `${safePercent}%` }} />
    </div>
    <span className="twb-ac-progress-text">阶段 {passed}/{total} · {safePercent}%</span>
  </div>
}

export function Facts({ items }: { items: { label: string; value: React.ReactNode }[] }): React.ReactElement {
  return <dl className="twb-ac-facts">
    {items.map((item, index) => <div key={`${item.label}:${index}`}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
  </dl>
}

export function Block({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return <section className="twb-ac-block" aria-label={title}>
    <div className="twb-ac-block-head"><h3>{title}</h3>{actions && <div className="twb-ac-inline">{actions}</div>}</div>
    {children}
  </section>
}

export function EmptyBlock({ title, detail, action }: { title: string; detail?: string; action?: React.ReactNode }): React.ReactElement {
  return <Empty title={title} action={action}>{detail && <p>{detail}</p>}</Empty>
}

export function LoadingBlock({ text }: { text: string }): React.ReactElement {
  return <div className="twb-ac-loading"><Loading label={text} /></div>
}
