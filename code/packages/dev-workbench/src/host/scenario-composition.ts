import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

/** Stored independently of UI preferences and the Work/Ticket execution records. */
const scenarioId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const record = z.object({
  schemaVersion: z.literal(1),
  workspaceRoot: z.string().min(1),
  projectId: z.string().max(256),
  revision: z.number().int().positive(),
  requestedIds: z.array(scenarioId).max(128).nullable(),
  updatedAt: z.string(),
}).strict()

export const scenarioCompositionDomain = defineDomain({
  name: 'dev_workbench_scenario_compositions',
  version: 1,
  tables: { compositions: domainTable(record) },
})
