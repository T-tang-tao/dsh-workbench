import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const workStatusSchema = z.enum([
  'draft',
  'ready',
  'in_progress',
  'waiting_human',
  'blocked',
  'completed',
  'canceled',
  'failed',
])
export const workPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent'])
export const workRelationTypeSchema = z.enum(['primary', 'context', 'affected', 'source', 'delivery'])

export const workOriginSchema = z.object({
  kind: z.string().trim().min(1).max(64),
  entry: z.string().trim().max(128).optional(),
  sourceType: z.string().trim().max(64).optional(),
  sourceId: z.string().trim().max(256).optional(),
  sourceRevision: z.string().trim().max(128).optional(),
  sessionId: z.string().trim().max(256).optional(),
}).strict()

export const workProjectLinkSchema = z.object({
  projectId: z.string().trim().min(1).max(256),
  relationType: workRelationTypeSchema,
  isPrimary: z.boolean(),
  linkedAt: z.string(),
  linkedBy: z.string(),
  revision: z.number().int().positive(),
}).strict()

export const workStatusHistoryEntrySchema = z.object({
  eventId: z.string().uuid(),
  from: workStatusSchema.nullable(),
  to: workStatusSchema,
  reason: z.string().trim().min(1).max(1000),
  changedBy: z.string().trim().min(1).max(256),
  changedAt: z.string().min(1),
  revision: z.number().int().positive(),
}).strict()

export const workSchema = z.object({
  workId: z.string().uuid(),
  title: z.string().min(1).max(200),
  goal: z.string().min(1).max(5000),
  description: z.string().max(10000),
  status: workStatusSchema,
  priority: workPrioritySchema,
  origin: workOriginSchema,
  projectLinks: z.array(workProjectLinkSchema),
  activePlanId: z.string().optional(),
  createdBy: z.string().min(1).max(256),
  createdAt: z.string(),
  updatedAt: z.string(),
  revision: z.number().int().positive(),
  /** Append-only state history stored on the Work row for atomic state + audit updates. */
  statusHistory: z.array(workStatusHistoryEntrySchema).default([]),
  labels: z.array(z.string().min(1).max(50)),
  dueAt: z.string().optional(),
  owner: z.string().min(1).max(256).optional(),
}).strict()

// Idempotency metadata is stored with the Work row so a create is one durable write.
export const workRecordSchema = workSchema.extend({
  creationKeyHash: z.string().length(64),
  creationPayloadHash: z.string().length(64),
})

const labelsSchema = z.array(z.string().trim().min(1).max(50)).max(30)
  .refine(labels => new Set(labels).size === labels.length, 'labels must be unique')

export const workCreateSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(200),
  title: z.string().trim().min(1).max(200),
  goal: z.string().trim().min(1).max(5000),
  description: z.string().max(10000).optional(),
  priority: workPrioritySchema.optional(),
  origin: workOriginSchema.optional(),
  createdBy: z.string().trim().min(1).max(256).optional(),
  labels: labelsSchema.optional(),
  dueAt: z.string().max(64).refine(value => Number.isFinite(Date.parse(value)), 'dueAt must be a valid date-time').optional(),
  owner: z.string().trim().min(1).max(256).optional(),
}).strict()

export const workUpdateSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  goal: z.string().trim().min(1).max(5000).optional(),
  description: z.string().max(10000).optional(),
  priority: workPrioritySchema.optional(),
  labels: labelsSchema.optional(),
  dueAt: z.string().max(64).refine(value => Number.isFinite(Date.parse(value)), 'dueAt must be a valid date-time').nullable().optional(),
  owner: z.string().trim().min(1).max(256).nullable().optional(),
}).strict().refine(
  value => ['title', 'goal', 'description', 'priority', 'labels', 'dueAt', 'owner'].some(key => Object.hasOwn(value, key)),
  'at least one Work field must be changed',
)

export const workTransitionSchema = z.object({
  workId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  to: workStatusSchema,
  reason: z.string().trim().min(1).max(1000),
}).strict()

export const workListSchema = z.object({
  status: workStatusSchema.optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict()

export type WorkStatus = z.infer<typeof workStatusSchema>
export type WorkPriority = z.infer<typeof workPrioritySchema>
export type WorkOrigin = z.infer<typeof workOriginSchema>
export type Work = z.infer<typeof workSchema>
export type WorkRecord = z.infer<typeof workRecordSchema>
export type WorkCreateRequest = z.infer<typeof workCreateSchema>
export type WorkUpdateRequest = z.infer<typeof workUpdateSchema>
export type WorkListRequest = z.infer<typeof workListSchema>
export type WorkStatusHistoryEntry = z.infer<typeof workStatusHistoryEntrySchema>
export type WorkTransitionRequest = z.infer<typeof workTransitionSchema>
export interface WorkCreateResult { work: Work; replayed: boolean }

const transitions: Record<WorkStatus, readonly WorkStatus[]> = {
  draft: ['ready', 'canceled'],
  ready: ['in_progress', 'canceled'],
  in_progress: ['waiting_human', 'blocked', 'completed', 'canceled', 'failed'],
  waiting_human: ['in_progress', 'blocked', 'canceled'],
  blocked: ['in_progress', 'canceled'],
  completed: [],
  canceled: [],
  failed: ['ready'],
}

/** The completion gate must be supplied by the Plan/Step/Decision layer, not by an Agent reply. */
export function canTransitionWork(from: WorkStatus, to: WorkStatus, completionGateSatisfied = false): boolean {
  if (to === 'completed' && !completionGateSatisfied) return false
  return transitions[from].includes(to)
}

export function assertWorkTransition(from: WorkStatus, to: WorkStatus, completionGateSatisfied = false): void {
  if (!canTransitionWork(from, to, completionGateSatisfied)) {
    throw new Error('Invalid Work state transition: ' + from + ' -> ' + to)
  }
}

export const workDomain = defineDomain({
  name: 'dev_workbench_works',
  version: 1,
  tables: {
    works: domainTable(workRecordSchema),
  },
})
