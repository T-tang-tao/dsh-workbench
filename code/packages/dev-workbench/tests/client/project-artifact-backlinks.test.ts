import { describe, expect, it } from 'vitest'
import type { Work } from '../../src/shared/api.js'
import { buildProjectArtifactBacklinks } from '../../src/client/modules/ProjectAssets.js'

function work(workId: string, projectId: string, createdAt: string): Work {
  const artifactId = `artifact-${workId}`
  const decisionId = `decision-${workId}`
  return {
    workId,
    title: `Work ${workId}`,
    artifacts: [{ artifactId, title: `Artifact ${workId}`, versions: [{ version: 1, checksum: 'a'.repeat(64) }] }],
    artifactDecisions: [{ decisionId, rationale: `Approved ${workId}` }],
    artifactPromotions: [{
      promotionId: `promotion-${workId}`,
      decisionId,
      artifactId,
      projectId,
      createdAt,
      targetType: 'requirement',
      status: 'succeeded',
      targetAssetId: `REQ-${workId}`,
    }],
  } as unknown as Work
}

describe('Project Work Artifact backlinks', () => {
  it('filters promotions to the current Project and resolves their source Artifact and Decision', () => {
    const rows = buildProjectArtifactBacklinks([
      work('work-a', 'project-alpha', '2026-11-19T01:00:00.000Z'),
      work('work-b', 'project-beta', '2026-11-19T03:00:00.000Z'),
      work('work-c', 'project-alpha', '2026-11-19T02:00:00.000Z'),
    ], 'project-alpha')

    expect(rows).toHaveLength(2)
    expect(rows.map(row => row.work.workId)).toEqual(['work-c', 'work-a'])
    expect(rows[0].artifact?.title).toBe('Artifact work-c')
    expect(rows[0].decision?.rationale).toBe('Approved work-c')
    expect(rows[0].promotion.targetAssetId).toBe('REQ-work-c')
  })

  it('returns an empty collection when the Project has no promotion backlinks', () => {
    expect(buildProjectArtifactBacklinks([work('work-a', 'project-alpha', '2026-11-19T01:00:00.000Z')], 'project-beta')).toEqual([])
  })
})
