import { describe, expect, it } from 'vitest'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { ScenarioRegistry } from '../../src/scenarios/registry.js'

describe('cross-scenario asset provenance', () => {
  it('identifies existing assets without altering asset ownership or Work links', () => {
    expect(scenarioRegistry.ownerOfAsset('requirement')?.id).toBe('requirements')
    expect(scenarioRegistry.ownerOfAsset('ui_baseline')?.id).toBe('ui-design')
    expect(scenarioRegistry.ownerOfAsset('proposal')?.id).toBe('development')
    expect(scenarioRegistry.ownerOfAsset('test_report')?.id).toBe('testing')
    expect(scenarioRegistry.ownerOfAsset('defect')?.id).toBe('testing')
    expect(scenarioRegistry.ownerOfAsset('unknown')).toBeUndefined()
  })
  it('rejects overlapping asset contributions', () => {
    const create = (id: string) => ({ id, label: id, version: 1, description: id, entry: id, pages: [id], sourceAssets: ['requirement'] })
    expect(() => new ScenarioRegistry([create('a'), create('b')])).toThrow(/asset type/)
  })
})
