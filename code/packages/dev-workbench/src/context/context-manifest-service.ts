import { createHash, randomUUID } from 'node:crypto'
import type { AssetView, ProjectContextView } from '../shared/api.js'
import type { LegacySuperagentExecutionSnapshot } from '../shared/ports.js'
import type { Plan, Run, Step, TestRunStartRequest, Work } from '../work/model.js'
import { contextManifestSchema, type ContextManifest, type ContextManifestItem, type ContextManifestItemType, type ContextInclusion } from './manifest.js'

type TestRequest = TestRunStartRequest['testRequest']
type Candidate = Omit<ContextManifestItem, 'itemId' | 'detailLevel' | 'includedReason'> & {
  includedReason: string
  selected?: boolean
}

export interface ContextManifestBuildInput {
  work: Work
  plan: Plan
  step: Step
  run: Run
  projectId?: string
  projectContext?: ProjectContextView
  projectAccessError?: string
  ticketSnapshot?: LegacySuperagentExecutionSnapshot
  testRequest?: TestRequest
  environment?: { id: string; name?: string; revision?: string }
  assembledAt?: string
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, entry]) => [key, stableValue(entry)]))
  }
  return value
}

function checksum(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(stableValue(value))).digest('hex')
}

function item(
  itemType: ContextManifestItemType,
  sourceId: string,
  sourceLocator: string,
  sourceRevision: string | undefined,
  value: unknown,
  includedReason: string,
  metadata?: Record<string, string | number | boolean>,
): Candidate {
  return {
    itemType, sourceId, sourceLocator, ...(sourceRevision ? { sourceRevision } : {}),
    checksum: checksum(value), permissionDecision: 'allowed',
    freshness: sourceRevision ? 'fresh' : 'unknown', includedReason,
    ...(metadata ? { metadata } : {}),
  }
}

function selectedInputRefs(step: Step): Map<string, string[]> {
  const selected = new Map<string, string[]>()
  for (const raw of step.inputRefs ?? []) {
    const separator = raw.indexOf(':')
    if (separator <= 0 || separator === raw.length - 1) continue
    const type = raw.slice(0, separator).trim()
    const id = raw.slice(separator + 1).trim()
    if (!['document', 'requirement', 'proposal', 'feedback', 'defect', 'test_case', 'run_evidence', 'code_revision'].includes(type) || !id) continue
    const values = selected.get(type) ?? []
    values.push(id)
    selected.set(type, values)
  }
  return selected
}

function assetRows(assets: AssetView, type: string): Record<string, unknown>[] {
  if (type === 'requirement') return assets.requirements as unknown as Record<string, unknown>[]
  if (type === 'proposal') return assets.proposals as unknown as Record<string, unknown>[]
  if (type === 'feedback') return assets.feedback as unknown as Record<string, unknown>[]
  if (type === 'defect') return assets.defects as unknown as Record<string, unknown>[]
  if (type === 'test_case') return assets.functionalCases as unknown as Record<string, unknown>[]
  return []
}

function assetId(type: string, row: Record<string, unknown>): string {
  if (type === 'requirement') return String(row.id ?? row.requirementId ?? '')
  if (type === 'proposal') return String(row.id ?? row.proposalId ?? '')
  if (type === 'feedback' || type === 'defect') return String(row.id ?? '')
  return String(row.caseId ?? '')
}

function defaultInclusion(type: ContextManifestItemType, run: Run, hasProject: boolean): ContextInclusion {
  if (['work', 'plan', 'step'].includes(type)) return 'required'
  if (type === 'project') return hasProject ? 'required' : 'recommended'
  if (type === 'ticket_context') return run.executorType === 'agent' ? 'required' : 'recommended'
  if (type === 'test_request') return run.executorType === 'test_engine' ? 'required' : 'recommended'
  if (type === 'environment') return run.executorType === 'test_engine' ? 'required' : 'recommended'
  if (type === 'test_case') return run.executorType === 'test_engine' ? 'user_selected' : 'recommended'
  if (type === 'document_index') return 'recommended'
  if (['document', 'requirement', 'proposal', 'feedback', 'defect', 'test_case'].includes(type)) return 'user_selected'
  if (['test_report', 'code_revision', 'run_evidence'].includes(type)) return 'recommended'
  return 'recommended'
}

/**
 * Builds metadata-only provenance for the exact Work / Plan / Step / Run inputs.
 * Source bodies stay in their owning Project, Ticket or execution systems.
 */
export function buildContextManifest(input: ContextManifestBuildInput): ContextManifest {
  const { work, plan, step, run, projectContext, ticketSnapshot, testRequest, environment } = input
  if (run.workId !== work.workId || run.stepId !== step.stepId || step.planId !== plan.planId || plan.workId !== work.workId) {
    throw new Error('Context Manifest Work / Plan / Step / Run scope mismatch')
  }
  const selected = selectedInputRefs(step)
  const candidates: Candidate[] = []
  const unavailableSelectedSources: string[] = []
  candidates.push({
    ...item('work', work.workId, `work://${work.workId}`, String(work.revision), {
      workId: work.workId, title: work.title, goal: work.goal, description: work.description,
      status: work.status, priority: work.priority, origin: work.origin, projectLinks: work.projectLinks,
      revision: work.revision,
    }, 'Work execution scope'),
    selected: true,
  })
  candidates.push({
    ...item('plan', plan.planId, `work://${work.workId}/plans/${plan.planId}`, String(plan.revision), {
      planId: plan.planId, version: plan.version, status: plan.status, goalSnapshot: plan.goalSnapshot,
      nonGoals: plan.nonGoals, acceptanceCriteria: plan.acceptanceCriteria, revision: plan.revision,
    }, 'Active Plan execution intent'),
    selected: true,
  })
  candidates.push({
    ...item('step', step.stepId, `work://${work.workId}/steps/${step.stepId}`, String(step.revision), {
      stepId: step.stepId, title: step.title, objective: step.objective, description: step.description,
      inputRefs: step.inputRefs, acceptanceCriteria: step.acceptanceCriteria,
      authorizationProfile: step.authorizationProfile, contextPolicy: step.contextPolicy, revision: step.revision,
    }, 'Current Step instructions and acceptance criteria'),
    selected: true,
  })

  if (projectContext?.project) {
    candidates.push({
      ...item('project', projectContext.projectId, `project://${projectContext.projectId}`,
        projectContext.project.revision, projectContext.project, 'Registered Project metadata'),
      selected: true,
    })
  } else if (input.projectAccessError) {
    candidates.push({
      itemType: 'project', sourceId: input.projectId ?? run.workId,
      sourceLocator: `project://${input.projectId ?? 'unavailable'}`,
      permissionDecision: 'denied', freshness: 'unknown',
      includedReason: 'Project Context access check failed',
    })
  }

  if (!projectContext) {
    for (const [type, ids] of selected) {
      if (!['document', 'requirement', 'proposal', 'feedback', 'defect', 'test_case'].includes(type)) continue
      for (const id of ids) unavailableSelectedSources.push(`${type}:${id}`.slice(0, 512))
    }
    if (work.origin.sourceRef && work.origin.sourceRef.assetType !== 'test_report') {
      unavailableSelectedSources.push(`${work.origin.sourceRef.assetType}:${work.origin.sourceRef.assetId}`.slice(0, 512))
    }
  }

  if (projectContext) {
    const indexSnapshot = projectContext.documentIndex.documents.map(document => ({
      path: document.path, module: document.module, bytes: document.bytes, mtime: document.mtime,
    }))
    const indexRevision = checksum(indexSnapshot)
    candidates.push({ ...item('document_index', '__document_index__', `project://${projectContext.projectId}/documents`,
      indexRevision, indexSnapshot, 'Document catalog used to constrain context selection', {
        documentCount: indexSnapshot.length,
        errorCount: projectContext.documentIndex.errors.length,
        warningCount: projectContext.documentIndex.warnings.length,
      }), selected: true })
    const selectedDocuments = selected.get('document') ?? []
    for (const path of selectedDocuments) {
      if (!projectContext.documents.some(document => document.path === path)) unavailableSelectedSources.push(`document:${path}`.slice(0, 512))
    }
    for (const document of projectContext.documents) {
      const indexed = projectContext.documentIndex.documents.find(entry => entry.path === document.path)
      const current = !!indexed && indexed.bytes === document.bytes && indexed.mtime === document.mtime
      candidates.push({
        ...item('document', document.path, `project://${projectContext.projectId}/${document.path}`,
          `${document.mtime}:${document.bytes}`, document.content,
          selected.get('document')?.includes(document.path) ? 'Explicitly selected in Step inputRefs' : 'Explicitly selected for this execution', {
            bytes: document.bytes, truncated: document.truncated,
            checksumScope: document.truncated ? 'truncated-content' : 'full-content',
          }),
        freshness: current ? (document.mtime > 0 ? 'fresh' : 'unknown') : 'stale',
        selected: true,
      })
    }
    const requestedAssets = [...new Map([
      ...['requirement', 'proposal', 'feedback', 'defect', 'test_case'].flatMap(type =>
        (selected.get(type) ?? []).map(id => ({ type, id }))),
      ...(work.origin.sourceRef && work.origin.sourceRef.assetType !== 'test_report'
        ? [{ type: work.origin.sourceRef.assetType, id: work.origin.sourceRef.assetId }] : []),
    ].map(ref => [`${ref.type}:${ref.id}`, ref] as const)).values()]
    for (const ref of requestedAssets) {
      const row = projectContext.assets
        ? assetRows(projectContext.assets, ref.type).find(candidate => assetId(ref.type, candidate) === ref.id)
        : undefined
      if (!row) { unavailableSelectedSources.push(`${ref.type}:${ref.id}`.slice(0, 512)); continue }
      const sourceRevision = row.updatedAt ?? row.revision ?? projectContext.assets?.generatedAt
      candidates.push({
        ...item(ref.type as ContextManifestItemType, ref.id,
          `project://${projectContext.projectId}/assets/${ref.type}/${ref.id}`,
          sourceRevision === undefined || sourceRevision === null ? undefined : String(sourceRevision),
          row, work.origin.sourceRef?.assetId === ref.id ? 'Work source asset' : 'Explicitly selected in Step inputRefs'),
        selected: true,
      })
    }
  }

  if (work.origin.sourceRef?.assetType === 'test_report') {
    candidates.push({
      itemType: 'test_report', sourceId: work.origin.sourceRef.assetId,
      sourceLocator: `project://${work.origin.sourceRef.projectId}/test-reports/${work.origin.sourceRef.assetId}`,
      ...(work.origin.sourceRevision ? { sourceRevision: work.origin.sourceRevision } : {}),
      checksum: checksum(work.origin.sourceRef),
      permissionDecision: projectContext?.projectId === work.origin.sourceRef.projectId ? 'allowed' : 'unknown',
      freshness: work.origin.sourceRevision ? 'fresh' : 'unknown',
      includedReason: 'Work origin references a prior Project test report', selected: true,
    })
  }
  if (ticketSnapshot) {
    candidates.push({
      ...item('ticket_context', ticketSnapshot.ticket.ticketId,
        `superagent://tickets/${ticketSnapshot.ticket.ticketId}`,
        String(ticketSnapshot.ticket.revision), ticketSnapshot.ticket,
        'SuperAgent 任务单（绑定此工作任务执行）', {
          status: ticketSnapshot.ticket.status,
          activeAssignmentId: ticketSnapshot.ticket.activeAssignmentId ?? '',
        }),
      selected: true,
    })
  }
  if (testRequest) {
    candidates.push({
      ...item('test_request', run.runId, `work-run://${run.runId}/test-request`,
        run.executionRequestHash, testRequest, 'Test request accepted for this execution', {
          projectId: testRequest.projectId, suite: testRequest.suite, selection: testRequest.selection,
        }),
      selected: true,
    })
    const sameProject = projectContext?.access.decision === 'allowed' &&
      projectContext.projectId === testRequest.projectId && input.projectId === testRequest.projectId &&
      projectContext.project?.project.id === testRequest.projectId
    for (const caseId of new Set(testRequest.caseIds)) {
      const executionCases = sameProject ? projectContext.project!.cases.filter(row => row.caseId === caseId) : []
      const functionalCases = sameProject && !executionCases.length && projectContext.assets?.projectId === testRequest.projectId
        ? projectContext.assets.functionalCases.filter(row => row.caseId === caseId) : []
      const executionCase = executionCases.length === 1 && executionCases[0].implemented === true ? executionCases[0] : undefined
      const caseRow = executionCase ?? (functionalCases.length === 1 ? functionalCases[0] : undefined)
      candidates.push({
        ...item('test_case', caseId, 'project://' + testRequest.projectId + '/test-cases/' + caseId,
          executionCase ? projectContext?.project?.revision : caseRow ? projectContext?.assets?.generatedAt : undefined,
          caseRow ?? { caseId }, executionCase ? 'Selected by testRequest.caseIds (registered execution catalog)' : 'Selected by testRequest.caseIds'),
        ...(caseRow ? {} : { permissionDecision: 'unknown' as const, freshness: 'unknown' as const }),
        selected: true,
      })
    }
  }
  if (environment) {
    candidates.push({
      ...item('environment', environment.id,
        `project://${projectContext?.projectId ?? 'unknown'}/environments/${environment.id}`,
        environment.revision, { id: environment.id, name: environment.name ?? '' },
        'Validated TestWorkbench execution environment'),
      selected: true,
    })
  }
  if (run.codeRevision) {
    candidates.push({
      ...item('code_revision', run.codeRevision, `git://revision/${run.codeRevision}`,
        run.codeRevision, { codeRevision: run.codeRevision }, 'Code revision bound to Run'),
      selected: selected.get('code_revision')?.includes(run.codeRevision) ?? false,
    })
  }
  for (const evidence of run.evidenceRefs) {
    candidates.push({
      ...item('run_evidence', evidence.evidenceId, evidence.locator,
        evidence.checksum ?? evidence.createdAt, {
          kind: evidence.kind, sourceSystem: evidence.sourceSystem, sourceId: evidence.sourceId,
          locator: evidence.locator, checksum: evidence.checksum,
        }, 'Evidence already attached to this Run'),
      selected: selected.get('run_evidence')?.includes(evidence.evidenceId) ?? false,
    })
  }

  const rules = new Map((step.contextPolicy?.rules ?? []).map(rule => [rule.itemType, rule]))
  const staleBehavior = step.contextPolicy?.staleBehavior ?? 'block'
  const allTypes: ContextManifestItemType[] = [
    'work', 'plan', 'step', 'project', 'requirement', 'proposal', 'feedback', 'defect',
    'document', 'document_index', 'test_report', 'ticket_context', 'test_request', 'test_case', 'environment', 'code_revision', 'run_evidence',
  ]
  const included: ContextManifestItem[] = []
  const missingRequired: string[] = [...unavailableSelectedSources]
  const warnings: string[] = []
  const blockedReasons: string[] = []
  let staleFound = false

  for (const type of allTypes) {
    const rule = rules.get(type)
    const inclusion = rule?.inclusion ?? defaultInclusion(type, run, !!projectContext?.project)
    const candidatesOfType = candidates.filter(candidate => candidate.itemType === type)
    const available = inclusion === 'user_selected'
      ? candidatesOfType.filter(candidate => candidate.selected === true)
      : candidatesOfType
    if (inclusion === 'forbidden') {
      if (candidatesOfType.length > 0) blockedReasons.push(`上下文策略禁止读取：${type}`)
      continue
    }
    if (inclusion === 'required' && available.length === 0) missingRequired.push(type)
    if (inclusion === 'recommended' && available.length === 0) warnings.push(`推荐上下文不可用：${type}`)
    for (const candidate of available) {
      if (candidate.permissionDecision !== 'allowed') blockedReasons.push(`上下文来源权限未确认：${candidate.sourceId}`)
      if (candidate.freshness === 'unknown') warnings.push(`上下文来源版本未知：${candidate.sourceId}`)
      if (candidate.freshness === 'stale') {
        staleFound = true
        if (staleBehavior === 'block') blockedReasons.push(`上下文来源已变化：${candidate.sourceId}`)
      }
      included.push({
        itemId: randomUUID(), itemType: candidate.itemType, sourceId: candidate.sourceId,
        sourceLocator: candidate.sourceLocator,
        ...(candidate.sourceRevision ? { sourceRevision: candidate.sourceRevision } : {}),
        ...(candidate.checksum ? { checksum: candidate.checksum } : {}),
        permissionDecision: candidate.permissionDecision, freshness: candidate.freshness,
        detailLevel: rule?.detailLevel ?? 'full', includedReason: candidate.includedReason,
        ...(candidate.metadata ? { metadata: candidate.metadata } : {}),
      })
    }
  }

  if (projectContext?.documentIndex.errors.length) {
    blockedReasons.push(...projectContext.documentIndex.errors.map(error => `项目文档索引错误：${error}`))
  }
  if (projectContext?.documentIndex.warnings.length) {
    warnings.push(...projectContext.documentIndex.warnings.map(warning => `项目文档索引警告：${warning}`))
  }
  if (projectContext?.assets?.errors.length) {
    const hasSelectedAssets = ['requirement', 'proposal', 'feedback', 'defect', 'test_case'].some(type => (selected.get(type) ?? []).length > 0) ||
      !!work.origin.sourceRef
    if (hasSelectedAssets) blockedReasons.push(...projectContext.assets.errors.map(error => `项目资产读取错误：${error}`))
    else warnings.push(...projectContext.assets.errors.map(error => `项目资产读取警告：${error}`))
  }
  if (projectContext?.assets?.warnings.length) {
    warnings.push(...projectContext.assets.warnings.map(warning => `项目资产警告：${warning}`))
  }
  if (input.projectAccessError) blockedReasons.push(`项目上下文不可访问：${input.projectAccessError}`)
  const state = missingRequired.length || blockedReasons.length ? 'blocked'
    : staleFound && staleBehavior === 'confirm' ? 'requires_confirmation'
    : 'ready'
  const ticketId = ticketSnapshot?.ticket.ticketId ?? run.ticketId
  return contextManifestSchema.parse({
    contextId: randomUUID(), workId: work.workId, stepId: step.stepId, runId: run.runId,
    ...(ticketId ? { ticketId } : {}),
    assembledAt: input.assembledAt ?? new Date().toISOString(),
    policyRevision: step.revision, staleBehavior, state,
    items: included, missingRequired, warnings, blockedReasons,
  })
}
