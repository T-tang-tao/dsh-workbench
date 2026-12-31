import type { NextActionKind, StageName, TaskWorkflow, TicketStatus, WaitingOn } from '../shared/api.ts'
import {
  LINK_KIND_LABELS,
  TASK_KIND_LABELS,
  TICKET_STAGE_LABELS,
  TICKET_STATUS_LABELS,
  TICKET_WAITING_LABELS,
} from '../../shared/task-labels.js'

/** 六阶段固定顺序：新建任务、阶段轨道与详情页共用同一份。 */
export const STAGE_ORDER: StageName[] = ['analysis', 'requirements', 'design', 'development', 'testing', 'delivery']

/** 阶段名与 host 阶段枚举一一对应；design 统一叫「方案」，与 host 阶段名一致。 */
export const STAGE_LABEL: Record<StageName, string> = TICKET_STAGE_LABELS

export const STATUS_LABEL: Record<TicketStatus, string> = TICKET_STATUS_LABELS

/** 派生等待对象：看板只说「在等谁、要什么」，不重复状态码。 */
export const WAITING_ON_LABEL: Record<WaitingOn, string> = TICKET_WAITING_LABELS

export const NODE_STATUS_LABEL: Record<string, string> = {
  PASSED: '已完成', IN_PROGRESS: '执行中', RUNNING: '执行中', READY: '待执行', BLOCKED: '阻塞',
  FAILED: '失败', PENDING: '未开始', IMPORTED: '历史导入', REVIEW: '待验收', CANCELLED: '已取消',
  PAUSED: '已暂停', IDLE: '待命',
}

export const KIND_LABEL: Record<string, string> = LINK_KIND_LABELS

/**
 * 任务类型（kind）的词表：草稿卡、任务卡、类型选择共用。
 * 入口卡新增 kind 时先在这里补词，避免界面出现英文原值。
 */
export const TASK_KIND_LABEL: Record<string, string> = TASK_KIND_LABELS

export const REPORT_LABEL: Record<string, string> = {
  progress: '进展', ready: '待验收', blocked: '受阻', failed: '失败', dropped: '放弃',
}

/** 计划步骤状态：与 host planStatusSchema 一一对应。 */
export const PLAN_STATUS_LABEL: Record<string, string> = {
  PENDING: '未开始', RUNNING: '执行中', PASSED: '已通过', FAILED: '未通过', SKIPPED: '已跳过', CANCELLED: '已取消',
}

/** 计划步骤角色：执行步骤产出成果，审核步骤只读并给出结论。 */
export const PLAN_ROLE_LABEL: Record<string, string> = {
  execute: '执行', review: '审核', test: '测试', deliver: '交付',
}

/** 审核结果：三态与 host reviewResultSchema 一致，不改写业务含义。 */
export const REVIEW_RESULT_LABEL: Record<string, string> = {
  PASS: '通过', NEEDS_FIX: '需修复', BLOCKED: '阻塞',
}

/** 主按钮先说清动作结果：启动审核、阶段验收与最终验收不是同一件事。 */
export function ctaLabelForKind(kind: NextActionKind, fallback = '继续'): string {
  switch (kind) {
    case 'start-review': return '启动独立审核'
    case 'review': return '查看阶段验收'
    case 'approve': return '最终验收'
    case 'retry': return '重试'
    case 'provide-context': return '补充上下文'
    default: return fallback
  }
}

/** 审核对象：需求审核、代码审核与交付前汇总审核（AC 覆盖矩阵）。 */
export const REVIEW_TARGET_LABEL: Record<string, string> = {
  requirement: '需求审核', code: '代码审核', integration: '集成审核',
}

/** AC 覆盖矩阵的单条状态。 */
export const COVERAGE_LABEL: Record<string, string> = {
  covered: '已覆盖', partial: '部分覆盖', uncovered: '未覆盖',
}

export const SEVERITY_LABEL: Record<string, string> = {
  BLOCKER: '阻断', CRITICAL: '严重', MAJOR: '主要', MINOR: '次要', INFO: '提示',
}

export const RISK_SEVERITY_LABEL: Record<string, string> = {
  low: '低', medium: '中', high: '高',
}

export const RISK_ACTION_LABEL: Record<string, string> = {
  accept: '接受', reject: '拒绝', 'escalate-unresolved': '转阻塞（unresolved）',
}

export const CATEGORY_LABEL: Record<string, string> = {
  FUNCTIONAL: '功能', ARCHITECTURE: '架构', QUALITY: '质量', SECURITY: '安全', TEST: '测试', MAINTAINABILITY: '可维护',
}

const OK_STATUS = ['COMPLETED', 'PASS', 'PASSED', 'SUCCEEDED', 'approved', 'complete']
const BAD_STATUS = ['FAILED', 'FAIL', 'CANCELLED', 'TIMED_OUT', 'rejected', 'expired', 'missing']
const WARN_STATUS = ['BLOCKED', 'REVIEW', 'NEEDS_REVIEW', 'INCOMPLETE', 'pending', 'IMPORTED', 'stale']
const ACTIVE_STATUS = ['IN_PROGRESS', 'RUNNING', 'ASSIGNED', 'DISPATCHING']

/** 唯一的状态色映射：卡片、胶囊、节点、事件都走这一份。 */
export function statusClass(status: string): string {
  if (OK_STATUS.includes(status)) return 'ok'
  if (BAD_STATUS.includes(status)) return 'bad'
  if (WARN_STATUS.includes(status)) return 'warn'
  if (ACTIVE_STATUS.includes(status)) return 'active'
  return 'muted'
}

function format(value: string | undefined, options: Intl.DateTimeFormatOptions): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false, ...options })
}

/** 详情、抽屉与事件用完整日期时间。 */
export function time(value?: string): string {
  return format(value, {})
}

/** 看板内的时间统一只留时分秒，避免同一行里出现两种日期格式。 */
export function clock(value?: string): string {
  return format(value, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** 旧的失败原因带着 `Error: ` 前缀（历史票据里已落库）；展示前统一去掉，避免把运行时噪音给用户。 */
export function failureText(value?: string): string { return (value || '').trim().replace(/(^|：)\s*Error:\s*/gi, '$1') }

export function duration(value?: number): string {
  if (!value || value < 1000) return '—'
  const seconds = Math.round(value / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes}m` : `${Math.round(minutes / 60)}h`
}

/**
 * 任务卡只给相对时间：列表里不需要精确到秒，用户只需要判断「这条是不是刚动过」。
 * 超过一天回落到「MM-DD」，与看板其它时间格式保持同一粒度。
 */
export function relativeTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const diff = Date.now() - date.getTime()
  if (diff < 0) return format(value, { month: '2-digit', day: '2-digit' })
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return format(value, { month: '2-digit', day: '2-digit' })
}

const STATUS_PHRASE: Record<TicketStatus, (stage: string, attempt: number) => string> = {
  CREATED: () => '主控 Agent 已登记任务，等待拆解',
  PLANNING: stage => `主控 Agent 正在拆解目标，接下来是${stage}`,
  READY: stage => `等待启动${stage}阶段`,
  ASSIGNED: stage => `已分派执行 Agent，正在准备${stage}阶段`,
  IN_PROGRESS: stage => `执行 Agent 正在推进${stage}阶段`,
  BLOCKED: stage => `${stage}阶段被阻塞，需要你处理`,
  PAUSED: stage => `${stage}阶段已暂停，等你恢复`,
  REVIEW: stage => `${stage}阶段已交付，等你验收`,
  COMPLETED: () => '任务已完成，没有待办',
  FAILED: stage => `${stage}阶段执行失败，等待重试或终止`,
  CANCELLED: () => '任务已取消',
}

/**
 * 中栏第一行的第三人称状态句：回答「现在谁在做什么、卡在哪」，
 * 不让用户从状态码和颜色里自己推。
 */
export function statusPhrase(status: TicketStatus, stageLabel: string, attempt: number): string {
  return STATUS_PHRASE[status]?.(stageLabel, attempt) ?? '状态待核实，请刷新任务记录。'
}

/**
 * 任务类型不是独立字段：由 Ticket.kind 与当前阶段共同表达。
 * 「问题转需求」「需求审核」「开发」「测试」都由这一处派生，列表和详情共用。
 */
export function taskStatusPhrase(task: TaskWorkflow): string {
  const { status, activeAssignmentId, attempt } = task.ticket
  const active = activeAssignmentId && task.nodes
    .flatMap(node => node.attempts ?? []).find(item => item.assignmentId === activeAssignmentId)
  if (status === 'IN_PROGRESS' && active && active.role === 'review'
    && (active.status === 'RUNNING' || active.status === 'DISPATCHING')) {
    return (active.roleLabel || '独立审核') + '正在进行'
  }
  if (status === 'IN_PROGRESS' && task.ticket.activeStepId) {
    const title = task.ticket.plan?.find(step => step.id === task.ticket.activeStepId && step.status === 'RUNNING')?.title
    if (title) return '正在执行：' + title
  }
  if (status === 'REVIEW' && task.nextAction?.kind === 'continue') return '当前步骤已完成，等待继续'
  return statusPhrase(status, task.currentStageLabel, attempt)
}

export function taskTypeLabel(task: TaskWorkflow): string {
  const { kind, status, stage } = task.ticket
  if (kind === 'bug') return '缺陷修复'
  if (kind === 'refactor') return stage === 'design' ? '重构方案' : stage === 'testing' ? '重构回归' : '重构'
  if (kind === 'document') return stage === 'requirements' ? '文档编写' : stage === 'delivery' ? '文档交付' : '文档修改'
  if (kind === 'research') return stage === 'requirements' ? '调研报告' : '技术调研'
  if (kind === 'config') return stage === 'development' ? '配置调整' : stage === 'testing' ? '配置验证' : '配置分析'
  // 工作入口带来的轻量类型：名称直接说清这类工作，不再套「开发/测试」的泛称。
  // 放在 REVIEW 之前：验收只是状态，不该把任务类型改写成「分析验收」。
  if (kind === 'change') return '变更分析'
  if (kind === 'test-design') return '测试设计'
  if (kind === 'test-run') return '测试执行'
  if (kind === 'automation') return stage === 'testing' ? '自动化验证' : '自动化开发'
  if (kind === 'ui-design') return 'UI 设计'
  if (status === 'REVIEW') {
    if (stage === 'requirements') return '需求审核'
    if (stage === 'design') return '方案审核'
    if (stage === 'testing') return '测试验收'
    if (stage === 'delivery') return '交付验收'
    if (stage === 'development') return '开发验收'
    return '分析验收'
  }
  if (stage === 'analysis') return kind === 'analysis' ? '问题转需求' : '需求分析'
  if (stage === 'requirements') return '需求编写'
  if (stage === 'design') return '方案设计'
  if (stage === 'development') return '开发'
  if (stage === 'testing') return '测试'
  return '交付'
}

/** 一张卡只回答一件事：现在该做什么、做完会发生什么。 */
export function advanceHint(task: TaskWorkflow): string {
  const status = task.ticket.status
  if (status === 'CREATED' || status === 'PLANNING') return '主控 Agent 正在拆解目标并排出阶段，先不用操作。'
  if (status === 'READY') return '点上面的主按钮，把当前阶段交给执行 Agent；不需要你先写方案。'
  if (status === 'ASSIGNED') return '执行 Agent 已分派，正在准备会话；稍等几秒会自动开始。'
  if (status === 'IN_PROGRESS') return '执行 Agent 正在推进当前阶段。完成后会停下来等你验收，不会直接算任务完成。'
  if (status === 'REVIEW') return '先核对交付物和验收标准。通过后进入下一阶段；不通过会退回执行，任务单不变。'
  if (status === 'BLOCKED') return '先处理阻塞原因或补充上下文，再重试。重试只新建执行会话，不会新建业务任务。'
  if (status === 'PAUSED') return '任务已暂停。恢复后从当前阶段继续，不会重头再来。'
  if (status === 'FAILED') return '执行失败。可以重试当前阶段，或终止任务并保留执行记录。'
  if (status === 'COMPLETED') return '任务已验收完成。可以打开完整记录查看每次执行会话的成果与证据。'
  if (status === 'CANCELLED') return '任务已取消，执行记录仍保留可查。'
  return '当前状态尚未确认，请刷新任务记录。'
}
