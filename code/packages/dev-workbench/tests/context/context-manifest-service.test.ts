import { describe, expect, it } from 'vitest'
import type { ProjectContextView } from '../../src/shared/api.js'
import type { LegacySuperagentExecutionSnapshot } from '../../src/shared/ports.js'
import type { Plan, Run, Step, TestRunStartRequest, Work } from '../../src/work/model.js'
import { buildContextManifest } from '../../src/context/context-manifest-service.js'
import { stepContextPolicySchema } from '../../src/context/manifest.js'

const workId = '00000000-0000-4000-8000-000000000001'
const planId = '00000000-0000-4000-8000-000000000002'
const stepId = '00000000-0000-4000-8000-000000000003'
const runId = '00000000-0000-4000-8000-000000000004'

const work = (): Work => ({
  workId, title: '订单回归', goal: '验证支付流程', description: '回归工作',
  status: 'in_progress', priority: 'high', origin: { kind: 'manual' },
  projectLinks: [{ linkId: '00000000-0000-4000-8000-000000000005', workId, projectId: 'demo', relationType: 'primary', isPrimary: true, linkedAt: '2026-11-18T00:00:00.000Z', linkedBy: 'user', revision: 1 }],
  plans: [], steps: [], planDecisions: [], runs: [],
  createdBy: 'user', createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z',
  revision: 3, statusHistory: [], labels: [],
} as unknown as Work)

const plan = (): Plan => ({
  planId, workId, version: 1, status: 'active', goalSnapshot: '执行订单回归',
  nonGoals: [], acceptanceCriteria: ['支付成功'], steps: [stepId],
  createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z', revision: 2,
} as unknown as Plan)

const step = (patch: Partial<Step> = {}): Step => ({
  stepId, planId, title: '支付回归', objective: '验证支付成功',
  description: '', order: 1, dependsOn: [], capabilityRequirements: [],
  inputRefs: ['document:docs/README.md'], expectedArtifacts: [],
  acceptanceCriteria: ['订单状态为 paid'], status: 'ready', statusHistory: [],
  retryPolicy: { maxAttempts: 1, retryOn: [] }, timeoutSeconds: 600,
  authorizationProfile: 'standard', revision: 4, ...patch,
} as Step)

const run = (executorType: Run['executorType'] = 'agent'): Run => ({
  runId, workId, stepId, executorType, status: 'queued', attempt: 1,
  ...(executorType === 'agent' ? { ticketId: 'ticket-1' } : {}),
  logRefs: [], evidenceRefs: [], metrics: {}, archiveComplete: false,
  idempotencyKey: 'context-manifest-run-01', idempotencyPayloadHash: 'a'.repeat(64),
  executionRequestHash: 'b'.repeat(64), statusHistory: [],
  createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z', revision: 1,
} as Run)

const projectContext = (patch: Partial<ProjectContextView> = {}): ProjectContextView => ({
  projectId: 'demo',
  access: { decision: 'allowed', scope: 'workspace_registered_project' },
  assembledAt: '2026-11-18T10:00:00.000Z',
  project: {
    project: { id: 'demo', name: 'Demo Project' },
    cases: [], revision: 'project-rev-7',
  } as unknown as ProjectContextView['project'],
  documentIndex: {
    projectId: 'demo', roots: ['docs'],
    documents: [{ path: 'docs/README.md', title: 'README', module: 'docs', bytes: 5, mtime: 100 }],
    errors: [], warnings: [],
  },
  documents: [{ path: 'docs/README.md', title: 'README', content: 'hello', truncated: false, bytes: 5, mtime: 100 }],
  ...patch,
})

const ticketSnapshot = (): LegacySuperagentExecutionSnapshot => ({
  ticket: { ticketId: 'ticket-1', status: 'READY', revision: 7 },
  assignments: [], sessions: [], reports: [], reviews: [],
})

const testRequest = (): TestRunStartRequest['testRequest'] => ({
  projectId: 'demo', env: 'staging', suite: 'web', level: 'smoke',
  selection: 'selected', caseIds: ['CASE-001'], nodeids: [], report: 'json',
})

describe('Context Manifest assembly', () => {
  it('captures Work, Plan, Step, Project, document and Ticket source provenance without copying source bodies', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run(),
      projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
      assembledAt: '2026-11-18T10:00:00.000Z',
    })
    expect(manifest).toMatchObject({
      workId, stepId, runId, state: 'ready', staleBehavior: 'block', policyRevision: 4,
      ticketId: 'ticket-1',
    })
    expect(manifest.items.map(item => item.itemType)).toEqual(expect.arrayContaining([
      'work', 'plan', 'step', 'project', 'document_index', 'document', 'ticket_context',
    ]))
    const document = manifest.items.find(item => item.sourceId === 'docs/README.md')
    expect(document).toMatchObject({
      itemType: 'document', sourceRevision: '100:5', checksum: expect.stringMatching(/^[a-f0-9]{64}$/),
      permissionDecision: 'allowed', freshness: 'fresh', detailLevel: 'full',
    })
    expect(JSON.stringify(manifest)).not.toContain('hello')
  })

  it('blocks a required source that is missing instead of silently starting with partial context', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run(),
      projectId: 'demo', projectContext: projectContext(),
    })
    expect(manifest.state).toBe('blocked')
    expect(manifest.missingRequired).toContain('ticket_context')
  })

  it('requires confirmation for stale sources when the Step policy says confirm', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(),
      step: step({ contextPolicy: { rules: [], staleBehavior: 'confirm' } }),
      run: run(), projectId: 'demo',
      projectContext: projectContext({ documents: [{
        path: 'docs/README.md', title: 'README', content: 'newer content',
        truncated: false, bytes: 13, mtime: 101,
      }] }),
      ticketSnapshot: ticketSnapshot(),
    })
    expect(manifest.state).toBe('requires_confirmation')
    expect(manifest.items.find(item => item.sourceId === 'docs/README.md')?.freshness).toBe('stale')
  })

  it('blocks stale sources under the default block policy', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run(),
      projectId: 'demo', projectContext: projectContext({ documents: [{
        path: 'docs/README.md', title: 'README', content: 'newer content',
        truncated: false, bytes: 13, mtime: 101,
      }] }),
      ticketSnapshot: ticketSnapshot(),
    })
    expect(manifest.state).toBe('blocked')
    expect(manifest.blockedReasons.join(' ')).toContain('上下文来源已变化')
  })

  it('blocks sources explicitly forbidden by the Step policy and applies summary-only detail level', () => {
    const forbidden = buildContextManifest({
      work: work(), plan: plan(),
      step: step({ contextPolicy: { rules: [{ itemType: 'document', inclusion: 'forbidden', detailLevel: 'summary_only' }], staleBehavior: 'block' } }),
      run: run(), projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
    })
    expect(forbidden.state).toBe('blocked')
    expect(forbidden.blockedReasons.join(' ')).toContain('禁止读取：document')

    const summary = buildContextManifest({
      work: work(), plan: plan(),
      step: step({ contextPolicy: { rules: [{ itemType: 'document', inclusion: 'user_selected', detailLevel: 'summary_only' }], staleBehavior: 'block' } }),
      run: run(), projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
    })
    expect(summary.items.find(item => item.sourceId === 'docs/README.md')?.detailLevel).toBe('summary_only')
  })

  it('records project access failure as a denied source and blocks the manifest', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run(),
      projectId: 'demo', projectAccessError: 'project not registered', ticketSnapshot: ticketSnapshot(),
    })
    expect(manifest.state).toBe('blocked')
    expect(manifest.items.find(item => item.itemType === 'project')).toMatchObject({
      permissionDecision: 'denied', freshness: 'unknown',
    })
  })

  it('records missing explicitly selected assets instead of silently omitting them', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step({ inputRefs: ['requirement:REQ-MISSING'] }),
      run: run(), projectId: 'demo', projectContext: projectContext(),
    })
    expect(manifest.state).toBe('blocked')
    expect(manifest.missingRequired).toContain('requirement:REQ-MISSING')
  })

  it('keeps permission unknown when a requested test case is absent from the Project asset snapshot', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run('test_engine'),
      projectId: 'demo', projectContext: projectContext({ assets: undefined }),
      testRequest: testRequest(),
    })
    expect(manifest.state).toBe('blocked')
    expect(manifest.items.find(item => item.itemType === 'test_case')).toMatchObject({
      permissionDecision: 'unknown', freshness: 'unknown',
    })
  })

  it('authorizes an exact implemented automation case from the registered project catalog without requiring a functional mirror', () => {
    const automationCase = { caseId: 'demo_health_right_01', title: 'One local test', module: 'demo', suite: 'api', priority: 'P0', automation: 'automated', source: 'testcases/demo/data/health.yaml', implemented: true }
    const context = projectContext()
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run('test_engine'),
      projectId: 'demo', projectContext: { ...context, project: { ...context.project!, cases: [automationCase] } },
      testRequest: { ...testRequest(), caseIds: [automationCase.caseId] },
      environment: { id: 'staging', revision: 'env-rev-1' },
    })
    expect(manifest.state).toBe('ready')
    expect(manifest.items.find(row => row.itemType === 'test_case')).toMatchObject({
      sourceId: automationCase.caseId, permissionDecision: 'allowed', freshness: 'fresh',
      sourceRevision: 'project-rev-7', checksum: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(JSON.stringify(manifest)).not.toContain(automationCase.title)
  })

  it.each(['foreign', 'duplicate', 'unimplemented'] as const)('fails closed for %s executable case catalog evidence', kind => {
    const row = { caseId: 'demo_health_right_01', title: 'Local case', module: 'demo', suite: 'api', priority: 'P0', automation: 'automated', source: 'testcases/demo/data/health.yaml', implemented: kind !== 'unimplemented' }
    const base = projectContext()
    const context = { ...base, projectId: kind === 'foreign' ? 'foreign' : 'demo', project: { ...base.project!, cases: kind === 'duplicate' ? [row, { ...row, source: 'another.yaml' }] : [row] } }
    const manifest = buildContextManifest({ work: work(), plan: plan(), step: step(), run: run('test_engine'), projectId: 'demo',
      projectContext: context, testRequest: { ...testRequest(), caseIds: [row.caseId] }, environment: { id: 'staging', revision: 'env-rev-1' } })
    expect(manifest.state).toBe('blocked')
    expect(manifest.items.find(item => item.itemType === 'test_case')?.permissionDecision).not.toBe('allowed')
  })

  it('requires exact Work / Plan / Step / Run scope', () => {
    expect(() => buildContextManifest({
      work: work(), plan: plan(), step: step(), run: { ...run(), workId: '00000000-0000-4000-8000-000000000099' },
    })).toThrow('scope mismatch')
  })

  it('honors user-selected inclusion for Run evidence and retains metadata in the manifest', () => {
    const evidenceRun = {
      ...run(), codeRevision: 'abc123',
      evidenceRefs: [{
        evidenceId: '00000000-0000-4000-8000-000000000099',
        kind: 'report' as const, sourceSystem: 'superagent' as const, sourceId: 'report-1',
        locator: 'superagent://reports/report-1', createdAt: '2026-11-18T10:00:00.000Z', metadata: {},
      }],
    } as Run
    const recommended = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: evidenceRun,
      projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
    })
    expect(recommended.items.find(item => item.itemType === 'document_index')?.metadata).toMatchObject({ documentCount: 1 })
    expect(recommended.items.some(item => item.itemType === 'run_evidence')).toBe(true)

    const selectedOnly = buildContextManifest({
      work: work(), plan: plan(),
      step: step({ contextPolicy: { rules: [{ itemType: 'run_evidence', inclusion: 'user_selected' }], staleBehavior: 'block' } }),
      run: evidenceRun, projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
    })
    expect(selectedOnly.items.some(item => item.itemType === 'run_evidence')).toBe(false)

    const explicitlySelected = buildContextManifest({
      work: work(), plan: plan(),
      step: step({
        inputRefs: ['document:docs/README.md', 'run_evidence:00000000-0000-4000-8000-000000000099'],
        contextPolicy: { rules: [{ itemType: 'run_evidence', inclusion: 'user_selected' }], staleBehavior: 'block' },
      }),
      run: evidenceRun, projectId: 'demo', projectContext: projectContext(), ticketSnapshot: ticketSnapshot(),
    })
    expect(explicitlySelected.items.some(item => item.itemType === 'run_evidence')).toBe(true)
  })

  it('does not allow context policies to omit mandatory Work, Plan or Step context', () => {
    expect(stepContextPolicySchema.safeParse({
      rules: [{ itemType: 'work', inclusion: 'forbidden' }], staleBehavior: 'block',
    }).success).toBe(false)
  })

  it('records test request, selected test cases and environment as Run context sources', () => {
    const manifest = buildContextManifest({
      work: work(), plan: plan(), step: step(), run: run('test_engine'),
      projectId: 'demo', projectContext: projectContext({
        assets: { projectId: 'demo', functionalCases: [{ caseId: 'CASE-001' }], errors: [], warnings: [], generatedAt: '2026-11-18T10:00:00.000Z' } as unknown as ProjectContextView['assets'],
      }),
      testRequest: testRequest(), environment: { id: 'staging', name: 'Staging', revision: 'env-revision-1' },
    })
    expect(manifest.state).toBe('ready')
    expect(manifest.items.map(item => item.itemType)).toEqual(expect.arrayContaining([
      'test_request', 'test_case', 'environment',
    ]))
  })
})
