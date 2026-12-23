export type WorkbenchModeRoute = 'workspace' | 'agents' | 'settings' | 'progress' | 'project-init'

/** Host registration and route state are ownership, not session, operations. */
export function createWorkbenchMode(mount: () => () => void) {
  let restore: (() => void) | undefined
  let route: WorkbenchModeRoute = 'workspace'
  const listeners = new Set<() => void>()
  return {
    active: () => restore !== undefined,
    route: () => route,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    enter(next?: WorkbenchModeRoute) {
      if (!restore) restore = mount()
      if (next && next !== route) {
        route = next
        listeners.forEach(listener => listener())
      }
    },
    exit() {
      const dispose = restore
      restore = undefined
      dispose?.()
    },
  }
}
