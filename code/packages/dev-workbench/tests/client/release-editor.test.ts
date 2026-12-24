import { describe, expect, it } from 'vitest'
import type { ReleasePlanView } from '../../src/shared/api.js'
import { emptyReleaseDraft, nextReleaseStatuses, releaseDraftFromView, releasePlanWrite, toggleRequirement, validateReleaseDraft } from '../../src/client/release-editor.js'

const view: ReleasePlanView = {
  releaseId: 'DEMO-REL-001', name: 'Demo', status: 'active', targetBranch: 'dev', baselineBranch: 'master',
  owner: '测试', plannedAt: '2026-12-10', notes: '', requirements: [
    { requirementId: 'A', title: '', module: '', requirementStatus: 'active', featureBranch: 'work/a', targetBranch: 'dev', testAssetBranch: 'work/a', mergeStatus: 'unknown', mergeCommit: '', inBaseline: null, localRef: false, remoteRef: false, note: '', blockers: [] },
  ], blockers: [], mergedCount: 0, inBaselineCount: 0, unknownCount: 1, checkedAt: '',
}

describe('release editor drafts', () => {
  it('starts a new release in draft with dev/master defaults', () => {
    expect(emptyReleaseDraft()).toMatchObject({ releaseId: '', name: '', targetBranch: 'dev', baselineBranch: 'master', requirements: [] })
  })
  it('round-trips an existing release without losing branch fields', () => {
    const draft = releaseDraftFromView(view)
    expect(draft.requirements).toEqual([{ requirementId: 'A', featureBranch: 'work/a', targetBranch: 'dev', testAssetBranch: 'work/a', note: '' }])
  })
  it('validates name, release id and duplicate requirements', () => {
    expect(validateReleaseDraft(emptyReleaseDraft(), [], false)).toContain('版本名必填')
    expect(validateReleaseDraft({ ...emptyReleaseDraft(), name: 'x', releaseId: 'R-1' }, ['R-1'], false)).toContain('release_id 已存在')
    const draft = { ...emptyReleaseDraft(), name: 'x', releaseId: 'R-2', requirements: [{ requirementId: 'A' }, { requirementId: 'A' }] }
    expect(validateReleaseDraft(draft, [], false)).toContain('需求重复：A')
  })
  it('builds the write payload and status candidates', () => {
    const draft = { ...emptyReleaseDraft(), name: 'x', releaseId: 'R-2', requirements: [{ requirementId: 'A' }] }
    expect(releasePlanWrite(draft, 2, 'key')).toMatchObject({ expectedRevision: 2, idempotencyKey: 'key', releaseId: 'R-2', requirements: [{ requirementId: 'A' }] })
    expect(nextReleaseStatuses('draft')).toEqual(['active', 'archived'])
    expect(nextReleaseStatuses('active')).toEqual(['released', 'archived'])
    expect(nextReleaseStatuses('archived')).toEqual([])
  })
  it('toggles requirement membership', () => {
    expect(toggleRequirement(emptyReleaseDraft(), 'A').requirements).toEqual([{ requirementId: 'A' }])
    expect(toggleRequirement(toggleRequirement(emptyReleaseDraft(), 'A'), 'A').requirements).toEqual([])
  })
})

it('never silently registers a suggested origin; only an explicit human entry is emitted', () => {
  const draft = { ...emptyReleaseDraft(), releaseId: 'R-3', name: 'Version', repositoryObserved: 'acme/demo' }
  expect(releasePlanWrite(draft, 1, 'new')).not.toHaveProperty('repository')
  expect(releasePlanWrite({ ...draft, repository: 'Acme/Demo' }, 1, 'new').repository).toBe('acme/demo')
  expect(validateReleaseDraft({ ...draft, repository: 'https://github.com/acme/demo' }, [], false)).not.toHaveLength(0)
})