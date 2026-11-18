/**
 * Internal service registry for the single DSH Workbench plugin.
 *
 * TestWorkbench and SuperAgent are internal business modules of the same
 * package. They collaborate through these typed ports instead of resolving
 * each other through Cordis `ctx.get`. Only DSH platform services remain on
 * `ctx.get` (storageDomain, tools, sessionController, ...).
 */
export class InternalRegistry {
  private readonly services = new Map<string, unknown>()

  provide<T>(key: string, service: T): void {
    if (this.services.has(key)) throw new Error(`Internal service already provided: ${key}`)
    this.services.set(key, service)
  }

  /** Replace a lifecycle-scoped read port when its owning module is reinitialized. */
  set<T>(key: string, service: T): void {
    this.services.set(key, service)
  }

  require<T>(key: string): T {
    const service = this.services.get(key)
    if (service === undefined) throw new Error(`Internal service missing: ${key}`)
    return service as T
  }

  has(key: string): boolean {
    return this.services.has(key)
  }
}

/** One registry per plugin instance; both host modules import this singleton. */
export const internalRegistry = new InternalRegistry()
