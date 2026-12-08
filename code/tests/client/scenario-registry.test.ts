import { describe, expect, it } from 'vitest'
import { ScenarioRegistry, type ScenarioDefinition } from '../../packages/dev-workbench/src/scenarios/registry.js'
import { scenarioRegistry } from '../../packages/dev-workbench/src/scenarios/builtins.js'

function scenario(id: string, extra: Partial<ScenarioDefinition> = {}): ScenarioDefinition {
  return { id, version: 1, label: id, description: id, pages: [id], entry: id, ...extra }
}

describe('scenario registry', () => {
  it('registers all six built-in scenarios with stable page ownership', () => {
    expect(scenarioRegistry.list().map(item => item.id)).toEqual(['requirements', 'ui-design', 'development', 'testing', 'review', 'release'])
    expect(scenarioRegistry.ownerOf('feedback')?.id).toBe('requirements')
    expect(scenarioRegistry.ownerOf('execution')?.id).toBe('testing')
    expect(scenarioRegistry.ownerOf('work-center')).toBeUndefined()
  })
  it('distinguishes legacy defaults from an explicitly empty selection', () => {
    expect(scenarioRegistry.resolveEnabled(undefined).enabled).toHaveLength(6)
    expect(scenarioRegistry.resolveEnabled([]).enabled).toEqual([])
    expect(scenarioRegistry.resolveEnabled(['testing', 'missing']).enabled).toEqual(['testing'])
    expect(scenarioRegistry.resolveEnabled(['missing']).diagnostics).toHaveLength(1)
    expect(scenarioRegistry.resolveEnabled('invalid').diagnostics).toHaveLength(1)
  })
  it('rejects duplicate IDs, duplicate pages and invalid entries', () => {
    expect(() => new ScenarioRegistry([scenario('a'), scenario('a')])).toThrow()
    expect(() => new ScenarioRegistry([scenario('a'), scenario('b', { pages: ['a'], entry: 'a' })])).toThrow()
    expect(() => new ScenarioRegistry([scenario('a', { entry: 'b' })])).toThrow()
    expect(() => new ScenarioRegistry([scenario('a', { version: 0 })])).toThrow()
  })
  it('rejects unknown and cyclic dependencies', () => {
    expect(() => new ScenarioRegistry([scenario('a', { dependencies: ['b'] })])).toThrow()
    expect(() => new ScenarioRegistry([scenario('a', { dependencies: ['b'] }), scenario('b', { dependencies: ['a'] })])).toThrow()
    expect(() => new ScenarioRegistry([scenario('a', { dependencies: ['a'] })])).toThrow()
  })
  it('does not enable a scenario without its explicitly enabled dependencies', () => {
    const registry = new ScenarioRegistry([scenario('a', { dependencies: ['b'] }), scenario('b', { dependencies: ['c'] }), scenario('c')])
    expect(registry.resolveEnabled(['a', 'b']).enabled).toEqual([])
    expect(registry.resolveEnabled(['a', 'b', 'c']).enabled).toEqual(['a', 'b', 'c'])
  })
})
