import type { ScenarioRegistry } from './registry.js'

/** Host business configuration, separate from the browser's display preferences. */
export interface ScenarioCompositionRequest {
  workspaceRoot: string
  projectId?: string
}

export interface ScenarioCompositionWrite extends ScenarioCompositionRequest {
  expectedWorkspaceRevision: number
  expectedProjectRevision: number
  /** null = registry defaults at workspace scope, inherit at project scope. */
  requestedIds: string[] | null
}

export interface ScenarioCompositionRecord {
  schemaVersion: 1
  workspaceRoot: string
  projectId: string
  revision: number
  requestedIds: string[] | null
  updatedAt: string
}

export interface ScenarioCompositionView {
  workspaceRoot: string
  projectId: string
  workspaceRevision: number
  projectRevision: number
  workspaceRequestedIds: string[] | null
  projectRequestedIds: string[] | null
  effectiveRequestedIds: string[]
  enabled: string[]
  inherited: boolean
  diagnostics: string[]
  scenarioVersions: { id: string; version: number }[]
}

export interface ScenarioCompositionStore {
  get(key: string): ScenarioCompositionRecord | undefined
  put(key: string, record: ScenarioCompositionRecord): Promise<unknown>
}

const scopeKey = (workspaceRoot: string, projectId: string): string => JSON.stringify([workspaceRoot, projectId])
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id)
const validRevision = (revision: unknown): revision is number => typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
const maxRequestedIds = 128
const copyIds = (ids: string[] | null | undefined): string[] | null => ids == null ? null : [...ids]

function assertScope(workspaceRoot: string, projectId: string): void {
  if (typeof workspaceRoot !== 'string' || !workspaceRoot.trim() || typeof projectId !== 'string' || projectId.length > 256 || projectId.trim() !== projectId) throw new Error('Invalid scenario composition scope')
}

/** One serialized writer per Host storage domain; clients compare both revisions. */
export class ScenarioCompositionService {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(private readonly registry: ScenarioRegistry, private readonly store: ScenarioCompositionStore) {}

  private record(workspaceRoot: string, projectId: string): ScenarioCompositionRecord | undefined {
    const record = this.store.get(scopeKey(workspaceRoot, projectId))
    if (!record) return undefined
    if (record.workspaceRoot !== workspaceRoot || record.projectId !== projectId) throw new Error('Scenario composition scope mismatch')
    if (record.schemaVersion !== 1 || !validRevision(record.revision) || record.revision < 1 || (record.requestedIds !== null && (!Array.isArray(record.requestedIds) || record.requestedIds.some(id => !validId(id))))) {
      throw new Error('Invalid persisted scenario composition')
    }
    return record
  }

  read(workspaceRoot: string, projectId = ''): ScenarioCompositionView {
    assertScope(workspaceRoot, projectId)
    const workspace = this.record(workspaceRoot, '')
    const project = projectId ? this.record(workspaceRoot, projectId) : undefined
    const workspaceRequestedIds = copyIds(workspace?.requestedIds)
    const projectRequestedIds = copyIds(project?.requestedIds)
    const inherited = !!projectId && projectRequestedIds === null
    const requested = projectRequestedIds ?? workspaceRequestedIds
    const effectiveRequestedIds = requested === null ? this.registry.list().map(item => item.id) : [...new Set(requested)]
    const result = this.registry.resolveEnabled(effectiveRequestedIds)
    return {
      workspaceRoot, projectId,
      workspaceRevision: workspace?.revision ?? 0,
      projectRevision: project?.revision ?? 0,
      workspaceRequestedIds, projectRequestedIds, effectiveRequestedIds,
      enabled: [...result.enabled], inherited, diagnostics: [...result.diagnostics],
      scenarioVersions: this.registry.list().filter(item => result.enabled.includes(item.id)).map(({ id, version }) => ({ id, version })),
    }
  }

  write(request: ScenarioCompositionWrite, validateScope: () => Promise<void> = async () => {}): Promise<ScenarioCompositionView> {
    // Capture mutable client data before enqueuing a write.
    const input = { ...request, requestedIds: Array.isArray(request.requestedIds) ? [...request.requestedIds] : request.requestedIds }
    const result = this.queue.then(async () => {
      const workspaceRoot = input.workspaceRoot
      const projectId = input.projectId ?? ''
      assertScope(workspaceRoot, projectId)
      await validateScope()
      const current = this.read(workspaceRoot, projectId)
      if (!validRevision(input.expectedWorkspaceRevision) || !validRevision(input.expectedProjectRevision) || input.expectedWorkspaceRevision !== current.workspaceRevision || input.expectedProjectRevision !== current.projectRevision) {
        throw new Error(`Scenario composition revision conflict: workspace=${current.workspaceRevision}, project=${current.projectRevision}`)
      }
      const requested = input.requestedIds
      if (requested !== null && (!Array.isArray(requested) || requested.length > maxRequestedIds || requested.some(id => !validId(id)))) throw new Error('Invalid scenario IDs')
      const previous = projectId ? current.effectiveRequestedIds : current.workspaceRequestedIds ?? []
      const unknownIds = new Set(previous.filter(id => !this.registry.get(id)))
      if (requested?.some(id => !this.registry.get(id) && !unknownIds.has(id))) throw new Error('Unknown scenario ID')
      // Older clients may only send known IDs. Only an explicit reset discards unknown IDs.
      const nextIds = requested === null ? null : [...new Set([...requested, ...unknownIds])]
      if (nextIds && nextIds.length > maxRequestedIds) throw new Error('Invalid scenario IDs')
      const nextRevision = (projectId ? current.projectRevision : current.workspaceRevision) + 1
      if (!validRevision(nextRevision)) throw new Error('Scenario composition revision exhausted')
      const record: ScenarioCompositionRecord = {
        schemaVersion: 1, workspaceRoot, projectId,
        revision: nextRevision, requestedIds: nextIds, updatedAt: new Date().toISOString(),
      }
      await this.store.put(scopeKey(workspaceRoot, projectId), record)
      return this.read(workspaceRoot, projectId)
    })
    this.queue = result.catch(() => {})
    return result
  }

  async drain(): Promise<void> { await this.queue }
}
