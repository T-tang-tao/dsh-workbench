import { scenarioRegistry } from '../builtins.js'
import type { ScenarioPageContribution } from './types.js'
import { registerScenarioPages } from './composition.js'
import { pages as requirements } from './requirements.js'
import { pages as uidesign } from './ui-design.js'
import { pages as development } from './development.js'
import { pages as testing } from './testing.js'
import { pages as review } from './review.js'
import { pages as release } from './release.js'

const contributions = [
  { id: 'requirements', pages: requirements },
  { id: 'ui-design', pages: uidesign },
  { id: 'development', pages: development },
  { id: 'testing', pages: testing },
  { id: 'review', pages: review },
  { id: 'release', pages: release },
]
const registered = registerScenarioPages(scenarioRegistry, contributions)

export function scenarioPage(id: string): ScenarioPageContribution | undefined { return registered.get(id) }
