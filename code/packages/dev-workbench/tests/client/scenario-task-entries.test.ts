import { describe, expect, it } from 'vitest'
import { allEntryCards, scenarioRegistry } from '../../src/scenarios/builtins.js'
import { ENTRY_CARDS } from '../../src/client/entryCards.js'

describe('scene-owned entry cards', () => {
  it('keeps the legacy order and preserves the shared full-feature entry', () => {
    expect(ENTRY_CARDS).toBe(allEntryCards)
    expect(ENTRY_CARDS.map(item => item.id)).toEqual(['requirement-design', 'test-design', 'change-analysis', 'automation-dev', 'test-execution', 'full-feature'])
    expect(scenarioRegistry.taskEntry('testing', 'test-execution')?.needsEnv).toBe(true)
    expect(scenarioRegistry.taskEntry('requirements', 'test-execution')).toBeUndefined()
    expect(scenarioRegistry.resolveOrigin('testing:requirement-design')?.card).toBeUndefined()
  })
})
