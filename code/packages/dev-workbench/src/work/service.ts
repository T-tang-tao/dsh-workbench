import { createHash, randomUUID } from 'node:crypto'
import { workCreateSchema, workListSchema, workRecordSchema, workUpdateSchema } from './model.ts'
import type { Work, WorkCreateRequest, WorkCreateResult, WorkListRequest, WorkRecord, WorkUpdateRequest } from './model.ts'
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
  return structuredClone(work)
}

/** Work application services serialize writes and use storage CAS for revision-checked updates. */
export class WorkService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly repository: WorkRepositoryPort, private readonly now: () => string = () => new Date().toISOString()) {}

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

      const at = this.now()
      const record = workRecordSchema.parse({
        workId: randomUUID(),
        ...data,
        status: 'draft',
        projectLinks: [],
        createdAt: at,
        updatedAt: at,
        revision: 1,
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
}
