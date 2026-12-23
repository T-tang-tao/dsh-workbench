import { describe, expect, it } from 'vitest'
import { scopedProjectId, workBelongsToProject, progressWorkState } from '../../src/superagent/client/immersiveProjectScope.js'

describe('immersive project scope', () => {
  const link = (projectId: string, relation: string = 'primary') => ({ projectId, isPrimary: relation === 'primary' })
  it('never restores a project outside the current workspace', () => {
    expect(scopedProjectId([{ id: 'current' }], 'old', 'old')).toBe('current')
    expect(scopedProjectId([{ id: 'current' }, { id: 'other' }], 'other', 'current')).toBe('other')
    expect(scopedProjectId([], 'old', 'old')).toBe('')
  })
  it('accepts local unbound and bound work but rejects orphan or foreign-controller records', () => {
    expect(workBelongsToProject({ projectLinks: [link('current')] }, 'current')).toBe(true)
    expect(workBelongsToProject({ mainControl: { projectId: 'current' }, projectLinks: [link('current')] }, 'current')).toBe(true)
    expect(workBelongsToProject({ projectLinks: [link('old'), link('current', 'context')] }, 'current')).toBe(false)
    expect(workBelongsToProject({ mainControl: { projectId: 'old' }, projectLinks: [link('current')] }, 'current')).toBe(false)
    expect(workBelongsToProject({ mainControl: { projectId: 'current' }, projectLinks: [] }, 'current')).toBe(false)
    expect(workBelongsToProject({ projectLinks: [] }, '')).toBe(false)
  })
  it('does not treat empty drafts or cancelled tickets as active workspace work', () => {
    const links = [{ kind: 'work' as const, id: 'work', title: 'test' }]
    expect(progressWorkState('work', [])).toBe('draft')
    expect(progressWorkState('work', null)).toBe('unknown')
    expect(progressWorkState('work', [{ status: 'CANCELLED', links }])).toBe('history')
    expect(progressWorkState('work', [{ status: 'PAUSED', links }])).toBe('history')
    expect(progressWorkState('work', [{ status: 'BLOCKED', links }])).toBe('active')
  })
})
