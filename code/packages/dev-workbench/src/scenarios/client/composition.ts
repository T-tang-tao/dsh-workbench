import type { ScenarioNavigationPage, ScenarioRegistry } from '../registry.js'

/** Validate the pure navigation contract at the composition boundary, including legacy route reservations. */
export function validateScenarioNavigation(
  pages: readonly ScenarioNavigationPage[],
  reservedIds: readonly string[],
  groupIds: readonly string[],
  icons: Readonly<Record<string, unknown>>,
): void {
  const reserved = new Set(reservedIds)
  const groups = new Set(groupIds)
  const seen = new Set<string>()
  for (const page of pages) {
    if (reserved.has(page.id) || seen.has(page.id)) throw new Error(`Scenario navigation ID conflicts: ${page.id}`)
    if (!groups.has(page.group)) throw new Error(`Unknown scenario navigation group: ${page.group}`)
    if (!Object.hasOwn(icons, page.icon) || !icons[page.icon]) throw new Error(`Unknown scenario navigation icon: ${page.icon}`)
    seen.add(page.id)
  }
}

interface PageContract {
  readonly id: string
  readonly render: (...args: never[]) => unknown
  readonly refreshable: boolean
  readonly assetPolling: boolean
}

/** Generic static composition: no React dependency, no secondary routing/authorization system. */
export function registerScenarioPages<T extends PageContract>(
  registry: ScenarioRegistry,
  contributions: readonly { readonly id: string; readonly pages: readonly T[] }[],
): ReadonlyMap<string, Readonly<T>> {
  const registered = new Map<string, Readonly<T>>()
  const seen = new Set<string>()
  for (const contribution of contributions) {
    const definition = registry.get(contribution.id)
    if (!definition || seen.has(contribution.id)) throw new Error(`Unknown or duplicate scenario contribution: ${contribution.id}`)
    seen.add(contribution.id)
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
