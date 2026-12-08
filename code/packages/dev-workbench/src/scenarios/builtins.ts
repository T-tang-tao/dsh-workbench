import { ScenarioRegistry } from './registry.js'
import type { ScenarioNavigationPage } from './registry.js'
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
