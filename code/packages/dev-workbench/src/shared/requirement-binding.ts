import { z } from 'zod'

export const requirementVersionBindingSchema=z.object({
  requirementId:z.string().min(1),versionId:z.string().min(1),contentHash:z.string().regex(/^[a-f0-9]{64}$/),acIds:z.array(z.string().min(1)),
})
export const assignmentRequirementScopeSchema=z.object({bindings:z.array(requirementVersionBindingSchema),unboundRequirementIds:z.array(z.string().min(1))})

export const formalRunRequirementExecutionSchema=z.object({ticketId:z.string().min(1),assignmentId:z.string().min(1),scope:assignmentRequirementScopeSchema,verified:z.boolean()})
