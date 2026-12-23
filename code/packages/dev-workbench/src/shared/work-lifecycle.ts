import type { Work, WorkStatus } from './api.js'

/** 归档/删除规则由 Host 与页面共用，避免两边各写一套判定。 */
const ACTIVE_WORK_STATUSES: readonly WorkStatus[] = ['in_progress', 'waiting_human']
const UNDELETABLE_WORK_STATUSES: readonly WorkStatus[] = ['in_progress', 'waiting_human', 'blocked']
const ACTIVE_RUN_STATUSES: readonly string[] = ['queued', 'starting', 'running']
const KNOWN_WORK_STATUSES: readonly string[] = ['draft','ready','in_progress','waiting_human','blocked','completed','canceled','failed']
const KNOWN_RUN_STATUSES: readonly string[] = [...ACTIVE_RUN_STATUSES,'succeeded','failed','timed_out','canceled','interrupted','rejected']

type ArchiveCandidate = Pick<Work, 'status' | 'runs'>
type DeleteCandidate = Pick<Work, 'status' | 'plans' | 'steps' | 'planDecisions' | 'runs' | 'artifacts' | 'artifactDecisions' | 'artifactPromotions'>

function count(value: number): string {
  return `${value} 条`
}

/** 归档会隐藏 Work 并冻结写入；进行中的工作和活动 Run 必须先结束。 */
export function workArchiveBlockers(work: ArchiveCandidate): string[] {
  const blockers: string[] = []
  if (!KNOWN_WORK_STATUSES.includes(work.status) || (work.runs ?? []).some(run => !KNOWN_RUN_STATUSES.includes(run.status))) blockers.push('Work 或执行记录状态未知，核实后才能归档。')
  if (ACTIVE_WORK_STATUSES.includes(work.status)) blockers.push('Work 正在推进，请先取消或完成后再归档。')
  const activeRuns = (work.runs ?? []).filter(run => ACTIVE_RUN_STATUSES.includes(run.status)).length
  if (activeRuns) blockers.push(`还有 ${count(activeRuns)}执行记录正在运行，请先停止或等待结束后再归档。`)
  return blockers
}

/** 永久删除只适用于没有任何执行证据、也不处于活动状态的 Work。 */
export function workDeleteBlockers(work: DeleteCandidate): string[] {
  const blockers: string[] = []
  if (!KNOWN_WORK_STATUSES.includes(work.status)) blockers.push('Work 状态未知，核实后才能删除。')
  if (UNDELETABLE_WORK_STATUSES.includes(work.status)) blockers.push('Work 正在进行、待处理或已阻塞，请先取消后再删除。')
  const plans = (work.plans ?? []).length
  const steps = (work.steps ?? []).length
  const planDecisions = (work.planDecisions ?? []).length
  if (plans || steps || planDecisions) blockers.push(`已有 ${count(plans)}计划、${count(steps)}步骤和 ${count(planDecisions)}计划决策，只能归档。`)
  const runs = (work.runs ?? []).length
  if (runs) blockers.push(`已有 ${count(runs)}执行记录，只能归档。`)
  const artifacts = (work.artifacts ?? []).length
  const decisions = (work.artifactDecisions ?? []).length
  const promotions = (work.artifactPromotions ?? []).length
  if (artifacts || decisions || promotions) blockers.push(`已有 ${count(artifacts)}成果、${count(decisions)}评审记录和 ${count(promotions)}晋升记录，只能归档。`)
  return blockers
}

export function workArchivable(work: ArchiveCandidate): boolean {
  return workArchiveBlockers(work).length === 0
}

export function workDeletable(work: DeleteCandidate): boolean {
  return workDeleteBlockers(work).length === 0
}
