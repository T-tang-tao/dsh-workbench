import type { ReleaseMergeStatus, ReleasePlanView, ReleaseStatus } from '../shared/api.js'
import type { Tone } from './ui.js'

/** 合并状态只做展示映射；未知一律显示待确认，不折算成 0 或已完成。 */
export function mergeStatusLabel(status: ReleaseMergeStatus): string {
  return { merged: '已合并', pushed: '已推送', branch_created: '已建分支', not_started: '未开始', unknown: '待确认' }[status] || '待确认'
}

export function mergeStatusTone(status: ReleaseMergeStatus): Tone {
  const tones: Record<ReleaseMergeStatus, Tone> = { merged: 'green', pushed: 'blue', branch_created: 'amber', not_started: 'gray', unknown: 'gray' }
  return tones[status] || 'gray'
}

export function releaseStatusLabel(status: ReleaseStatus): string {
  return { draft: '草稿', active: '进行中', released: '已发布', archived: '已归档' }[status] || status
}

export function releaseStatusTone(status: ReleaseStatus): Tone {
  const tones: Record<ReleaseStatus, Tone> = { draft: 'gray', active: 'blue', released: 'green', archived: 'gray' }
  return tones[status] || 'gray'
}

/** 需求进度：未知单独计数，不进入已合并分子。 */
export function releaseProgress(release: ReleasePlanView): { merged: number; total: number; unknown: number } {
  return { merged: release.mergedCount, total: release.requirements.length, unknown: release.unknownCount }
}

/** 合并与进基线分开表述：已合并到目标分支不等于已进发布基线。 */
/** Stable source identity bound to the exact shipped source, not today's branch. */
export function releaseFeedbackSource(release: Pick<ReleasePlanView, 'releaseId' | 'evidence'>): string | undefined {
  return release.evidence ? `release:${encodeURIComponent(release.releaseId)}@${release.evidence.commit}` : undefined
}

export function baselineLabel(release: ReleasePlanView): string {
  if (!release.requirements.length) return `未进基线 ${release.baselineBranch}`
  if (release.inBaselineCount >= release.requirements.length) return `已进基线 ${release.baselineBranch}`
  if (release.mergedCount === 0 && release.unknownCount === release.requirements.length) return '待确认'
  return `未进基线 ${release.baselineBranch}`
}

/** 分支来源只展示事实：本机引用、远端（上次获取）或两者都不可确认。 */
export function branchSourceLabel(localRef: boolean, remoteRef: boolean): string {
  if (localRef && remoteRef) return '本机 + 远端（上次获取）'
  if (localRef) return '本机'
  if (remoteRef) return '远端（上次获取）'
  return '待确认'
}
