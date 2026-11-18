import { describe, expect, it } from 'vitest'
import { assertWorkTransition, canTransitionWork, workProjectLinkCreateSchema, workProjectLinkSchema, workSchema, workTransitionSchema } from '../../src/work/model.ts'

describe('Work state rules', () => {
  it('allows the documented forward and recovery transitions', () => {
    expect(canTransitionWork('draft', 'ready')).toBe(true)
    expect(canTransitionWork('in_progress', 'waiting_human')).toBe(true)
    expect(canTransitionWork('blocked', 'in_progress')).toBe(true)
    expect(canTransitionWork('failed', 'ready')).toBe(true)
    expect(canTransitionWork('completed', 'ready')).toBe(false)
  })

  it('requires the Plan/Step/Decision completion gate before completed', () => {
    expect(canTransitionWork('in_progress', 'completed')).toBe(false)
    expect(canTransitionWork('in_progress', 'completed', true)).toBe(true)
    expect(() => assertWorkTransition('in_progress', 'completed')).toThrow('Invalid Work state transition')
  })

  it('rejects transitions not in the Work state machine', () => {
    expect(() => assertWorkTransition('draft', 'in_progress')).toThrow('Invalid Work state transition')
    expect(() => assertWorkTransition('canceled', 'ready')).toThrow('Invalid Work state transition')
  })
  it('requires a non-empty rationale and expected revision for status actions', () => {
    const valid = {
      workId: '00000000-0000-4000-8000-000000000001',
      expectedRevision: 2,
      to: 'blocked',
      reason: 'Waiting for the upstream dependency',
    }
    expect(workTransitionSchema.safeParse(valid).success).toBe(true)
    expect(workTransitionSchema.safeParse({ ...valid, reason: '   ' }).success).toBe(false)
    expect(workTransitionSchema.safeParse({ ...valid, expectedRevision: 0 }).success).toBe(false)
  })
})

describe('WorkProjectLink domain rules', () => {
  const workId = '00000000-0000-4000-8000-000000000001'
  const link = {
    linkId: '00000000-0000-4000-8000-000000000002',
    workId, projectId: 'project-alpha', relationType: 'primary' as const, isPrimary: true,
    linkedAt: '2026-11-18T00:00:00.000Z', linkedBy: 'user', revision: 1,
  }
  it('requires stable Work/Project identity and consistent primary semantics', () => {
    expect(workProjectLinkSchema.safeParse(link).success).toBe(true)
    expect(workProjectLinkSchema.safeParse({ ...link, isPrimary: false }).success).toBe(false)
    expect(workProjectLinkSchema.safeParse({ ...link, workId: 'not-a-uuid' }).success).toBe(false)
  })
  it('requires an expected Work revision for link commands', () => {
    const request = { workId, projectId: 'project-beta', relationType: 'context', isPrimary: false, expectedWorkRevision: 2 }
    expect(workProjectLinkCreateSchema.safeParse(request).success).toBe(true)
    expect(workProjectLinkCreateSchema.safeParse({ ...request, expectedWorkRevision: 0 }).success).toBe(false)
  })
  it('allows zero or many distinct Project links but only one primary link', () => {
    const base = { workId, title: 'Goal', goal: 'Complete a goal', description: '', status: 'draft', priority: 'normal', origin: { kind: 'manual' }, createdBy: 'user', createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z', revision: 1, labels: [] }
    expect(workSchema.safeParse({ ...base, projectLinks: [] }).success).toBe(true)
    expect(workSchema.safeParse({ ...base, projectLinks: [link] }).success).toBe(true)
    const second = { ...link, linkId: '00000000-0000-4000-8000-000000000003', projectId: 'project-beta' }
    expect(workSchema.safeParse({ ...base, projectLinks: [link, second] }).success).toBe(false)
    expect(workSchema.safeParse({ ...base, projectLinks: [link, { ...second, relationType: 'context', isPrimary: false }] }).success).toBe(true)
  })
})
