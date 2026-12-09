import type { ReleasePlanView, ReleasesView } from '../shared/api.js'

/** 写需求时只能选 draft 或 active；released/archived 不再接收新需求。 */
export function selectableReleases(view?: ReleasesView): ReleasePlanView[] {
  return (view?.releases || []).filter(release => release.status === 'draft' || release.status === 'active')
}

/** 需求 → 版本归属；excludeReleaseId 用于版本编辑时排除当前版本。 */
export function releaseOwners(view?: ReleasesView, excludeReleaseId?: string): {
  owners: Map<string, ReleasePlanView>
  conflicts: Set<string>
} {
  const owners = new Map<string, ReleasePlanView>()
  const conflicts = new Set<string>()
  for (const release of view?.releases || []) {
    if (excludeReleaseId && release.releaseId === excludeReleaseId) continue
    for (const row of release.requirements) {
      if (owners.has(row.requirementId)) conflicts.add(row.requirementId)
      else owners.set(row.requirementId, release)
    }
  }
  return { owners, conflicts }
}
