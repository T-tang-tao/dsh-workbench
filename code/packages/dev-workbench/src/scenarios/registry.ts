/** Static scenario metadata. A scenario is a UI/capability contribution, not an authorization boundary. */
export interface ScenarioDefinition {
  readonly id: string
  readonly version: number
  readonly label: string
  readonly description: string
  readonly pages: readonly string[]
  readonly entry: string
  readonly dependencies?: readonly string[]
  readonly agents?: readonly string[]
}

export class ScenarioRegistry {
  private readonly definitions = new Map<string, ScenarioDefinition>()
  private readonly owners = new Map<string, string>()

  constructor(definitions: readonly ScenarioDefinition[]) {
    for (const input of definitions) {
      if (!/^[a-z][a-z0-9-]*$/.test(input.id) || !Number.isSafeInteger(input.version) || input.version < 1) throw new Error(`Invalid scenario: ${input.id}`)
      if (this.definitions.has(input.id)) throw new Error(`Duplicate scenario: ${input.id}`)
      if (!input.label.trim() || !input.description.trim() || !input.pages.length || !input.pages.includes(input.entry)) throw new Error(`Invalid scenario entry: ${input.id}`)
      const definition = Object.freeze({ ...input, pages: Object.freeze([...input.pages]), dependencies: Object.freeze([...(input.dependencies ?? [])]), agents: Object.freeze([...(input.agents ?? [])]) })
      for (const page of definition.pages) {
        if (!/^[a-z][a-z0-9-]*$/.test(page) || this.owners.has(page)) throw new Error(`Invalid or duplicate scenario page: ${page}`)
        this.owners.set(page, definition.id)
      }
      this.definitions.set(definition.id, definition)
    }
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const visit = (id: string): void => {
      if (visiting.has(id)) throw new Error(`Scenario dependency cycle: ${id}`)
      if (visited.has(id)) return
      const definition = this.definitions.get(id)
      if (!definition) throw new Error(`Unknown scenario dependency: ${id}`)
      visiting.add(id)
      for (const dependency of definition.dependencies ?? []) visit(dependency)
      visiting.delete(id)
      visited.add(id)
    }
    for (const id of this.definitions.keys()) visit(id)
  }

  list(): readonly ScenarioDefinition[] { return [...this.definitions.values()] }
  get(id: string): ScenarioDefinition | undefined { return this.definitions.get(id) }
  ownerOf(page: string): ScenarioDefinition | undefined {
    const id = this.owners.get(page)
    return id === undefined ? undefined : this.definitions.get(id)
  }

  /** Undefined = legacy default (all); [] = explicit none. Unknown and invalid preferences are diagnostic. */
  resolveEnabled(config: unknown): { enabled: readonly string[]; diagnostics: readonly string[] } {
    if (config === undefined) return { enabled: [...this.definitions.keys()], diagnostics: [] }
    if (!Array.isArray(config) || config.some(id => typeof id !== 'string')) {
      return { enabled: [...this.definitions.keys()], diagnostics: ['Invalid scenario preference; using defaults'] }
    }
    const requested = new Set<string>(config as string[])
    const diagnostics: string[] = []
    for (const id of requested) if (!this.definitions.has(id)) diagnostics.push(`Unknown scenario: ${id}`)
    const available = new Set<string>()
    const canEnable = (id: string): boolean => {
      if (available.has(id)) return true
      const definition = this.definitions.get(id)
      if (!definition || !requested.has(id)) return false
      if (!(definition.dependencies ?? []).every(canEnable)) return false
      available.add(id)
      return true
    }
    for (const id of this.definitions.keys()) {
      if (requested.has(id) && !canEnable(id)) diagnostics.push(`Missing enabled dependency: ${id}`)
    }
    return { enabled: [...this.definitions.keys()].filter(id => available.has(id)), diagnostics }
  }
}
