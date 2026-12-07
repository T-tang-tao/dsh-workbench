import type { StageName, TicketStatus, WaitingOn } from '../superagent/shared/api.js'

/** 全站唯一的工单/阶段/需求状态中文词表；页面只引用这里，不再各自写一份。 */
export const TICKET_STAGE_LABELS: Record<StageName, string> = {
  analysis: '分析',
  requirements: '需求',
  design: '方案',
  development: '开发',
  testing: '测试',
  delivery: '交付',
}

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  CREATED: '已创建',
  PLANNING: '规划中',
  READY: '待执行',
  ASSIGNED: '已分配',
  IN_PROGRESS: '执行中',
  BLOCKED: '阻塞',
  PAUSED: '已暂停',
  REVIEW: '待验收',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已取消',
}

export const TICKET_WAITING_LABELS: Record<WaitingOn, string> = {
  start: '等你启动',
  queue: '排队等待执行槽位',
  worker: '执行中',
  approval: '等审批',
  review: '等你验收',
  human: '等你处理',
  none: '—',
}

/** 关联/来源对象的短名；任务类型见 TASK_KIND_LABELS。 */
export const LINK_KIND_LABELS: Record<string, string> = {
  requirement: '需求',
  proposal: '方案',
  feedback: '反馈',
  defect: '缺陷',
  document: '文档',
  ticket: '任务',
  text: '文本',
  run: '运行',
  work: '工作任务',
}

export const TASK_KIND_LABELS: Record<string, string> = {
  'technical-audit': '只读技术审计',
  requirement: '需求任务',
  bug: '缺陷修复',
  defect: '缺陷修复',
  analysis: '问题分析',
  development: '开发任务',
  refactor: '重构',
  document: '文档',
  research: '调研',
  config: '配置',
  change: '变更分析',
  'test-design': '测试设计',
  'test-run': '测试执行',
  automation: '自动化测试',
  feature: '完整功能研发',
  'ui-design': 'UI 设计',
  run: '运行',
  ticket: '任务',
  text: '文本',
}

/** 需求台账的生命周期状态；与 requirements.yaml 的 status 一一对应。 */
export const REQUIREMENT_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  active: '基线',
  pending: '待定',
  blocked: '阻塞',
  deferred: '暂缓',
  archived: '已归档',
  canceled: '已取消',
}

export const REQUIREMENT_RISK_LABELS: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  critical: '严重',
}

export const DEFECT_STATUS_LABELS: Record<string, string> = {
  new: '新登记',
  open: '待修复',
  fixed: '已修复，待回归',
  resolved: '已解决（历史兼容）',
  verified: '回归通过',
  closed: '已关闭',
  reopened: '重新打开',
  blocked: '阻塞',
}

export const PROPOSAL_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  accepted: '已采纳',
  implemented: '已实施',
  rejected: '已否决',
}

export const FEEDBACK_STATUS_LABELS: Record<string, string> = {
  open: '待处理',
  converted: '已转需求',
  closed: '已关闭',
}

export function ticketStageLabel(value: string | undefined): string {
  const key = (value ?? '').trim() as StageName
  return TICKET_STAGE_LABELS[key] ?? (value || '—')
}

export function ticketStatusLabel(value: string | undefined): string {
  const key = (value ?? '').trim() as TicketStatus
  return TICKET_STATUS_LABELS[key] ?? (value || '—')
}

export function ticketWaitingLabel(value: string | undefined): string {
  const key = (value ?? '').trim() as WaitingOn
  return TICKET_WAITING_LABELS[key] ?? (value || '—')
}

export function ticketKindLabel(value: string | undefined): string {
  const key = (value ?? '').trim()
  return LINK_KIND_LABELS[key] ?? (value || '—')
}

export function taskKindLabel(value: string | undefined): string {
  const key = (value ?? '').trim()
  return TASK_KIND_LABELS[key] ?? (value || '—')
}

export function requirementStatusLabel(value: string | undefined): string {
  const key = (value ?? '').trim().toLowerCase()
  return REQUIREMENT_STATUS_LABELS[key] ?? (value || '—')
}

export function requirementRiskLabel(value: string | undefined): string {
  const key = (value ?? '').trim().toLowerCase()
  return REQUIREMENT_RISK_LABELS[key] ?? (value || '—')
}

function labelOf(map: Record<string, string>, value: string | undefined): string {
  const key = (value ?? '').trim().toLowerCase()
  return map[key] ?? (value || '—')
}

export function defectStatusLabel(value: string | undefined): string {
  return labelOf(DEFECT_STATUS_LABELS, value)
}

export function proposalStatusLabel(value: string | undefined): string {
  return labelOf(PROPOSAL_STATUS_LABELS, value)
}

export function feedbackStatusLabel(value: string | undefined): string {
  return labelOf(FEEDBACK_STATUS_LABELS, value)
}
