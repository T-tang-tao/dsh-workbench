import { describe, expect, it } from 'vitest'
import { resolveScenarioHandoffTarget, scenarioHandoffEntry, scenarioHandoffTargets } from '../../src/scenarios/asset-handoff.js'

describe('explicit cross-scenario handoff', () => {
  it('limits target suggestions to source-compatible and visible scenarios', () => {
    expect(scenarioHandoffTargets('requirement', ['ui-design', 'release']).map(item => item?.id)).toEqual(['ui-design'])
    expect(scenarioHandoffTargets('defect', []).length).toBe(0)
    expect(scenarioHandoffTargets('unknown')).toEqual([])
  })
  it('keeps legacy origins and validates targeted origins on read', () => {
    expect(scenarioHandoffEntry('requirement')).toBe('requirement')
    expect(scenarioHandoffEntry('requirement', 'ui-design')).toBe('scenario:ui-design')
    expect(resolveScenarioHandoffTarget('requirement', 'scenario:ui-design')).toBe('ui-design')
    expect(resolveScenarioHandoffTarget('requirement', 'requirement')).toBeUndefined()
    expect(resolveScenarioHandoffTarget('requirement', 'scenario:release')).toBeUndefined()
    expect(resolveScenarioHandoffTarget('unknown', 'scenario:testing')).toBeUndefined()
    expect(() => scenarioHandoffEntry('requirement', 'release')).toThrow()
  })
})
