import { z } from 'zod'

export const contextManifestItemTypeSchema = z.enum([
  'work', 'plan', 'step', 'project', 'requirement', 'proposal', 'feedback', 'defect',
  'document', 'document_index', 'test_report', 'ticket_context', 'test_request', 'test_case', 'environment', 'code_revision', 'run_evidence',
])
export const contextInclusionSchema = z.enum(['required', 'recommended', 'user_selected', 'forbidden'])
export const contextDetailLevelSchema = z.enum(['full', 'summary_only'])
export const contextStaleBehaviorSchema = z.enum(['block', 'confirm'])

export const stepContextPolicyRuleSchema = z.object({
  itemType: contextManifestItemTypeSchema,
  inclusion: contextInclusionSchema,
  detailLevel: contextDetailLevelSchema.default('full'),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict()

export const stepContextPolicySchema = z.object({
  rules: z.array(stepContextPolicyRuleSchema).max(50).default([]),
  staleBehavior: contextStaleBehaviorSchema.default('block'),
}).strict().superRefine((policy, context) => {
  const seen = new Set<string>()
  for (const [index, rule] of policy.rules.entries()) {
    if (seen.has(rule.itemType)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['rules', index, 'itemType'], message: 'Context policy can define only one rule per itemType' })
    }
    if (['work', 'plan', 'step'].includes(rule.itemType) && rule.inclusion !== 'required') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['rules', index, 'inclusion'], message: 'Work, Plan and Step context must remain required' })
    }
    seen.add(rule.itemType)
  }
})

export const contextManifestItemSchema = z.object({
  itemId: z.string().uuid(),
  itemType: contextManifestItemTypeSchema,
  sourceId: z.string().trim().min(1).max(512),
  sourceLocator: z.string().trim().min(1).max(2000),
  sourceRevision: z.string().trim().max(512).optional(),
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  permissionDecision: z.enum(['allowed', 'denied', 'unknown']),
  freshness: z.enum(['fresh', 'stale', 'unknown']),
  detailLevel: contextDetailLevelSchema.default('full'),
  includedReason: z.string().trim().min(1).max(1000),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict().superRefine((item, context) => {
  if (item.permissionDecision === 'allowed' && !item.checksum) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['checksum'], message: 'Allowed context sources require a checksum' })
  }
  if (item.freshness === 'fresh' && !item.sourceRevision) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['sourceRevision'], message: 'Fresh context sources require a source revision' })
  }
})

export const contextManifestSchema = z.object({
  contextId: z.string().uuid(),
  workId: z.string().uuid(),
  stepId: z.string().uuid(),
  runId: z.string().uuid(),
  ticketId: z.string().trim().min(1).max(256).optional(),
  assembledAt: z.string().min(1),
  policyRevision: z.number().int().positive(),
  staleBehavior: contextStaleBehaviorSchema,
  state: z.enum(['ready', 'blocked', 'requires_confirmation']),
  staleConfirmedAt: z.string().min(1).optional(),
  staleConfirmedBy: z.string().trim().min(1).max(256).optional(),
  staleConfirmationReason: z.string().trim().min(1).max(1000).optional(),
  items: z.array(contextManifestItemSchema).max(500).default([]),
  missingRequired: z.array(z.string().trim().min(1).max(512)).default([]),
  warnings: z.array(z.string().trim().min(1).max(1000)).default([]),
  blockedReasons: z.array(z.string().trim().min(1).max(1000)).default([]),
}).strict().superRefine((manifest, context) => {
  if (manifest.state === 'ready' && manifest.blockedReasons.length > 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['blockedReasons'], message: 'A ready manifest cannot contain blocking reasons' })
  }
  if (manifest.state === 'ready' && manifest.missingRequired.length > 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['missingRequired'], message: 'A ready manifest cannot be missing required context' })
  }
  if (manifest.staleConfirmedAt && !manifest.staleConfirmedBy) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['staleConfirmedBy'], message: 'Stale context confirmation requires an actor' })
  }
  if (manifest.staleConfirmedBy && !manifest.staleConfirmedAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['staleConfirmedAt'], message: 'Stale context confirmation requires a timestamp' })
  }
  if (manifest.staleConfirmedAt && (!manifest.staleConfirmedBy || !manifest.staleConfirmationReason)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['staleConfirmationReason'], message: 'Stale context confirmation requires an actor and reason' })
  }
  const staleItems = manifest.items.some(item => item.freshness === 'stale')
  if (manifest.state === 'requires_confirmation' && (manifest.staleBehavior !== 'confirm' || !staleItems || manifest.blockedReasons.length > 0 || manifest.missingRequired.length > 0)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['state'], message: 'Confirmation is only valid for otherwise usable stale context' })
  }
  if (manifest.staleBehavior === 'confirm' && staleItems && manifest.state === 'ready' && (!manifest.staleConfirmedAt || !manifest.staleConfirmedBy)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['staleConfirmedAt'], message: 'Stale context must be explicitly confirmed before becoming ready' })
  }
  if (manifest.staleBehavior === 'block' && staleItems && manifest.state !== 'blocked') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['state'], message: 'Stale context must block execution under the block policy' })
  }
})

export type ContextManifestItemType = z.infer<typeof contextManifestItemTypeSchema>
export type ContextInclusion = z.infer<typeof contextInclusionSchema>
export type StepContextPolicyRule = z.infer<typeof stepContextPolicyRuleSchema>
export type StepContextPolicy = z.infer<typeof stepContextPolicySchema>
export type ContextManifestItem = z.infer<typeof contextManifestItemSchema>
export type ContextManifest = z.infer<typeof contextManifestSchema>
