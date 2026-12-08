import { scenarioRegistry } from '../builtins.js'
import type { ScenarioPageContribution } from './types.js'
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
const registered = new Map<string, ScenarioPageContribution>()
for (const contribution of contributions) {
  const definition = scenarioRegistry.get(contribution.id)
  if (!definition) throw new Error(`Unknown scenario contribution: ${contribution.id}`)
  if (definition.pages.length !== contribution.pages.length) throw new Error(`Incomplete scenario pages: ${contribution.id}`)
  for (const page of contribution.pages) {
    if (scenarioRegistry.ownerOf(page.id)?.id !== contribution.id || registered.has(page.id)) throw new Error(`Invalid scenario page contribution: ${page.id}`)
    registered.set(page.id, page)
  }
}
for (const definition of scenarioRegistry.list()) {
  for (const page of definition.pages) if (!registered.has(page)) throw new Error(`Missing scenario page contribution: ${page}`)
}

export function scenarioPage(id: string): ScenarioPageContribution | undefined { return registered.get(id) }
