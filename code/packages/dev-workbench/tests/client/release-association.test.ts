import { describe, expect, it } from 'vitest'
import type { ReleasePlanView, ReleaseStatus, ReleasesView } from '../../src/shared/api.js'
import { releaseOwners, selectableReleases } from '../../src/client/release-association.js'

function release(releaseId: string, status: ReleaseStatus, requirementIds: string[]): ReleasePlanView {
  return {
    releaseId,
    name: releaseId,
    status,
    requirements: requirementIds.map(requirementId => ({ requirementId })),
  } as unknown as ReleasePlanView
}

function view(releases: ReleasePlanView[]): ReleasesView {
  return { releases } as unknown as ReleasesView
}

describe('release association', () => {
  it('only offers draft and active releases', () => {
    const result = selectableReleases(view([
      release('REL-DRAFT', 'draft', []),
      release('REL-ACTIVE', 'active', []),
      release('REL-RELEASED', 'released', []),
      release('REL-ARCHIVED', 'archived', []),
    ]))
    expect(result.map(row => row.releaseId)).toEqual(['REL-DRAFT', 'REL-ACTIVE'])
  })

  it('maps requirement owners and excludes the edited release', () => {
    const result = releaseOwners(view([
      release('REL-A', 'draft', ['REQ-1']),
      release('REL-B', 'draft', ['REQ-2']),
    ]), 'REL-A')
    expect(result.owners.get('REQ-2')?.releaseId).toBe('REL-B')
    expect(result.owners.has('REQ-1')).toBe(false)
    expect(result.conflicts.size).toBe(0)
  })

  it('marks requirements owned by more than one release as conflicts', () => {
    const result = releaseOwners(view([
      release('REL-A', 'draft', ['REQ-1']),
      release('REL-B', 'active', ['REQ-1']),
    ]))
    expect(result.conflicts.has('REQ-1')).toBe(true)
  })
})
