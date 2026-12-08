import { ScenarioRegistry } from './registry.js'
import type { ScenarioNavigationPage } from './registry.js'
import { sharedTaskEntries, type EntryCard } from './entry-card.js'
import { requirementsScenario } from './definitions/requirements.js'
import { uiDesignScenario } from './definitions/ui-design.js'
import { developmentScenario } from './definitions/development.js'
import { testingScenario } from './definitions/testing.js'
import { reviewScenario } from './definitions/review.js'
import { releaseScenario } from './definitions/release.js'

export const builtInScenarios = [requirementsScenario, uiDesignScenario, developmentScenario, testingScenario, reviewScenario, releaseScenario] as const
export type ScenarioSectionId = (typeof builtInScenarios)[number]['navigation'][number]['id']
export const scenarioNavigation: readonly ScenarioNavigationPage[] = builtInScenarios.flatMap<ScenarioNavigationPage>(definition => [...definition.navigation])
export const scenarioRegistry = new ScenarioRegistry(builtInScenarios)

/** Preserve the legacy entry-card ordering while allowing the scenario to own its cards. */
const allTaskEntries = [...scenarioRegistry.list().flatMap(item => [...(item.taskEntries ?? [])]), ...sharedTaskEntries].sort((a, b) => a.order - b.order)
if (new Set(allTaskEntries.map(item => item.card.id)).size !== allTaskEntries.length) throw new Error('Duplicate scenario/shared task entry')
export const allEntryCards: readonly EntryCard[] = Object.freeze(allTaskEntries.map(item => item.card))
