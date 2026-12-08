import { describe, expect, it } from 'vitest'
import { readScenarioPreferences, toggleScenario, toggleScenarioPreference, writeScenarioPreferences, type ScenarioPreferenceStorage } from '../../src/scenarios/preferences.js'

function memoryStorage(): ScenarioPreferenceStorage {
  const values = new Map<string, string>()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}
describe('scenario workspace preferences', () => {
  it('defaults to all scenarios and persists an explicit empty selection per workspace', () => {
    const storage = memoryStorage()
    expect(readScenarioPreferences('one', storage).enabled).toHaveLength(6)
    writeScenarioPreferences('one', [], storage)
    writeScenarioPreferences('two', ['testing'], storage)
    expect(readScenarioPreferences('one', storage).enabled).toEqual([])
    expect(readScenarioPreferences('two', storage).enabled).toEqual(['testing'])
    expect(readScenarioPreferences('three', storage).enabled).toHaveLength(6)
  })
  it('handles malformed storage and reports unknown scenario IDs', () => {
    const storage = memoryStorage()
    storage.setItem('dsh.workbench.scenarios.v1:one', '{')
    expect(readScenarioPreferences('one', storage).diagnostics).toHaveLength(1)
    expect(readScenarioPreferences('one', storage).enabled).toHaveLength(6)
    writeScenarioPreferences('one', ['testing', 'future'], storage)
    expect(readScenarioPreferences('one', storage).enabled).toEqual(['testing'])
    expect(readScenarioPreferences('one', storage).diagnostics).toHaveLength(1)
  })
  it('preserves newer scenario IDs when an older plugin edits known preferences', () => {
    const storage = memoryStorage()
    writeScenarioPreferences('one', ['testing', 'future-scene'], storage)
    const first = readScenarioPreferences('one', storage)
    expect(first.requested).toEqual(['testing', 'future-scene'])
    writeScenarioPreferences('one', toggleScenarioPreference(first, 'requirements', true), storage)
    const second = readScenarioPreferences('one', storage)
    expect(second.enabled).toEqual(['requirements', 'testing'])
    expect(second.requested).toEqual(['requirements', 'testing', 'future-scene'])
    expect(second.diagnostics).toEqual(['Unknown scenario: future-scene'])
    writeScenarioPreferences('one', toggleScenarioPreference(second, 'testing', false), storage)
    expect(readScenarioPreferences('one', storage).requested).toEqual(['requirements', 'future-scene'])
    writeScenarioPreferences('one', [], storage)
    expect(readScenarioPreferences('one', storage)).toMatchObject({ enabled: [], requested: [], diagnostics: [] })
  })
  it('toggles only the requested view without modifying business state', () => {
    expect(toggleScenario(['requirements', 'testing'], 'testing', false)).toEqual(['requirements'])
    expect(toggleScenario(['requirements'], 'testing', true)).toEqual(['requirements', 'testing'])
    expect(toggleScenario(['requirements'], 'unknown', true)).toEqual(['requirements'])
  })
})
