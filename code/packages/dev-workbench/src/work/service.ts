import { createHash, randomUUID } from 'node:crypto'
import { assertWorkTransition, projectWorksListSchema, workCreateSchema, workListSchema, workProjectLinkCreateSchema, workProjectLinkSchema, workProjectUnlinkSchema, workRecordSchema, workSchema, workTransitionSchema, workUpdateSchema } from './model.ts'
import { projectLegacyTicketLinks } from './legacy-ticket-adapter.ts'
import { projectLegacyPlans } from './legacy-plan-adapter.ts'
import type { LegacyPlanProjection } from './legacy-plan-adapter.ts'
import type { LegacyTicketSnapshot } from '../shared/ports.ts'
import type { ProjectWorksListRequest, Work, WorkCreateRequest, WorkCreateResult, WorkListRequest, WorkProjectLinkCreateRequest, WorkProjectUnlinkRequest, WorkRecord, WorkTransitionRequest, WorkTicketLink, WorkUpdateRequest } from './model.ts'
import type { WorkRepositoryPort } from './repository.ts'

export class WorkServiceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'WorkServiceError'
  }
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

function publicWork(record: WorkRecord): Work {
  const { creationKeyHash: _key, creationPayloadHash: _payload, ...work } = record
  // Older Work rows predate statusHistory; schema defaults them to an empty audit trail.
  return structuredClone(workSchema.parse({ ...work, statusHistory: work.statusHistory ?? [] }))
}

/** Work application services serialize writes and use storage CAS for revision-checked updates. */
export class WorkService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly repository: WorkRepositoryPort, private readonly now: () => string = () => new Date().toISOString(), private readonly projectExists: (projectId: string) => Promise<boolean> = async () => true, private readonly legacyTickets: () => Promise<LegacyTicketSnapshot[]> = async () => []) {}

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action)
    this.queue = result.catch(() => undefined)
    return result
  }

  async create(input: WorkCreateRequest): Promise<WorkCreateResult> {
    return this.serial(async () => {
      const request = workCreateSchema.parse(input)
      const data = {
        title: request.title,
        goal: request.goal,
        description: request.description ?? '',
        priority: request.priority ?? 'normal',
        origin: request.origin ?? { kind: 'manual', entry: 'global' },
        createdBy: request.createdBy ?? 'user',
        labels: request.labels ?? [],
        ...(request.dueAt ? { dueAt: request.dueAt } : {}),
        ...(request.owner ? { owner: request.owner } : {}),
      }
      const creationKeyHash = hash(request.idempotencyKey)
      const creationPayloadHash = hash(JSON.stringify(data))
      const existing = this.repository.findByCreationKeyHash(creationKeyHash)
      if (existing) {
        if (existing.creationPayloadHash !== creationPayloadHash) {
          throw new WorkServiceError('WORK_IDEMPOTENCY_CONFLICT', 'Idempotency key was already used with a different Work payload')
        }
        return { work: publicWork(existing), replayed: true }
      }

      const sourceRef = request.origin?.sourceRef
      if (sourceRef && !await this.projectExists(sourceRef.projectId)) {
        throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Source Project is not registered or accessible: ' + sourceRef.projectId)
      }
      const at = this.now()
      const workId = randomUUID()
      const projectLinks = sourceRef ? [workProjectLinkSchema.parse({
        linkId: randomUUID(),
        workId,
        projectId: sourceRef.projectId,
        relationType: 'source',
        isPrimary: false,
        linkedAt: at,
        linkedBy: data.createdBy,
        revision: 1,
      })] : []
      const record = workRecordSchema.parse({
        workId,
        ...data,
        status: 'draft',
        projectLinks,
        createdAt: at,
        updatedAt: at,
        revision: 1,
        statusHistory: [{
          eventId: randomUUID(),
          from: null,
          to: 'draft',
          reason: '创建 Work',
          changedBy: data.createdBy,
          changedAt: at,
          revision: 1,
        }],
        creationKeyHash,
        creationPayloadHash,
      })
      await this.repository.put(record)
      return { work: publicWork(record), replayed: false }
    })
  }

  async get(workId: string): Promise<Work | null> {
    const id = String(workId ?? '').trim()
    if (!id) throw new WorkServiceError('WORK_INVALID_ID', 'workId is required')
    const record = this.repository.get(id)
    return record ? publicWork(record) : null
  }

  async list(input: WorkListRequest = {}): Promise<Work[]> {
    const request = workListSchema.parse(input)
    return this.repository.all()
      .filter(record => !request.status || record.status === request.status)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }

  async update(input: WorkUpdateRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workUpdateSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }

      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        const next: Record<string, unknown> = {
          ...stored,
          updatedAt: this.now(),
          revision: stored.revision + 1,
        }
        for (const key of ['title', 'goal', 'description', 'priority', 'labels'] as const) {
          if (request[key] !== undefined) next[key] = request[key]
        }
        if (Object.hasOwn(request, 'dueAt')) {
          if (request.dueAt === null) delete next.dueAt
          else next.dueAt = request.dueAt
        }
        if (Object.hasOwn(request, 'owner')) {
          if (request.owner === null) delete next.owner
          else next.owner = request.owner
        }
        return workRecordSchema.parse(next)
      })
      return publicWork(updated)
    })
  }
  /** Link a registered Project to a Work; the Work row is the single atomic source of truth. */
  async linkProject(input: WorkProjectLinkCreateRequest, linkedBy = 'user'): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectLinkCreateSchema.parse(input)
      if (!await this.projectExists(request.projectId)) throw new WorkServiceError('WORK_PROJECT_NOT_FOUND', 'Project is not registered or accessible: ' + request.projectId)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_ALREADY_LINKED', 'Project is already linked to this Work')
      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        const at = this.now()
        const links = stored.projectLinks.map(link => request.isPrimary && link.isPrimary
          ? workProjectLinkSchema.parse({ ...link, relationType: 'context', isPrimary: false, revision: link.revision + 1 })
          : link)
        const link = workProjectLinkSchema.parse({
          linkId: randomUUID(), workId: request.workId, projectId: request.projectId,
          relationType: request.relationType, isPrimary: request.isPrimary, linkedAt: at, linkedBy, revision: 1,
        })
        return workRecordSchema.parse({ ...stored, projectLinks: [...links, link], updatedAt: at, revision: stored.revision + 1 })
      })
      return publicWork(updated)
    })
  }

  /** Unlink one Project without deleting the Work or its history. */
  async unlinkProject(input: WorkProjectUnlinkRequest): Promise<Work> {
    return this.serial(async () => {
      const request = workProjectUnlinkSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + current.revision)
      if (!current.projectLinks.some(link => link.projectId === request.projectId)) throw new WorkServiceError('WORK_PROJECT_LINK_NOT_FOUND', 'Project is not linked to this Work')
      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedWorkRevision) throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedWorkRevision + ', current ' + stored.revision)
        return workRecordSchema.parse({ ...stored, projectLinks: stored.projectLinks.filter(link => link.projectId !== request.projectId), updatedAt: this.now(), revision: stored.revision + 1 })
      })
      return publicWork(updated)
    })
  }

  /** Project-side view is a query over the same Work records, never a copied Project task list. */
  async listProjectWorks(input: ProjectWorksListRequest): Promise<Work[]> {
    const request = projectWorksListSchema.parse(input)
    return this.repository.all()
      .filter(record => record.projectLinks.some(link => link.projectId === request.projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, request.limit ?? 50)
      .map(publicWork)
  }
  /** Read-only projection over legacy Ticket records; this method never writes to either domain. */
  async listTicketLinks(workId: string): Promise<WorkTicketLink[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId)) accessibleProjectLinks.push(link)
    }
    return projectLegacyTicketLinks({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
  }

  /** Read-only legacy Plan/Step projection. It reuses the exact Ticket association rules and never persists or mutates either domain. */
  async listLegacyPlans(workId: string): Promise<LegacyPlanProjection[]> {
    const work = await this.get(workId)
    if (!work) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + workId)
    const accessibleProjectLinks: Work['projectLinks'] = []
    for (const link of work.projectLinks) {
      if (await this.projectExists(link.projectId)) accessibleProjectLinks.push(link)
    }
    return projectLegacyPlans({ ...work, projectLinks: accessibleProjectLinks }, await this.legacyTickets())
  }

  /** Transition Work business state with mandatory rationale and an atomic append-only history entry. */
  async transition(input: WorkTransitionRequest, changedBy = 'user', completionGateSatisfied = false): Promise<Work> {
    return this.serial(async () => {
      const request = workTransitionSchema.parse(input)
      const current = this.repository.get(request.workId)
      if (!current) throw new WorkServiceError('WORK_NOT_FOUND', 'Work not found: ' + request.workId)
      if (current.revision !== request.expectedRevision) {
        throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + current.revision)
      }
      if (request.to === 'completed' && !completionGateSatisfied) {
        throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', 'Work cannot be completed until the Plan/Step/Artifact/Decision completion gate is satisfied')
      }
      try {
        assertWorkTransition(current.status, request.to, completionGateSatisfied)
      } catch {
        throw new WorkServiceError('WORK_INVALID_TRANSITION', 'Invalid Work state transition: ' + current.status + ' -> ' + request.to)
      }

      const updated = await this.repository.update(request.workId, stored => {
        if (stored.revision !== request.expectedRevision) {
          throw new WorkServiceError('WORK_REVISION_CONFLICT', 'Work revision conflict: expected ' + request.expectedRevision + ', current ' + stored.revision)
        }
        if (request.to === 'completed' && !completionGateSatisfied) {
          throw new WorkServiceError('WORK_COMPLETION_GATE_REQUIRED', 'Work cannot be completed until the completion gate is satisfied')
        }
        try {
          assertWorkTransition(stored.status, request.to, completionGateSatisfied)
        } catch {
          throw new WorkServiceError('WORK_INVALID_TRANSITION', 'Invalid Work state transition: ' + stored.status + ' -> ' + request.to)
        }
        const at = this.now()
        const revision = stored.revision + 1
        return workRecordSchema.parse({
          ...stored,
          status: request.to,
          statusHistory: [
            ...(stored.statusHistory ?? []),
            {
              eventId: randomUUID(),
              from: stored.status,
              to: request.to,
              reason: request.reason,
              changedBy,
              changedAt: at,
              revision,
            },
          ],
          updatedAt: at,
          revision,
        })
      })
      return publicWork(updated)
    })
  }

}
