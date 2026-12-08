import { describe, expect, it } from 'vitest'
import { readProjectScenarioPreferences, writeProjectScenarioPreferences, readScenarioPreferences, writeScenarioPreferences, toggleScenarioPreference, type ScenarioPreferenceStorage } from '../../src/scenarios/preferences.js'

const memory = (): ScenarioPreferenceStorage => {
  const values = new Map<string, string>()
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

describe('project scenario configuration', () => {
  it('inherits workspace defaults, isolates projects and preserves an explicit empty override', () => {
    const storage = memory()
    const fallback = writeScenarioPreferences('one', ['testing'], storage)
    expect(readProjectScenarioPreferences('one', 'A', storage)).toMatchObject({ enabled: ['testing'], inherited: true })
    writeProjectScenarioPreferences('one', 'A', [], fallback, storage)
    writeProjectScenarioPreferences('one', 'B', ['requirements'], fallback, storage)
    expect(readProjectScenarioPreferences('one', 'A', storage)).toMatchObject({ enabled: [], inherited: false })
    expect(readProjectScenarioPreferences('one', 'B', storage)).toMatchObject({ enabled: ['requirements'], inherited: false })
    expect(readProjectScenarioPreferences('two', 'A', storage).enabled).toHaveLength(6)
    const next = writeScenarioPreferences('one', ['release'], storage)
    expect(readProjectScenarioPreferences('one', 'A', storage).enabled).toEqual([])
    writeProjectScenarioPreferences('one', 'A', null, next, storage)
    expect(readProjectScenarioPreferences('one', 'A', storage)).toMatchObject({ enabled: ['release'], inherited: true })
    expect(readScenarioPreferences('one', storage).enabled).toEqual(['release'])
  })
  it('preserves unknown IDs in inherited and overridden scopes without changing the workspace default', () => {
    const storage = memory()
    const fallback = writeScenarioPreferences('one', ['testing', 'future-scene'], storage)
    const inherited = readProjectScenarioPreferences('one', 'A', storage)
    expect(inherited.inherited).toBe(true)
    writeProjectScenarioPreferences('one', 'A', toggleScenarioPreference(inherited, 'review', true), fallback, storage)
    const override = readProjectScenarioPreferences('one', 'A', storage)
    expect(override).toMatchObject({ enabled: ['testing', 'review'], requested: ['testing', 'review', 'future-scene'], inherited: false })
    expect(readScenarioPreferences('one', storage).requested).toEqual(['testing', 'future-scene'])
    writeProjectScenarioPreferences('one', 'A', toggleScenarioPreference(override, 'testing', false), fallback, storage)
    expect(readProjectScenarioPreferences('one', 'A', storage).requested).toEqual(['review', 'future-scene'])
    expect(readProjectScenarioPreferences('one', 'B', storage).requested).toEqual(['testing', 'future-scene'])
    writeProjectScenarioPreferences('one', 'A', null, fallback, storage)
    expect(readProjectScenarioPreferences('one', 'A', storage)).toMatchObject({ inherited: true, requested: ['testing', 'future-scene'] })
  })
  it('fails back to inherited preferences on malformed project config', () => {
    const storage = memory()
    writeScenarioPreferences('one', ['review'], storage)
    storage.setItem('dsh.workbench.scenarios.project.v1:' + JSON.stringify(['one', 'A']), '{"schemaVersion":1,"enabled":false}')
    expect(readProjectScenarioPreferences('one', 'A', storage)).toMatchObject({ enabled: ['review'], inherited: true })
    expect(readProjectScenarioPreferences('one', 'A', storage).diagnostics).toHaveLength(1)
  })
})
