import { describe, expect, it } from 'vitest'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { ScenarioCompositionService, type ScenarioCompositionRecord } from '../../src/scenarios/composition.js'

function setup(rows = new Map<string, ScenarioCompositionRecord>()) {
  const service = new ScenarioCompositionService(scenarioRegistry, {
    get: key => rows.get(key),
    put: async (key, value) => { rows.set(key, structuredClone(value)) },
  })
  return { service, rows }
}

describe('Host scenario composition', () => {
  it('distinguishes legacy defaults, project inheritance and explicit empty overrides', async () => {
    const { service, rows } = setup()
    expect(service.read('one', 'A')).toMatchObject({ inherited: true, workspaceRevision: 0, projectRevision: 0, enabled: scenarioRegistry.list().map(s => s.id) })
    await service.write({ workspaceRoot: 'one', expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds: ['testing'] })
    expect(service.read('one', 'A')).toMatchObject({ inherited: true, enabled: ['testing'] })
    await service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 1, expectedProjectRevision: 0, requestedIds: [] })
    expect(setup(rows).service.read('one', 'A')).toMatchObject({ inherited: false, enabled: [], projectRevision: 1 })
    expect(service.read('one', 'B').enabled).toEqual(['testing'])
    expect(service.read('two', 'A').enabled).toHaveLength(6)
    await service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 1, expectedProjectRevision: 1, requestedIds: null })
    expect(service.read('one', 'A')).toMatchObject({ inherited: true, enabled: ['testing'], projectRevision: 2 })
  })

  it('rejects stale concurrent revisions without overwriting committed data', async () => {
    const { service } = setup()
    const request = { workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 0, expectedProjectRevision: 0 }
    const outcomes = await Promise.allSettled([
      service.write({ ...request, requestedIds: ['testing'] }),
      service.write({ ...request, requestedIds: ['development'] }),
    ])
    expect(outcomes.map(x => x.status)).toEqual(['fulfilled', 'rejected'])
    expect(service.read('one', 'A')).toMatchObject({ enabled: ['testing'], projectRevision: 1 })
    await service.write({ workspaceRoot: 'one', expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds: ['review'] })
    await expect(service.write({ ...request, expectedProjectRevision: 1, requestedIds: ['release'] })).rejects.toThrow(/revision/i)
  })

  it('keeps unknown stored IDs diagnostic and rejects injection of new unknown IDs', async () => {
    const rows = new Map<string, ScenarioCompositionRecord>([[JSON.stringify(['one', '']), {
      schemaVersion: 1, workspaceRoot: 'one', projectId: '', revision: 4, requestedIds: ['testing', 'future-scene'], updatedAt: '2026-12-09T00:00:00Z',
    }]])
    const { service } = setup(rows)
    expect(service.read('one', 'A')).toMatchObject({ enabled: ['testing'], effectiveRequestedIds: ['testing', 'future-scene'] })
    expect(service.read('one', 'A').diagnostics.join(' ')).toContain('future-scene')
    await service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 4, expectedProjectRevision: 0, requestedIds: ['testing', 'review'] })
    expect(service.read('one', 'A').effectiveRequestedIds).toContain('future-scene')
    expect(service.read('one', 'B').effectiveRequestedIds).toEqual(['testing', 'future-scene'])
    await expect(service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 4, expectedProjectRevision: 1, requestedIds: ['not-installed'] })).rejects.toThrow(/unknown/i)
    await service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 4, expectedProjectRevision: 1, requestedIds: [] })
    expect(service.read('one', 'A')).toMatchObject({ enabled: [], inherited: false, projectRequestedIds: ['future-scene'] })
    await service.write({ workspaceRoot: 'one', expectedWorkspaceRevision: 4, expectedProjectRevision: 0, requestedIds: ['review'] })
    expect(service.read('one', 'B').effectiveRequestedIds).toEqual(['review', 'future-scene'])
    await service.write({ workspaceRoot: 'one', expectedWorkspaceRevision: 5, expectedProjectRevision: 0, requestedIds: null })
    await service.write({ workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 6, expectedProjectRevision: 2, requestedIds: null })
    expect(service.read('one', 'A')).toMatchObject({ inherited: true, diagnostics: [], projectRequestedIds: null })
  })

  it('fails closed on invalid records and rejects failed scope validation before persistence', async () => {
    const { service, rows } = setup()
    const request = { workspaceRoot: 'one', projectId: 'A', expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds: ['testing'] }
    await expect(service.write(request, async () => { throw new Error('scope denied') })).rejects.toThrow('scope denied')
    expect(rows.size).toBe(0)
    rows.set(JSON.stringify(['one', 'A']), { schemaVersion: 1, workspaceRoot: 'two', projectId: 'A', revision: 1, requestedIds: ['testing'], updatedAt: '2026-12-09T00:00:00Z' })
    expect(() => service.read('one', 'A')).toThrow(/scope/i)
  })

  it('returns detached snapshots and a stable enabled scenario version list', async () => {
    const { service } = setup()
    const requestedIds = ['testing', 'testing']
    const result = await service.write({ workspaceRoot: 'one', expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds })
    requestedIds.push('release')
    result.enabled.push('review')
    result.workspaceRequestedIds?.push('development')
    expect(service.read('one')).toMatchObject({ enabled: ['testing'], effectiveRequestedIds: ['testing'], scenarioVersions: [{ id: 'testing', version: 1 }] })
  })
})
