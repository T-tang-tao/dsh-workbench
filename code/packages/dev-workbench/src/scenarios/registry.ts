import type { EntryCard, ScenarioTaskEntry } from './entry-card.js'

/** Static scenario metadata. A scenario is a UI/capability contribution, not an authorization boundary. */
export interface ScenarioNavigationPage {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly group: string
  readonly order: number
  readonly icon: string
  readonly needsEnvironment?: boolean
}

/** References only, never grants tool or execution permission. */
export interface ScenarioCapabilities {
  readonly presets: readonly string[]
  readonly skills: readonly string[]
  readonly prompts: readonly string[]
  readonly workflowKinds: readonly string[]
  readonly entryCards: readonly string[]
  readonly tools: readonly string[]
}

export interface ScenarioLaunch {
  readonly defaultWorkflowKind?: string
  readonly defaultStages?: EntryCard['stages']
  readonly title: string
  readonly placeholder: string
  readonly expected: readonly string[]
  readonly boundary: string
}

/** Existing browser handoff references; the prompt catalog and permission service remain authoritative. */
export interface ScenarioClientHandoff {
  readonly id: string
  readonly preset: string
  readonly prompt: string
}

export interface ScenarioDefinition {
  readonly id: string
  readonly version: number
  readonly label: string
  readonly description: string
  readonly pages: readonly string[]
  readonly entry: string
  readonly dependencies?: readonly string[]
  readonly agents?: readonly string[]
  readonly navigation?: readonly ScenarioNavigationPage[]
  readonly capabilities?: ScenarioCapabilities
  readonly launch?: ScenarioLaunch
  readonly sourceAssets?: readonly string[]
  readonly taskEntries?: readonly ScenarioTaskEntry[]
  readonly clientHandoffs?: readonly ScenarioClientHandoff[]
}

/** The navigation contribution is the single source of built-in page IDs. */
export function defineScenario<const T extends Omit<ScenarioDefinition, 'pages'> & { readonly navigation: readonly ScenarioNavigationPage[] }>(input: T): T & { readonly pages: readonly T['navigation'][number]['id'][] } {
  return { ...input, pages: input.navigation.map(page => page.id) as T['navigation'][number]['id'][] }
}

export class ScenarioRegistry {
  private readonly definitions = new Map<string, ScenarioDefinition>()
  private readonly owners = new Map<string, string>()
  private readonly assetOwners = new Map<string, string>()
  private readonly taskOwners = new Map<string, string>()

  constructor(definitions: readonly ScenarioDefinition[]) {
    for (const input of definitions) {
      if (!/^[a-z][a-z0-9-]*$/.test(input.id) || !Number.isSafeInteger(input.version) || input.version < 1) throw new Error(`Invalid scenario: ${input.id}`)
      if (this.definitions.has(input.id)) throw new Error(`Duplicate scenario: ${input.id}`)
      if (!input.label.trim() || !input.description.trim() || !input.pages.length || !input.pages.includes(input.entry)) throw new Error(`Invalid scenario entry: ${input.id}`)
      if (input.navigation && (input.navigation.length !== input.pages.length || input.navigation.some(page => !input.pages.includes(page.id) || !page.label.trim() || !page.description.trim() || !page.group.trim() || !page.icon.trim() || !Number.isFinite(page.order)) || new Set(input.navigation.map(page => page.id)).size !== input.navigation.length)) throw new Error(`Invalid scenario navigation: ${input.id}`)
      if (input.launch && (!input.launch.title.trim() || !input.launch.placeholder.trim() || !input.launch.boundary.trim() || !input.launch.expected.length || input.launch.expected.some(item => !item.trim()))) throw new Error(`Invalid scenario launch: ${input.id}`)
      if (input.launch?.defaultWorkflowKind !== undefined && !input.capabilities?.workflowKinds.includes(input.launch.defaultWorkflowKind)) throw new Error(`Invalid scenario launch workflow kind: ${input.id}`)
      for (const [name, values] of Object.entries({ dependencies: input.dependencies ?? [], agents: input.agents ?? [], ...(input.capabilities ?? {}) })) {
        if (values.some(value => !value.trim()) || new Set(values).size !== values.length) throw new Error(`Invalid or duplicate scenario ${name}: ${input.id}`)
      }
      for (const type of input.sourceAssets ?? []) {
        if (!/^[a-z][a-z0-9_-]*$/.test(type) || this.assetOwners.has(type)) throw new Error(`Invalid or duplicate scenario asset type: ${type}`)
        this.assetOwners.set(type, input.id)
      }
      const handoffIds = new Set<string>()
      for (const handoff of input.clientHandoffs ?? []) {
        if (!/^[a-z][a-z0-9-]*$/.test(handoff.id) || handoffIds.has(handoff.id) || !input.capabilities?.presets.includes(handoff.preset) || !/^client\.[a-z0-9.-]+$/.test(handoff.prompt)) throw new Error(`Invalid scenario client handoff: ${handoff.id}`)
        handoffIds.add(handoff.id)
      }
      const declaredEntries = input.capabilities?.entryCards ?? []
      const taskEntries = input.taskEntries ?? []
      if (taskEntries.length !== declaredEntries.length || new Set(declaredEntries).size !== declaredEntries.length) throw new Error(`Incomplete scenario task entries: ${input.id}`)
      for (const item of taskEntries) {
        const card = item.card
        if (!/^[a-z][a-z0-9-]*$/.test(card.id) || this.taskOwners.has(card.id) || !declaredEntries.includes(card.id) || !Number.isFinite(item.order) || !card.title.trim() || !card.description.trim() || !card.objective.includes('{project}') || !card.expected.length || card.stages[0] !== 'analysis' || !input.capabilities?.presets.includes(card.preset) || !input.capabilities?.workflowKinds.includes(card.kind)) throw new Error(`Invalid scenario task entry: ${card.id}`)
        this.taskOwners.set(card.id, input.id)
      }
      const definition = Object.freeze({ ...input, pages: Object.freeze([...input.pages]), dependencies: Object.freeze([...(input.dependencies ?? [])]), agents: Object.freeze([...(input.agents ?? [])]), ...(input.clientHandoffs ? { clientHandoffs: Object.freeze(input.clientHandoffs.map(handoff => Object.freeze({ ...handoff }))) } : {}), ...(input.taskEntries ? { taskEntries: Object.freeze(input.taskEntries.map(item => Object.freeze({ order: item.order, card: Object.freeze({ ...item.card, stages: Object.freeze([...item.card.stages]), expected: Object.freeze([...item.card.expected]) }) }))) } : {}), ...(input.sourceAssets ? { sourceAssets: Object.freeze([...input.sourceAssets]) } : {}), ...(input.launch ? { launch: Object.freeze({ ...input.launch, expected: Object.freeze([...input.launch.expected]), ...(input.launch.defaultStages ? { defaultStages: Object.freeze([...input.launch.defaultStages]) } : {}) }) } : {}), ...(input.navigation ? { navigation: Object.freeze(input.navigation.map(page => Object.freeze({ ...page }))) } : {}), ...(input.capabilities ? { capabilities: Object.freeze({ presets: Object.freeze([...input.capabilities.presets]), skills: Object.freeze([...input.capabilities.skills]), prompts: Object.freeze([...input.capabilities.prompts]), workflowKinds: Object.freeze([...input.capabilities.workflowKinds]), entryCards: Object.freeze([...input.capabilities.entryCards]), tools: Object.freeze([...input.capabilities.tools]) }) } : {}) })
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

  taskEntry(scenarioId: string, cardId: string): EntryCard | undefined {
    if (this.taskOwners.get(cardId) !== scenarioId) return undefined
    return this.get(scenarioId)?.taskEntries?.find(item => item.card.id === cardId)?.card
  }

  /** Stored provenance; an invalid old card must not grant a different scenario's capability. */
  resolveOrigin(entry: string): { scenario: ScenarioDefinition; card?: EntryCard } | undefined {
    const [id, cardId, ...extra] = entry.split(':')
    const scenario = this.get(id)
    if (!scenario || extra.length) return undefined
    if (cardId === undefined) return { scenario }
    const card = this.taskEntry(id, cardId)
    return card ? { scenario, card } : undefined
  }

  ownerOfAsset(assetType: string): ScenarioDefinition | undefined {
    const id = this.assetOwners.get(assetType)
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
