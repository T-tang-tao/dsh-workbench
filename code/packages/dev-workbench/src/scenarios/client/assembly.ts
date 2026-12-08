import type { ScenarioRegistry, ScenarioNavigationPage } from '../registry.js'

/** Validate the shared shell namespace before publishing professional navigation. */
export function validateScenarioNavigation(pages: readonly ScenarioNavigationPage[], reserved: readonly string[], groups: readonly string[], icons: readonly string[]): void {
  const seen = new Set(reserved)
  for (const page of pages) {
    if (seen.has(page.id)) throw new Error(`Scenario page conflicts with shell: ${page.id}`)
    if (!groups.includes(page.group)) throw new Error(`Unknown scenario navigation group: ${page.group}`)
    if (!icons.includes(page.icon)) throw new Error(`Unknown scenario navigation icon: ${page.icon}`)
    seen.add(page.id)
  }
}

export function composeScenarioPages<T extends { readonly id: string; readonly render: (...args: never[]) => unknown; readonly refreshable: boolean; readonly assetPolling: boolean }>(registry: ScenarioRegistry, contributions: readonly { readonly id: string; readonly pages: readonly T[] }[]): ReadonlyMap<string, T> {
  const registered = new Map<string, T>()
  const owners = new Set<string>()
  for (const contribution of contributions) {
    const definition = registry.get(contribution.id)
    if (!definition || owners.has(contribution.id)) throw new Error(`Invalid scenario contribution: ${contribution.id}`)
    owners.add(contribution.id)
    if (definition.pages.length !== contribution.pages.length) throw new Error(`Incomplete scenario pages: ${contribution.id}`)
    for (const page of contribution.pages) {
      if (registry.ownerOf(page.id)?.id !== contribution.id || registered.has(page.id) || typeof page.render !== 'function' || typeof page.refreshable !== 'boolean' || typeof page.assetPolling !== 'boolean') throw new Error(`Invalid scenario page contribution: ${page.id}`)
      registered.set(page.id, Object.freeze({ ...page }))
    }
  }
  for (const definition of registry.list()) {
    for (const page of definition.pages) if (!registered.has(page)) throw new Error(`Missing scenario page contribution: ${page}`)
  }
  return registered
}
