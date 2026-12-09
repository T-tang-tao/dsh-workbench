import { describe, expect, it } from 'vitest'
import type { ReleasePlanView } from '../../src/shared/api.js'
import { baselineLabel, branchSourceLabel, mergeStatusLabel, mergeStatusTone, releaseFeedbackSource, releaseProgress, releaseStatusLabel, releaseStatusTone } from '../../src/client/release-model.js'

function release(patch: Partial<ReleasePlanView> = {}): ReleasePlanView {
  return {
    releaseId: 'DEMO-REL-001', name: 'Demo', status: 'draft', targetBranch: 'dev', baselineBranch: 'master',
    owner: '', plannedAt: '', notes: '', requirements: [], blockers: [],
    mergedCount: 0, inBaselineCount: 0, unknownCount: 0, checkedAt: '', ...patch,
  }
}

describe('release plan read-only model', () => {
  it('pins release feedback to both the release and its shipped commit', () => {
    const shipped = release({ releaseId: 'REL 2@A', evidence: {
      commit: 'a'.repeat(40), artifactRef: 'local:plugin.tgz', artifactSha256: 'c'.repeat(64), verificationRef: 'run:1',
      baselineBranch: 'master', baselineCommit: 'b'.repeat(40), recordedAt: '2026-12-07T13:00:00Z',
    } })
    expect(releaseFeedbackSource(release({ status: 'released' }))).toBeUndefined()
    expect(releaseFeedbackSource(shipped)).toBe(`release:REL%202%40A@${'a'.repeat(40)}`)
    expect(releaseFeedbackSource({ ...shipped, evidence: { ...shipped.evidence!, commit: 'd'.repeat(40) } })).not.toBe(releaseFeedbackSource(shipped))
  })
  it('labels merge states without turning unknown into a zero result', () => {
    expect(mergeStatusLabel('merged')).toBe('已合并')
    expect(mergeStatusLabel('pushed')).toBe('已推送')
    expect(mergeStatusLabel('branch_created')).toBe('已建分支')
    expect(mergeStatusLabel('not_started')).toBe('未开始')
    expect(mergeStatusLabel('unknown')).toBe('待确认')
    expect(mergeStatusTone('unknown')).toBe('gray')
    expect(mergeStatusTone('merged')).toBe('green')
  })

  it('keeps unknown requirements out of the merged count', () => {
    const view = release({
      requirements: [
        { requirementId: 'A', title: '', module: '', requirementStatus: 'active', featureBranch: 'f', targetBranch: 'dev', testAssetBranch: 'f', mergeStatus: 'merged', mergeCommit: 'abc', inBaseline: false, localRef: true, remoteRef: false, note: '', blockers: [] },
        { requirementId: 'B', title: '', module: '', requirementStatus: 'active', featureBranch: 'g', targetBranch: 'dev', testAssetBranch: 'g', mergeStatus: 'unknown', mergeCommit: '', inBaseline: null, localRef: false, remoteRef: false, note: '', blockers: [] },
      ],
      mergedCount: 1, unknownCount: 1,
    })
    expect(releaseProgress(view)).toEqual({ merged: 1, total: 2, unknown: 1 })
  })

  it('separates merged-to-target from released-to-baseline', () => {
    const row = (requirementId: string, mergeStatus: 'merged' | 'unknown', inBaseline: boolean | null) => ({
      requirementId, title: '', module: '', requirementStatus: 'active', featureBranch: requirementId, targetBranch: 'dev',
      testAssetBranch: requirementId, mergeStatus, mergeCommit: '', inBaseline, localRef: true, remoteRef: false, note: '', blockers: [],
    })
    expect(baselineLabel(release({ requirements: [], mergedCount: 0, inBaselineCount: 0 }))).toBe('未进基线 master')
    expect(baselineLabel(release({ requirements: [row('A', 'merged', false), row('B', 'merged', false)], mergedCount: 2, unknownCount: 0, inBaselineCount: 0 }))).toBe('未进基线 master')
    expect(baselineLabel(release({ requirements: [row('A', 'merged', true), row('B', 'merged', true)], mergedCount: 2, inBaselineCount: 2 }))).toBe('已进基线 master')
    expect(baselineLabel(release({ requirements: [row('A', 'unknown', null), row('B', 'unknown', null)], mergedCount: 0, unknownCount: 2 }))).toBe('待确认')
  })

  it('shows branch provenance and release status labels', () => {
    expect(branchSourceLabel(true, false)).toBe('本机')
    expect(branchSourceLabel(false, true)).toBe('远端（上次获取）')
    expect(branchSourceLabel(false, false)).toBe('待确认')
    expect(releaseStatusLabel('active')).toBe('进行中')
    expect(releaseStatusTone('released')).toBe('green')
  })
})
