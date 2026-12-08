import { describe, expect, it } from 'vitest'
import { defineScenario, ScenarioRegistry } from '../../src/scenarios/registry.js'
import { registerScenarioPages, validateScenarioNavigation } from '../../src/scenarios/client/composition.js'
import { scenarioPage } from '../../src/scenarios/client/index.js'
import { scenarioRegistry } from '../../src/scenarios/builtins.js'
import { resolveSectionId, resolveGroupId, domainDefinition } from '../../src/client/navigation.js'

const navigation = { id: 'fixture-page', label: 'Fixture', description: 'Fixture', group: 'development', order: 500, icon: 'LayoutGrid' }
const scene = defineScenario({ id: 'fixture', version: 1, label: 'Fixture', description: 'Fixture', entry: navigation.id, navigation: [navigation] })
const contribution = { id: navigation.id, render: () => 'fixture', refreshable: false, assetPolling: true }
const registry = new ScenarioRegistry([scene])
const validate = (pages: typeof navigation[], reserved = ['work-center', 'config', 'migration']) => validateScenarioNavigation(pages, reserved, ['development'], { LayoutGrid: true })

describe('scenario composition extension boundary', () => {
  it('registers a synthetic new scenario without modifying the Workbench render map', () => {
    validate([navigation])
    const registered = registerScenarioPages(registry, [{ id: 'fixture', pages: [contribution] }])
    expect(registered.get(navigation.id)?.render()).toBe('fixture')
    expect(registered.get(navigation.id)).toMatchObject({ refreshable: false, assetPolling: true })
    expect(Object.isFrozen(registered.get(navigation.id))).toBe(true)
    expect(scenarioRegistry.ownerOf(navigation.id)).toBeUndefined()
    for (const definition of scenarioRegistry.list()) for (const id of definition.pages) expect(scenarioPage(id)?.render).toBeTypeOf('function')
  })
  it('rejects missing, duplicate, unknown and foreign render contributions', () => {
    expect(() => registerScenarioPages(registry, [])).toThrow(/Missing scenario page/)
    expect(() => registerScenarioPages(registry, [{ id: 'fixture', pages: [] }])).toThrow(/Incomplete/)
    expect(() => registerScenarioPages(registry, [{ id: 'foreign', pages: [contribution] }])).toThrow(/Unknown/)
    expect(() => registerScenarioPages(registry, [{ id: 'fixture', pages: [contribution] }, { id: 'fixture', pages: [contribution] }])).toThrow(/duplicate/)
    expect(() => registerScenarioPages(registry, [{ id: 'fixture', pages: [{ ...contribution, id: 'other' }] }])).toThrow(/Invalid/)
  })
  it('rejects collisions with public pages, legacy aliases, invalid groups and prototype icons', () => {
    for (const id of ['work-center', 'config', 'migration']) expect(() => validate([{ ...navigation, id }])).toThrow(/conflicts/)
    expect(() => validate([navigation, navigation])).toThrow(/conflicts/)
    expect(() => validate([{ ...navigation, group: 'missing' }])).toThrow(/group/)
    for (const icon of ['missing', 'toString', '__proto__']) expect(() => validate([{ ...navigation, icon }])).toThrow(/icon/)
    expect(resolveSectionId('toString')).toBe('home')
    expect(resolveGroupId('__proto__')).toBeUndefined()
    expect(domainDefinition('constructor').id).toBe('workspace')
    expect(resolveSectionId('migration')).toBe('config')
  })
})
