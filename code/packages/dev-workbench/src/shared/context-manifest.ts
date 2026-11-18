import { createHash } from 'node:crypto'
import { z } from 'zod'

export const contextManifestItemTypeSchema = z.enum([
  'project',
  'asset_snapshot',
  'document_index',
  'document',
  'superagent_ticket',
  'test_request',
])

export const contextManifestItemSchema = z.object({
  itemId: z.string().uuid(),
  itemType: contextManifestItemTypeSchema,
  sourceId: z.string().trim().min(1).max(1000),
  sourceLocator: z.string().trim().min(1).max(4000),
  sourceRevision: z.string().trim().max(512).optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  permissionDecision: z.literal('allowed'),
  freshness: z.enum(['fresh', 'stale', 'unknown']),
  includedReason: z.string().trim().min(1).max(1000),
  metadata: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict()

export const contextManifestSchema = z.object({
  contextId: z.string().uuid(),
  workId: z.string().uuid(),
  stepId: z.string().uuid().optional(),
  runId: z.string().uuid(),
  assembledAt: z.string().min(1),
  items: z.array(contextManifestItemSchema).min(1).max(100),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().superRefine((manifest, context) => {
  if (new Set(manifest.items.map(item => item.itemId)).size !== manifest.items.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['items'], message: 'Context Manifest item IDs must be unique' })
  }
})

export type ContextManifestItem = z.infer<typeof contextManifestItemSchema>
export type ContextManifest = z.infer<typeof contextManifestSchema>
export type ContextManifestItemType = z.infer<typeof contextManifestItemTypeSchema>

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableSerialize).join(',') + ']'
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return '{' + Object.keys(record).filter(key => record[key] !== undefined).sort()
      .map(key => JSON.stringify(key) + ':' + stableSerialize(record[key])).join(',') + '}'
  }
  return JSON.stringify(value) ?? 'null'
}

/** SHA-256 over a key-sorted manifest payload, excluding its checksum field. */
export function contextManifestChecksum(payload: Omit<ContextManifest, 'checksum'>): string {
  return createHash('sha256').update(stableSerialize(payload)).digest('hex')
}

/** SHA-256 for source snapshots; callers hash only the exact representation included in context. */
export function contextSourceChecksum(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}
