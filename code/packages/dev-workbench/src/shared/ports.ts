import type { RunSourceLocation, SourceRevision } from './source-revision.js'
import type { RequirementDeliveryTrace } from '../superagent/shared/requirement-trace.ts'
/** Internal port types shared by TestWorkbench and SuperAgent inside one plugin. */
import type { CapabilityView, ProjectOption, RequirementVersionBinding, FormalRunRequirementExecution } from '../superagent/shared/api.ts'
import type { ProjectContextRequest, ProjectContextView, ReleasesView } from './api.ts'

export interface WorkbenchProject {
  sourceCheckoutPath?: string
  projectPath?: string
  id: string
  name: string
  projectRoot: string
}

export interface FormalPassedCase { caseId: string; acceptanceCriteria: string[]; requirementIds: string[] }

export interface RequirementActivationEvent {
  eventId: string
  payloadHash: string
  requirementId: string
  requirementVersionId: string
  requirementRevision: number
  contentHash: string
  occurredAt: string
}
export interface RequirementActivationReceiverPort {
  deliver(projectId: string, eventId: string): Promise<string | undefined>
}
export interface RequirementActivationAck {
  ok: true
  eventId: string
  payloadHash: string
  receiptId: string
}

export interface WorkbenchRun {
  requirementExecution?: FormalRunRequirementExecution
  taskId: string
  status?: string
  environmentOverride?: boolean
  environment?: { id: string; revision: string }
  projectId?: string
  sourceRevision?: SourceRevision
  passedCases?: FormalPassedCase[]
  archiveComplete: boolean
  effectivePass: boolean
}

export interface WorkbenchAsset {
  requirements?: {
    requirementId: string
    title: string
    moduleId?: string
    description?: string
    acceptanceCriteria?: { id: string; text: string }[]
    status?: string
    updatedAt?: string
  }[]
  proposals?: {
    proposalId: string
    title: string
    status?: string
    description?: string
    plan?: string
    impact?: string
    updatedAt?: string
    moduleId?: string
  }[]
  runs?: WorkbenchRun[]
}

/** Narrow read-only port from SuperAgent to the TestWorkbench module. */
export interface WorkbenchPort {
  available(): boolean
  projects(): Promise<ProjectOption[]>
  /** 一次读取工作区根、默认项目与项目目录；用于避免 projects()/state() 各打一遍工作台。 */
  summary?(): Promise<{ projects: ProjectOption[]; workspaceRoot?: string; defaultProjectId?: string }>
  state?(): Promise<{ workspaceRoot?: string; defaultProjectId?: string }>
  project(projectId: string): Promise<WorkbenchProject | undefined>
  assets(projectId: string): Promise<WorkbenchAsset | undefined>
  releaseTargetSnapshot?(projectId: string): Promise<ReleasesView>
  recoverActivationDeliveries?(projectId: string): Promise<RequirementActivationEvent[]>
  acknowledgeActivationDelivery?(projectId: string, event: RequirementActivationEvent, receiptId: string): Promise<boolean>
  registeredRequirement?(projectId: string, requirementId: string): Promise<string | undefined>
  activeRequirementBinding?(projectId:string,requirementId:string):Promise<RequirementVersionBinding|undefined>
  context?(request: ProjectContextRequest): Promise<ProjectContextView | undefined>
  run(taskId: string): Promise<WorkbenchRun | undefined>
  capabilityCatalog?(): Promise<CapabilityView[]>
}

/** Raw read-only TestWorkbench surface consumed by WorkbenchAdapter. */
export interface RawWorkbench {
  workspace(signal?: AbortSignal): Promise<{ workspaceRoot?: string; defaultProjectId?: string; projects?: { id?: string; name?: string; path?: string; projectRoot?: string }[] }>
  project(projectId: string, signal?: AbortSignal): Promise<{ project?: { id?: string; name?: string; projectRoot?: string; path?: string }; sourceCheckoutPath?: string } | undefined>
  assets(projectId: string, signal?: AbortSignal): Promise<{ requirements?: Record<string, unknown>[]; proposals?: Record<string, unknown>[]; runs?: Record<string, unknown>[] } | undefined>
  releaseTargetSnapshot?(projectId: string): Promise<ReleasesView>
  recoverActivationDeliveries?(projectId: string): Promise<Record<string, unknown> | undefined>
  acknowledgeActivationDelivery?(projectId: string, event: RequirementActivationEvent, receiptId: string): Promise<Record<string, unknown> | undefined>
  registeredRequirement?(projectId: string, requirementId: string): Promise<string | undefined>
  activeRequirementBinding?(projectId:string,requirementId:string):Promise<RequirementVersionBinding|undefined>
  task?(taskId: string, signal?: AbortSignal): Promise<Record<string, unknown> | undefined>
  /** Fresh Host archive verification for the exact project/run; never trusts cached task flags. */
  runArchive?(projectId: string, runId: string, signal?: AbortSignal): Promise<Record<string, unknown> | undefined>
  history?(projectId?: string, signal?: AbortSignal): Promise<Record<string, unknown>[] | undefined>
  capabilityCatalog?(signal?: AbortSignal): Promise<CapabilityView[]>
}

/** Read-only project context port shared by TestWorkbench and SuperAgent. */
export interface ContextCenterPort {
  context(request: ProjectContextRequest): Promise<ProjectContextView>
}

/** Placeholder read-only quality port for the later Quality phase. */
export interface QualityPort {
  quality(projectId: string): Promise<unknown>
}


/** Minimal immutable snapshot exposed by SuperAgent for Work's legacy read projection. */
export interface LegacyTicketPlanStepSnapshot {
  id: string
  title: string
  stage: string
  agentId: string
  instruction: string
  role?: string
  reviewTarget?: string
  status?: string
  dependsOn?: string[]
}

export interface LegacyTicketStageSnapshot {
  name: string
  status: string
  assignmentId?: string
}

export interface LegacyTicketAcceptanceSnapshot {
  acId: string
  text: string
  status: string
}

/** Immutable read snapshot of the legacy Ticket plan/stages; never a write port. */
export interface LegacyTicketSnapshot {
  ticketId: string
  projectId: string
  title: string
  status: string
  stage: string
  revision: number
  createdAt: string
  updatedAt: string
  origin?: { kind: string; id: string; revision?: string }
  links: { kind: string; id: string; title: string }[]
  /** Derived waiting state; absent means not reported, not "none". */
  waitingOn?: string
  /** Derived open state; absent means not reported. */
  open?: boolean
  plan?: LegacyTicketPlanStepSnapshot[]
  stages?: LegacyTicketStageSnapshot[]
  acceptance?: LegacyTicketAcceptanceSnapshot[]
  activeStepId?: string
  activeAssignmentId?: string
}

/** Minimal execution snapshot from the SuperAgent ledger; all source records remain owned by SuperAgent. */
export interface LegacySuperagentExecutionSnapshot {
  ticket: {
    ticketId: string
    status: string
    revision: number
    activeAssignmentId?: string
    activeStepId?: string
  }
  assignments: {
    assignmentId: string
    scenarioExecution?: import('../superagent/shared/api.ts').ScenarioExecutionRef
    status: string
    endReason?: string
    currentSessionId?: string
    startedAt?: string
    endedAt?: string
  }[]
  sessions: {
    sessionId: string
    scenarioExecution?: import('../superagent/shared/api.ts').ScenarioExecutionRef
    assignmentId: string
    status: string
    startedAt: string
    endedAt?: string
    error?: string
  }[]
  reports: {
    reportId: string
    assignmentId: string
    sessionId: string
    state: string
    createdAt: string
  }[]
  eval?: { evalId: string; assignmentId: string; createdAt: string }
  reviews: {
    reviewId: string
    assignmentId: string
    sessionId: string
    result: string
    createdAt: string
  }[]
}

/** Narrow command/query boundary for Work's explicit SuperAgent execution hand-off. */
export interface SuperagentExecutionPort {
  ready(): Promise<void>
  ticketDetail(ticketId: string): LegacySuperagentExecutionSnapshot | undefined
  startTicket(ticketId: string): Promise<LegacySuperagentExecutionSnapshot>
  retryTicket(ticketId: string, mode: 'new-session' | 'reassign' | 'resume'): Promise<LegacySuperagentExecutionSnapshot>
  cancelTicket(ticketId: string, reason?: string): Promise<LegacySuperagentExecutionSnapshot>
}

/** Immutable authorization identity captured when the Host binds a session. */
export interface WorkbenchToolScope {
  workspaceRoot: string
  projects: readonly { id: string; projectRoot: string; projectPath?: string }[]
}

/** Read-only SuperAgent surface; consumers cannot mutate Ticket, Assignment or Session state. */
export interface RawSuperagent {
  /** undefined means unrelated caller; empty scope means a registered caller with no access. */
  workbenchProjectScope?(sessionId: string): Promise<WorkbenchToolScope | undefined>
  tickets(): LegacyTicketSnapshot[]
  requirementTrace?(projectId:string,projectRoot:string,requirementId:string,cursor?:string,limit?:number):RequirementDeliveryTrace
  formalRunSourceLocation?(sessionId:string,projectId:string,projectRoot:string):Promise<RunSourceLocation|undefined>
  formalRunRequirementScope?(sessionId:string,projectId:string,projectRoot:string):Promise<FormalRunRequirementExecution|undefined>
}

/** A linked Project the main control may read; missing links are reported separately. */
export interface WorkControlProject {
  id: string
  name: string
  projectRoot: string
  projectPath?: string
}

/**
 * Work → SuperAgent main-control binding context. The Workbench owns Work, so
 * the SuperAgent host asks for this context instead of reading Work storage.
 */
export interface WorkControlContext {
  workId: string
  /** Optional scenario provenance; advisory only, never an authorization grant. */
  scenarioId?: string
  /** Stored Work supplement, treated as user context and never as permission. */
  scenarioDescription?: string
  /** Project-linked source reference, not copied asset content. */
  scenarioSource?: { projectId: string; assetType: string; assetId: string; revision?: string }
  title: string
  goal: string
  status: string
  revision: number
  archived: boolean
  /** Session workspace: primary Project root, else the workbench workspace root. */
  workspaceRoot: string
  /** Actual registered Workbench workspace, distinct from the session execution directory. */
  workbenchWorkspaceRoot?: string
  /** Linked and accessible Project IDs. */
  projectIds: string[]
  projects: WorkControlProject[]
  /** Linked Projects that are no longer registered/accessible; never silently dropped. */
  missingProjectIds: string[]
  /** Anchor Project for the session workspace, when one is accessible. */
  primaryProjectId?: string
}

export interface WorkMainControlBinding {
  sessionId: string
  workspaceRoot: string
  projectId?: string
  boundBy: string
}

/** Cross-module port: read the Work context and persist the session binding. */
export interface TestAssetRequest {
  kind: 'script' | 'data'
  path: string
  action: 'read' | 'write'
  text?: string
  expectedRevision?: string
}

export interface TestAssetResult {
  revision: string
  text?: string | null
}

export interface ProductDocDraftRequest {
  moduleId: string
  requirementId: string
  requirementVersionId: string
  expectedRevision: 'missing'
  body: string
}
export type RequirementIndexDraftRequest = Omit<ProductDocDraftRequest,'body'> & { kind: 'module-readme' | 'module-index' }
export interface ProductDocDraftResult {
  docPath: string
  revision: string
  status: 'draft'
  requirementVersionId: string
}

export type FunctionalCaseDraftRequest = Omit<ProductDocDraftRequest,'body'|'expectedRevision'> & (
  { action:'read' } | { action:'write'; expectedRevision:string; cases:{caseId:string;title:string;priority:string;
    suite:string;preconditions:string;steps:string;expected:string;acceptanceCriteriaIds:string[]}[] })
export interface FunctionalCaseDraftResult {
  docPath:string; revision:string; requirementVersionId:string; acceptanceCriteriaIds:string[]; existingCaseIds:string[]; reservedCaseIds:string[];
  caseIds?:string[]; reviewStatus?:'pending'
}
export interface WorkControlPort {
  functionalCaseDraft?(projectId:string, expectedProjectRoot:string, request:FunctionalCaseDraftRequest):Promise<FunctionalCaseDraftResult>
  productDocDraft?(projectId: string, expectedProjectRoot: string, request: ProductDocDraftRequest): Promise<ProductDocDraftResult>
  requirementIndexDraft?(projectId: string, expectedProjectRoot: string, request: RequirementIndexDraftRequest): Promise<ProductDocDraftResult>
  scenarioSources?(projectId: string, kind: import('../superagent/shared/api.ts').ScenarioSourceKind): Promise<import('../superagent/shared/api.ts').ScenarioSourceOption[]>
  sourceVersion?(workspaceIdentity: string, source: NonNullable<WorkControlContext['scenarioSource']>): Promise<{ revision?: string; fingerprint: string } | undefined>
  testAsset?(projectId: string, expectedWorkspaceIdentity: string, request: TestAssetRequest): Promise<TestAssetResult>
  /** Read the current project composition using the owning Host's workspace identity. */
  composition?(projectId: string): Promise<import('../scenarios/composition.js').ScenarioCompositionView>
  context(workId: string): Promise<WorkControlContext | undefined>
  bind(workId: string, binding: WorkMainControlBinding, expectedRevision: number): Promise<void>
}
