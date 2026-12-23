import type { TicketView, FormalQualityView } from './api.ts'

export interface RequirementTraceTicket {
  ticketId: string; title: string; status: TicketView['status']
  verifiedVersions: {versionId:string;evalId:string;assignmentId:string;recordedAt:string}[]
  reportedVersions: string[]
  assignmentVersions?: {assignmentId:string;stage:string;versionId:string;contentHash:string;acIds:string[];recordedAt:string}[]
  acceptance: Pick<TicketView['acceptance'][number], 'acId'|'text'|'status'>[]
  runs: {reference:string;kind:'ticket-link'|'formal-task';status:'unverified'|FormalQualityView['status'];acIds:string[];evalId?:string;assignmentId?:string;recordedAt?:string;sourceCommit?:string;versionBinding:'unknown'}[]
  pullRequest?: {number:number;url?:string;branch:string;base:string;state?:string;mergeCommit?:string;createdSourceCommit?:string;createdBaseCommit?:string;mergedSourceCommit?:string;mergedBaseCommit?:string;mergedBy?:string;versionBinding:'unknown'}
}
export interface RequirementDeliveryTrace {
  projectId:string;requirementId:string;total:number;tickets:RequirementTraceTicket[];nextCursor?:string;assetDiagnosticsCount?:number
}
