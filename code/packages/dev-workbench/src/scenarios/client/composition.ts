import type { ScenarioRegistry } from '../registry.js'

/** The composition root registers one contribution per scenario. No central business page map. */
export function composeScenarioPages<Page extends { readonly id: string; readonly render: (...args: never[]) => unknown; readonly refreshable: boolean; readonly assetPolling: boolean }>(
  registry: ScenarioRegistry,
  contributions: readonly { readonly id: string; readonly pages: readonly Page[] }[],
): ReadonlyMap<string, Page> {
  const registered = new Map<string, Page>()
  const contributed = new Set<string>()
  for (const contribution of contributions) {
    const definition = registry.get(contribution.id)
    if (!definition || contributed.has(contribution.id)) throw new Error(`Unknown or duplicate scenario contribution: ${contribution.id}`)
    contributed.add(contribution.id)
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
