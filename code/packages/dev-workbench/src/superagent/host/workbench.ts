import { formalRunRequirementExecutionSchema } from '../../shared/requirement-binding.ts'
import { readSourceRevision } from '../../shared/source-revision.ts'
import type { ProjectOption } from '../shared/api.ts'
import type { CapabilityView, ProjectContextRequest, ProjectContextView } from '../../shared/api.ts'
import type { RequirementActivationEvent, ContextCenterPort } from '../../shared/ports.ts'
import type { RawWorkbench, WorkbenchAsset, WorkbenchPort, WorkbenchProject, WorkbenchRun } from '../../shared/ports.ts'

export type { WorkbenchAsset, WorkbenchPort, WorkbenchProject, WorkbenchRun } from '../../shared/ports.ts'

/**
 * Narrow adapter onto the TestWorkbench module. It consumes the internal
 * registry port rather than resolving `ctx.get('testWorkbench')`; a missing
 * port now throws at registration time instead of silently degrading.
 */

export class WorkbenchAdapter implements WorkbenchPort {
  private readonly reported = new Set<string>()

  constructor(private readonly service: RawWorkbench | undefined, private readonly contextCenter?: ContextCenterPort) {}

  available(): boolean { return Boolean(this.service) }

  private signal(): AbortSignal { return new AbortController().signal }

  private report(scope: string, error: unknown): void {
    if (this.reported.has(scope)) return
    this.reported.add(scope)
    console.warn(`[superagent] workbench ${scope} failed:`, error)
  }

  async state(): Promise<{ workspaceRoot?: string; defaultProjectId?: string }> {
    if (!this.service) return {}
    try {
      const view = await this.service.workspace(this.signal())
      return {
        ...(typeof view.workspaceRoot === 'string' && view.workspaceRoot ? { workspaceRoot: view.workspaceRoot } : {}),
        ...(typeof view.defaultProjectId === 'string' && view.defaultProjectId ? { defaultProjectId: view.defaultProjectId } : {}),
      }
    } catch (error) {
      this.report('state', error)
      return {}
    }
  }

  async projects(): Promise<ProjectOption[]> {
    if (!this.service) return []
    try {
      const view = await this.service.workspace(this.signal())
      return projectOptionsOf(view)
    } catch (error) {
      this.report('projects', error)
      return []
    }
  }

  async summary(): Promise<{ projects: ProjectOption[]; workspaceRoot?: string; defaultProjectId?: string }> {
    if (!this.service) return { projects: [] }
    try {
      const view = await this.service.workspace(this.signal())
      return {
        projects: projectOptionsOf(view),
        ...(typeof view.workspaceRoot === 'string' && view.workspaceRoot ? { workspaceRoot: view.workspaceRoot } : {}),
        ...(typeof view.defaultProjectId === 'string' && view.defaultProjectId ? { defaultProjectId: view.defaultProjectId } : {}),
      }
    } catch (error) {
      this.report('summary', error)
      return { projects: [] }
    }
  }

  async project(projectId: string): Promise<WorkbenchProject | undefined> {
    if (!this.service) return undefined
    try {
      const raw = await this.service.project(projectId, this.signal())
      const view = raw?.project
      if (!view || typeof view.id !== 'string') return undefined
      return { id: view.id, name: view.name ?? view.id, projectRoot: view.projectRoot ?? view.path ?? '', projectPath: view.path, sourceCheckoutPath: raw?.sourceCheckoutPath }
    } catch (error) {
      this.report('project', error)
      return undefined
    }
  }

  async capabilityCatalog(): Promise<CapabilityView[]> {
    if (!this.service?.capabilityCatalog) return []
    try {
      return await this.service.capabilityCatalog(this.signal())
    } catch (error) {
      this.report('capability-catalog', error)
      return []
    }
  }

  async releaseTargetSnapshot(projectId: string) {
    if (!this.service?.releaseTargetSnapshot) throw new Error('Release target ledger is unavailable')
    return this.service.releaseTargetSnapshot(projectId)
  }

  async registeredRequirement(projectId: string, requirementId: string): Promise<string | undefined> {
    try {
      return await this.service?.registeredRequirement?.(projectId, requirementId)
    } catch (error) {
      this.report('requirement-registration', error)
      return undefined
    }
  }

  async activeRequirementBinding(projectId:string,requirementId:string){
    return this.service?.activeRequirementBinding?.(projectId,requirementId)
  }

  async assets(projectId: string): Promise<WorkbenchAsset | undefined> {
    if (!this.service) return undefined
    try {
      const view = await this.service.assets(projectId, this.signal())
      if (!view) return undefined
      return {
        requirements: arrayOf<Record<string, unknown>>(view.requirements).map(row => ({
          requirementId: String(row.id ?? row.requirementId ?? ''),
          title: String(row.title ?? ''),
          moduleId: typeof row.module === 'string' ? row.module : undefined,
          description: typeof row.description === 'string' ? row.description : undefined,
          acceptanceCriteria: arrayOf<Record<string, unknown>>(row.acceptanceCriteria).map(item => ({
            id: String(item.id ?? ''),
            text: String(item.text ?? ''),
          })),
          status: typeof row.status === 'string' ? row.status : undefined,
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
        })).filter(row => row.requirementId),
        proposals: arrayOf<Record<string, unknown>>(view.proposals).map(row => ({
          proposalId: String(row.id ?? row.proposalId ?? ''),
          title: String(row.title ?? ''),
          status: typeof row.status === 'string' ? row.status : undefined,
          description: typeof row.description === 'string' ? row.description : undefined,
          plan: typeof row.plan === 'string' ? row.plan : undefined,
          impact: typeof row.impact === 'string' ? row.impact : undefined,
          updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
          moduleId: typeof row.module === 'string' ? row.module : undefined,
        })).filter(row => row.proposalId),
        runs: arrayOf<Record<string, unknown>>(view.runs).map(run => ({
          taskId: String(run.taskId ?? run.id ?? ''),
          archiveComplete: Boolean(run.archiveComplete),
          effectivePass: Boolean(run.effectivePass),
        })).filter(run => run.taskId),
      }
    } catch (error) {
      this.report('assets', error)
      return undefined
    }
  }

  async context(request: ProjectContextRequest): Promise<ProjectContextView | undefined> {
    if (!this.contextCenter) return undefined
    return this.contextCenter.context(request)
  }

  async recoverActivationDeliveries(projectId: string): Promise<RequirementActivationEvent[]> {
    const raw = await this.service?.recoverActivationDeliveries?.(projectId)
    if (!raw || raw.ok !== true || !Array.isArray(raw.events)) return []
    return raw.events.flatMap(value => {
      if (!value || typeof value !== 'object') return []
      const event = value as Partial<RequirementActivationEvent> & { type?: string; deliveryProvider?: string }
      if (event.type !== 'activation.delivery_pending' || event.deliveryProvider !== 'superagent'
        || typeof event.eventId !== 'string' || !/^RVE-\d{8}$/.test(event.eventId)
        || typeof event.payloadHash !== 'string' || !/^[a-f0-9]{64}$/.test(event.payloadHash)
        || typeof event.requirementId !== 'string' || !event.requirementId
        || typeof event.requirementVersionId !== 'string' || !event.requirementVersionId
        || !Number.isSafeInteger(event.requirementRevision) || Number(event.requirementRevision) < 1
        || typeof event.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(event.contentHash)
        || typeof event.occurredAt !== 'string' || !Number.isFinite(Date.parse(event.occurredAt))) return []
      return [{ eventId: event.eventId, payloadHash: event.payloadHash, requirementId: event.requirementId,
        requirementVersionId: event.requirementVersionId, requirementRevision: event.requirementRevision!,
        contentHash: event.contentHash, occurredAt: event.occurredAt }]
    })
  }

  async acknowledgeActivationDelivery(projectId: string, event: RequirementActivationEvent, receiptId: string): Promise<boolean> {
    const raw = await this.service?.acknowledgeActivationDelivery?.(projectId, event, receiptId)
    return raw?.ok === true && raw.eventId === event.eventId && raw.payloadHash === event.payloadHash && raw.receiptId === receiptId
  }

  async run(taskId: string): Promise<WorkbenchRun | undefined> {
    if (!this.service?.task) return undefined
    try {
      const view = await this.service.task(taskId, this.signal())
      if (!view || view.taskId !== taskId) return undefined
      let archive: Record<string, unknown> | undefined
      if (view.archiveComplete === true && typeof view.projectId === 'string' && typeof view.runId === 'string'
        && this.service.runArchive) {
        try { archive = await this.service.runArchive(view.projectId, view.runId, this.signal()) }
        catch { /* missing/damaged archives are not formal evidence */ }
      }
      const confirmed = archive?.runId === view.runId && archive?.projectId === view.projectId
        && archive?.env === view.env && archive?.suite === view.suite
        && typeof view.environmentRevision === 'string' && archive?.envRevision === view.environmentRevision
        && archive?.archiveComplete === true
      const requirementExecution=formalRunRequirementExecutionSchema.safeParse(view.requirementExecution)
      return {
        taskId: String(view.taskId ?? taskId),
        projectId: typeof view.projectId === 'string' ? view.projectId : undefined,
        status: typeof view.status === 'string' ? view.status : undefined,
        environmentOverride: Boolean(view.environmentOverride || archive?.environmentOverride),
        environment: typeof view.env === 'string' && view.env && typeof view.environmentRevision === 'string'
          && /^[a-f0-9]{64}$/.test(view.environmentRevision) ? { id: view.env, revision: view.environmentRevision } : undefined,
        sourceRevision: readRevision(view.sourceRevision),
        ...(confirmed&&view.effectivePass===true&&archive?.effectivePass===true&&readRevision(view.sourceRevision)&&requirementExecution.success&&requirementExecution.data.verified?{requirementExecution:requirementExecution.data}:{}),
        ...(confirmed && Array.isArray(archive?.passedCases) && archive.passedCases.length <= 1024 ? {
          passedCases: archive.passedCases.flatMap(item => {
            if (!item || typeof item.caseId !== 'string' || !item.caseId || !Array.isArray(item.acceptanceCriteria)
              || !Array.isArray(item.requirementIds) || !item.acceptanceCriteria.every((value: unknown) => typeof value === 'string')
              || !item.requirementIds.every((value: unknown) => typeof value === 'string')) return []
            return [{ caseId: item.caseId, acceptanceCriteria: item.acceptanceCriteria as string[], requirementIds: item.requirementIds as string[] }]
          }),
        } : {}),
        archiveComplete: view.archiveComplete === true && confirmed,
        effectivePass: view.effectivePass === true && confirmed && archive?.effectivePass === true,
      }
    } catch (error) {
      this.report('run', error)
      return undefined
    }
  }
}

function readRevision(value: unknown): WorkbenchRun['sourceRevision'] { return readSourceRevision(value) }

function arrayOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : []
}

function projectOptionsOf(view: { projects?: { id?: string; name?: string; projectRoot?: string; path?: string }[] }): ProjectOption[] {
  return (view.projects ?? [])
    .filter((item): item is { id: string; name?: string; projectRoot?: string; path?: string } => typeof item.id === 'string')
    .map(item => ({
      id: item.id,
      name: item.name ?? item.id,
      projectRoot: item.projectRoot ?? item.path ?? '',
    }))
}
