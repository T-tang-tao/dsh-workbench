import type { TicketView, FormalQualityView, RequirementVersionBinding } from './api.ts'

export interface RequirementTraceTicket {
  ticketId: string; title: string; status: TicketView['status']
  verifiedVersions: {versionId:string;evalId:string;assignmentId:string;recordedAt:string}[]
  reportedVersions: string[]
  assignmentVersions?: {assignmentId:string;stage:string;versionId:string;contentHash:string;acIds:string[];recordedAt:string}[]
  acceptance: Pick<TicketView['acceptance'][number], 'acId'|'text'|'status'>[]
  runs: {reference:string;kind:'ticket-link'|'formal-task';status:'unverified'|FormalQualityView['status'];acIds:string[];evalId?:string;assignmentId?:string;recordedAt?:string;sourceCommit?:string;sourceAssignmentId?:string;sourceEvalId?:string;versionBinding:'unknown'|'verified';requirementVersion?:RequirementVersionBinding}[]
  pullRequest?: {number:number;url?:string;branch:string;base:string;state?:string;mergeCommit?:string;createdSourceCommit?:string;createdBaseCommit?:string;mergedSourceCommit?:string;mergedBaseCommit?:string;mergedBy?:string;versionBinding:'unknown'|'verified';createdRequirementVersion?:RequirementVersionBinding;mergedRequirementVersion?:RequirementVersionBinding}
}
export interface RequirementDeliveryTrace {
  projectId:string;requirementId:string;total:number;tickets:RequirementTraceTicket[];nextCursor?:string;assetDiagnosticsCount?:number
}
