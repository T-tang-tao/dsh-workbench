import type { ReleasePlanView, ReleasePlanWrite, ReleaseRequirementWrite, ReleaseStatus } from '../shared/api.js'

export interface ReleaseDraft {
  releaseId: string
  name: string
  repository?: string
  repositoryObserved?: string
  targetBranch: string
  baselineBranch: string
  testAssetBranch: string
  owner: string
  plannedAt: string
  notes: string
  requirements: ReleaseRequirementWrite[]
}

export function emptyReleaseDraft(): ReleaseDraft {
  return { releaseId: '', name: '', targetBranch: 'dev', baselineBranch: 'master', testAssetBranch: '', owner: '', plannedAt: '', notes: '', requirements: [] }
}

export function releaseDraftFromView(release: ReleasePlanView): ReleaseDraft {
  return {
    releaseId: release.releaseId, name: release.name, repository: release.repository, repositoryObserved: release.repositoryObserved, targetBranch: release.targetBranch, baselineBranch: release.baselineBranch,
    testAssetBranch: '', owner: release.owner, plannedAt: release.plannedAt, notes: release.notes,
    requirements: release.requirements.map(row => ({
      requirementId: row.requirementId,
      featureBranch: row.featureBranch,
      targetBranch: row.targetBranch,
      testAssetBranch: row.testAssetBranch,
      note: row.note,
    })),
  }
}

export function toggleRequirement(draft: ReleaseDraft, requirementId: string): ReleaseDraft {
  const exists = draft.requirements.some(row => row.requirementId === requirementId)
  return { ...draft, requirements: exists ? draft.requirements.filter(row => row.requirementId !== requirementId) : [...draft.requirements, { requirementId }] }
}

export function validateReleaseDraft(draft: ReleaseDraft, existingIds: readonly string[], editing: boolean): string[] {
  const errors: string[] = []
  if (!draft.name.trim()) errors.push('版本名必填')
  if (!draft.releaseId.trim()) errors.push('release_id 必填（本期由人填写）')
  if (!editing && existingIds.includes(draft.releaseId.trim())) errors.push('release_id 已存在')
  const repository = draft.repository?.trim()
  if (repository && (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) || repository.split('/').some(part => part === '.' || part === '..'))) errors.push('版本仓库须为 GitHub owner/repo')
  const seen = new Set<string>()
  for (const row of draft.requirements) {
    if (seen.has(row.requirementId)) errors.push(`需求重复：${row.requirementId}`)
    seen.add(row.requirementId)
  }
  return errors
}

export function releasePlanWrite(draft: ReleaseDraft, revision: number, idempotencyKey: string): Omit<ReleasePlanWrite, 'projectId'> {
  return {
    expectedRevision: revision, idempotencyKey, releaseId: draft.releaseId.trim(), name: draft.name.trim(),
    ...(draft.repository?.trim() ? { repository: draft.repository.trim().toLowerCase() } : {}),
    targetBranch: draft.targetBranch.trim() || undefined, baselineBranch: draft.baselineBranch.trim() || undefined,
    testAssetBranch: draft.testAssetBranch.trim() || undefined, owner: draft.owner.trim() || undefined,
    plannedAt: draft.plannedAt.trim() || undefined, notes: draft.notes.trim() || undefined,
    requirements: draft.requirements.map(row => ({ ...row, requirementId: row.requirementId.trim() })),
  }
}

export function nextReleaseStatuses(status: ReleaseStatus): ReleaseStatus[] {
  return status === 'draft' ? ['active', 'archived'] : status === 'active' ? ['released', 'archived'] : status === 'released' ? ['archived'] : []
}

export function newIdempotencyKey(releaseId: string): string {
  return `${releaseId || 'release'}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`
}
