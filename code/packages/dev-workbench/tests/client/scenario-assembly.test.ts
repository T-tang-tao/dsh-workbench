import { describe, expect, it } from 'vitest'
import { ScenarioRegistry, defineScenario } from '../../src/scenarios/registry.js'
import { composeScenarioPages, validateScenarioNavigation } from '../../src/scenarios/client/assembly.js'

const page = { id: 'future-page', label: 'Future', description: 'Future page', group: 'development', order: 200, icon: 'LayoutGrid' }
const definition = defineScenario({ id: 'future', label: 'Future', description: 'Future scenario', version: 1, entry: page.id, navigation: [page] })
const contribution = { id: page.id, render: () => null, refreshable: true, assetPolling: false }
const registry = new ScenarioRegistry([definition])

describe('scenario composition extension contract', () => {
  it('accepts a new scenario through its definition and own contribution alone', () => {
    expect(() => validateScenarioNavigation(definition.navigation, ['home'], ['development'], ['LayoutGrid'])).not.toThrow()
    expect(composeScenarioPages(registry, [{ id: definition.id, pages: [contribution] }]).get(page.id)).toMatchObject(contribution)
  })
  it('rejects public page collisions, invalid groups and icons', () => {
    expect(() => validateScenarioNavigation([page], [page.id], ['development'], ['LayoutGrid'])).toThrow(/conflicts/)
    expect(() => validateScenarioNavigation([page], [], ['testing'], ['LayoutGrid'])).toThrow(/group/)
    expect(() => validateScenarioNavigation([page], [], ['development'], ['Bot'])).toThrow(/icon/)
    expect(() => validateScenarioNavigation([page, page], [], ['development'], ['LayoutGrid'])).toThrow(/conflicts/)
  })
  it('rejects missing, duplicate, foreign or malformed page contributions', () => {
    expect(() => composeScenarioPages(registry, [])).toThrow(/Missing/)
    expect(() => composeScenarioPages(registry, [{ id: definition.id, pages: [] }])).toThrow(/Incomplete/)
    expect(() => composeScenarioPages(registry, [{ id: 'unknown', pages: [contribution] }])).toThrow(/Invalid/)
    expect(() => composeScenarioPages(registry, [{ id: definition.id, pages: [{ ...contribution, id: 'home' }] }])).toThrow(/Invalid/)
    expect(() => composeScenarioPages(registry, [{ id: definition.id, pages: [contribution] }, { id: definition.id, pages: [contribution] }])).toThrow(/Invalid/)
  })
})
