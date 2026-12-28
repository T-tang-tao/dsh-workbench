import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SEEDS, REVIEWER_AGENT, REVIEWER_PRESET, TEST_DEVELOPMENT_AGENT } from '../../src/superagent/host/agents.ts'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { PolicyEngine, SessionIdentity } from '../../src/superagent/host/policy.ts'
import { Runtime } from '../../src/superagent/host/runtime.ts'
import { withCallerSession } from '../../src/superagent/host/call-session.ts'
import type { AssignmentRecord, PolicyRecord, TicketRecord } from '../../src/superagent/host/schema.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'
import type { RequirementActivationEvent } from '../../src/shared/ports.ts'
import type { CreateTicketInput, PlanStep, ProjectPolicy } from '../../src/superagent/shared/api.ts'
import type { WorkControlPort } from '../../src/shared/ports.ts'
import { ScenarioCompositionService } from '../../src/scenarios/composition.ts'
import { scenarioRegistry } from '../../src/scenarios/builtins.ts'

const NOW = '2026-11-08T00:00:00.000Z'

function memoryDomain() {
  const tables = new Map<string, Map<string, unknown>>()
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map())
    const rows = tables.get(name)!
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
      get size() { return rows.size },
      put: async (key: string, value: unknown) => { rows.set(key, value) },
      delete: async (key: string) => rows.delete(key),
      update: async (key: string, mutate: (current: unknown) => unknown) => {
        if (!rows.has(key)) throw new Error(`missing-key:${key}`)
        const next = mutate(rows.get(key))
        rows.set(key, next)
        return next
      },
    }
  }
  return { name: 'dev_workbench_superagent', table, close: async () => undefined }
}

function baseTicket(over: Partial<TicketRecord> = {}): TicketRecord {
  return {
    ticketId: 'SA-POLICY',
    projectId: 'demo',
    projectRoot: 'F:/demo',
    title: '策略测试',
    goal: '确保自定义计划不能绕过独立审核',
    kind: 'requirement',
    sourceKind: 'chat',
    status: 'CREATED',
    stage: 'development',
    stages: [{ name: 'requirements', status: 'PASSED' }, { name: 'design', status: 'PASSED' }, { name: 'development', status: 'READY' }],
    acceptance: [{ acId: 'AC-1', text: '完成', status: 'pending' }],
    plan: [{ id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PENDING' }],
    autonomy: 'confirm',
    priority: 'P1',
    mode: 'async',
    attempt: 0,
    maxAttempts: 3,
    dependsOn: [],
    revision: 0,
    createdBy: 'tester',
    createdAt: NOW,
    updatedAt: NOW,
    links: [],
    origin: { kind: 'proposal', id: 'P-1', title: '技术方案' },
    contextStatus: 'complete',
    ...over,
  }
}

interface RunningReviewFixture {
  assignment: AssignmentRecord
  sessionId: string
}

function makeService(
  store: Store,
  maxConcurrentWorkers = DEFAULT_CONFIG.maxConcurrentWorkers,
  identities = new Map<string, SessionIdentity>(),
  workControl?: WorkControlPort,
  extraProject = false,
  activation?: Partial<Pick<WorkbenchPort, 'recoverActivationDeliveries' | 'acknowledgeActivationDelivery' | 'assets' | 'registeredRequirement'>>,
  fixtureRoot?: string,
): SuperagentService {
  const ensured: Array<{ sessionId: string; permission: string; preset: string }> = []
  const runtime = {
    attachExisting: async () => ({ ok: true, reason: '' }),
    ensureSession: async (options: { sessionId: string; permission: string; preset: string }) => {
      ensured.push(options)
      return { id: options.sessionId }
    },
    prompt: async () => undefined,
    cancel: async () => undefined,
  } as unknown as Runtime
  const registeredRoot = fixtureRoot ?? store.ticket('SA-POLICY')?.projectRoot ?? 'F:/demo'
  const workbench = {

    available: () => true,
    projects: async () => [{ id: 'demo', name: 'Demo', projectRoot: registeredRoot }, ...(extraProject ? [{ id: 'other', name: 'Other', projectRoot: 'F:/other' }] : [])],
    project: async (id: string) => extraProject && id === 'other' ? { id: 'other', name: 'Other', projectRoot: 'F:/other' } : { id: 'demo', name: 'Demo', projectRoot: registeredRoot },
    assets: async () => ({}),
    ...activation,
    run: async () => undefined,
  } as unknown as WorkbenchPort
  const policy = {
    identity: (sessionId: string) => identities.get(sessionId),
    register: (identity: {
      sessionId: string
      ticketId: string
      assignmentId: string
      agentId: string
      role: 'worker'
      preset: string
    }) => identities.set(identity.sessionId, identity),
    block: async () => undefined,
    check: () => undefined,
    policyVersion: () => 1,
    effectiveCeiling: () => 'workspace-write',
    bumpPolicy: async () => 2,
    defaultTicketPolicy: (ticket: TicketRecord): PolicyRecord => ({
      policyId: `policy-${ticket.ticketId}-1`,
      ticketId: ticket.ticketId,
      projectId: ticket.projectId,
      permissionCeiling: 'workspace-write',
      allowedTools: [],
      deniedTools: [],
      allowedCommands: [],
      deniedCommands: [],
      writes: [ticket.projectRoot],
      network: false,
      version: 1,
      createdAt: NOW,
    }),
  } as unknown as PolicyEngine
  const service = new SuperagentService({ store, config: { ...DEFAULT_CONFIG, maxConcurrentWorkers }, runtime, workbench, policy, workControl })
  Object.defineProperty(service, 'testEnsuredSessions', { value: ensured })
  return service
}

const customPlan: PlanStep[] = [
  { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PENDING' },
]

describe('review policy wiring', () => {
  const stores: Store[] = []
  let projectRoot = ''

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'sa-policy-review-'))
  })

  afterEach(async () => {
    stores.length = 0
    await rm(projectRoot, { recursive: true, force: true })
  })

  function store(domain = memoryDomain()): Store {
    const value = new Store(domain as never)
    stores.push(value)
    return value
  }

  async function seedAgents(repo: Store): Promise<void> {
    for (const agent of AGENT_SEEDS) await repo.putAgent(agent)
  }

  it('recovers one requirement activation receipt across lost writes and ack, scoped to its project', async () => {
    const repo = store()
    await seedAgents(repo)
    const event: RequirementActivationEvent = { eventId: 'RVE-00000001', payloadHash: 'a'.repeat(64),
      requirementId: 'REQ-1', requirementVersionId: 'RV-1', requirementRevision: 3,
      contentHash: 'b'.repeat(64), occurredAt: NOW }
    await repo.putTicket(baseTicket({ links: [{ kind: 'requirement', id: 'REQ-1', title: 'demo requirement' }] }))
    await repo.putTicket(baseTicket({ ticketId: 'SA-OTHER', projectId: 'other', projectRoot: 'F:/other',
      links: [{ kind: 'requirement', id: 'REQ-1', title: 'other requirement' }] }))
    const recoverActivationDeliveries = vi.fn().mockResolvedValue([event])
    const acknowledgeActivationDelivery = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const activation = { recoverActivationDeliveries, acknowledgeActivationDelivery }
    const first = makeService(repo, undefined, undefined, undefined, true, activation)
    const put = repo.putActivationEventOnce.bind(repo)
    vi.spyOn(repo, 'putActivationEventOnce').mockImplementationOnce(async (...args) => {
      await put(...args)
      throw new Error('synthetic activation event write response lost')
    })
    await expect(first.deliverRequirementActivations('demo', event.eventId)).resolves.toBeUndefined()
    expect(acknowledgeActivationDelivery).not.toHaveBeenCalled()
    const restarted = makeService(repo, undefined, undefined, undefined, true, activation)
    await expect(restarted.deliverRequirementActivations('demo', event.eventId)).resolves.toBeUndefined()
    const originalReceipt = acknowledgeActivationDelivery.mock.calls[0][2]
    await expect(restarted.deliverRequirementActivations('demo', event.eventId)).resolves.toBe(originalReceipt)
    expect(acknowledgeActivationDelivery).toHaveBeenLastCalledWith('demo', event, originalReceipt)
    expect(repo.events('SA-POLICY').filter(item => item.type === 'requirement.activated')).toHaveLength(1)
    expect(repo.events('SA-OTHER').filter(item => item.type === 'requirement.activated')).toHaveLength(0)
    const otherReceipt = await restarted.deliverRequirementActivations('other', event.eventId)
    expect(otherReceipt).not.toBe(originalReceipt)
    expect(repo.events('SA-OTHER').filter(item => item.type === 'requirement.activated')).toHaveLength(1)
  })

  it('does not import away an explicitly requested requirement follow-up step', async () => {
    const repo = store(); await seedAgents(repo)
    const service = makeService(repo)
    const origin = { kind: 'requirement' as const, id: 'REQ-1', title: 'Todo', moduleId: 'todo', revision: 'RV-REQ-1-0001' }
    const t = await service.createTicket({ projectId: 'demo', title: 'Declare module', goal: 'Declare existing module', kind: 'requirement', stages: ['requirements'], origin, autonomy: 'manual', acceptance: [{ text: 'Declare a module' }], plan: [{ id: 'module', stage: 'requirements', title: 'Declare', agentId: 'agent-product', role: 'execute', instruction: 'Declare module' }] }, 'ui')
    expect(t.stage).toBe('requirements')
    expect(t.stages.map(s => [s.name, s.status])).toEqual([['analysis', 'PASSED'], ['requirements', 'READY']])
  })

  it.each([true, false])('repairs an unstarted imported-only requirement task only when the exact source matches (%s)', async matches => {
    const repo = store(); await seedAgents(repo)
    const origin = { kind: 'requirement' as const, id: 'REQ-1', title: 'Todo', moduleId: 'todo', revision: 'RV-REQ-1-0001' }
    await repo.putTicket(baseTicket({ projectRoot, status: 'READY', stage: 'analysis', stages: [{ name: 'analysis', status: 'PASSED' }, { name: 'requirements', status: 'PASSED' }], plan: [{ id: 'module', stage: 'requirements', title: 'Declare', agentId: 'agent-product', role: 'execute', status: 'PENDING', instruction: 'Declare module' }], origin, links: [] }))
    const service = makeService(repo, undefined, undefined, undefined, false, { assets: async () => ({ requirements: [{ requirementId: 'REQ-1', title: 'Todo', moduleId: matches ? 'todo' : 'other' }] }), registeredRequirement: async () => origin.revision })
    if (!matches) {
      await expect(service.startTicket('SA-POLICY')).rejects.toThrow()
      expect(repo.assignments('SA-POLICY')).toHaveLength(0)
      expect(repo.ticket('SA-POLICY')?.stage).toBe('analysis')
      return
    }
    await service.startTicket('SA-POLICY')
    expect(repo.ticket('SA-POLICY')).toMatchObject({ stage: 'requirements', activeStepId: 'module', links: [{ kind: 'requirement', id: 'REQ-1', title: 'Todo' }] })
    expect(repo.assignments('SA-POLICY')[0]).toMatchObject({ stage: 'requirements', agentId: 'agent-product', stepId: 'module' })
  })

  it.each([true,false])('binds an exact-version functional design source before dispatch (%s)', async matches=>{
    const repo=store(); await seedAgents(repo)
    const origin={kind:'requirement' as const,id:'REQ-1',title:'Todo',moduleId:'todo',revision:'RV-REQ-1-0001'}
    await repo.putTicket(baseTicket({projectRoot,kind:'test-design',status:'READY',stage:'testing',
      stages:[{name:'analysis',status:'PASSED'},{name:'testing',status:'READY'}],
      plan:[{id:'case-design',stage:'testing',title:'Cases',agentId:'agent-tester',role:'execute',status:'PENDING',instruction:'Design cases'}],
      origin,links:[]}))
    const service=makeService(repo,undefined,undefined,undefined,false,{
      assets:async()=>({requirements:[{requirementId:'REQ-1',title:'Todo',moduleId:matches?'todo':'other'}]}),
      registeredRequirement:async()=>origin.revision})
    if(!matches){
      await expect(service.startTicket('SA-POLICY')).rejects.toThrow()
      expect(repo.assignments('SA-POLICY')).toHaveLength(0)
      return
    }
    await service.startTicket('SA-POLICY')
    expect(repo.ticket('SA-POLICY')).toMatchObject({stage:'testing',activeStepId:'case-design',links:[{kind:'requirement',id:'REQ-1',title:'Todo'}]})
    expect(repo.assignments('SA-POLICY')[0]).toMatchObject({stage:'testing',agentId:'agent-tester',stepId:'case-design'})
  })

  it('scopes create request keys to the project and serializes concurrent duplicate requests', async () => {
    const repo = store(); await seedAgents(repo)
    const service = makeService(repo, undefined, undefined, undefined, true)
    const input: CreateTicketInput = { projectId: 'demo', title: 'First project', goal: 'Create standalone analysis', kind: 'analysis', autonomy: 'confirm', requestId: 'same-request-key' }
    const a = await service.createTicket(input, 'ui')
    const b = await service.createTicket({ ...input, projectId: 'other', title: 'Second project' }, 'ui')
    expect(b.projectId).toBe('other')
    expect(b.ticketId).not.toBe(a.ticketId)
    expect((await service.createTicket(input, 'ui')).ticketId).toBe(a.ticketId)
    const duplicate = { ...input, requestId: 'concurrent-key' }
    const [one, two] = await Promise.all([service.createTicket(duplicate, 'ui'), service.createTicket(duplicate, 'ui')])
    expect(one.ticketId).toBe(two.ticketId)
    expect(repo.tickets()).toHaveLength(3)
    await expect(service.createTicket({ ...input, goal: 'different intent' }, 'ui')).rejects.toThrow(/请求内容不一致/)
    await repo.putIdempotency('create:legacy-key', a.ticketId)
    expect((await service.createTicket({ ...input, requestId: 'legacy-key' }, 'ui')).ticketId).toBe(a.ticketId)
    const legacyOther = await service.createTicket({ ...input, projectId: 'other', requestId: 'legacy-key' }, 'ui')
    expect(legacyOther.projectId).toBe('other')
    expect(legacyOther.ticketId).not.toBe(a.ticketId)
    expect(repo.tickets()).toHaveLength(4)
  })

  it.each(['putSource', 'putTrigger', 'putCreationEventOnce', 'putIdempotency', 'completeTicketCreation'] as const)(
    'reuses the original ticket after a crash at %s', async method => {
      const domain = memoryDomain(), repo = store(domain); await seedAgents(repo)
      const service = makeService(repo)
      const input: CreateTicketInput = { projectId: 'demo', title: 'Recover creation', goal: 'Atomic create receipt', kind: 'analysis', autonomy: 'confirm', requestId: 'interrupted-create' }
      // Simulate lost response after the durable write, not just a rejected write.
      const originalWrite = repo[method].bind(repo) as (...args: any[]) => Promise<any>
      vi.spyOn(repo, method).mockImplementationOnce(async (...args: any[]) => {
        await originalWrite(...args)
        throw new Error('synthetic interruption after write')
      })
      await expect(service.createTicket(input, 'ui')).rejects.toThrow('synthetic interruption')
      const original = repo.tickets()[0]
      expect(original).toBeDefined()
      if (method !== 'completeTicketCreation') {
        expect(original.creationReceipt?.complete).toBe(false)
        expect(original.status).toBe('CREATED')
        await expect(service.startTicket(original.ticketId)).rejects.toThrow('creation receipt pending')
        await expect(service.planTicket(original.ticketId, customPlan)).rejects.toThrow('creation receipt pending')
      }
      const restartedRepo = store(domain)
      const restarted = makeService(restartedRepo)
      await expect(restarted.createTicket({ ...input, goal: 'different intent' }, 'ui')).rejects.toThrow()
      const [replay, duplicate] = await Promise.all([restarted.createTicket(input, 'ui'), restarted.createTicket(input, 'ui')])
      expect(replay.ticketId).toBe(original.ticketId)
      expect(duplicate.ticketId).toBe(original.ticketId)
      expect(restartedRepo.tickets()).toHaveLength(1)
      expect(restartedRepo.ticket(original.ticketId)?.creationReceipt?.complete).toBe(true)
      expect(domain.table('sources').get(`source-${original.ticketId}`)).toBeDefined()
      expect(domain.table('triggers').get(`trigger-${original.ticketId}`)).toBeDefined()
      expect(restartedRepo.events(original.ticketId).filter(e => e.type === 'ticket.created')).toHaveLength(1)
      expect(new Set(restartedRepo.events(original.ticketId).map(e => e.type)).size).toBe(restartedRepo.events(original.ticketId).length)
    },
  )

  it('repairs a pending creation at initialization without client replay', async () => {
    const domain = memoryDomain(), repo = store(domain); await seedAgents(repo)
    const service = makeService(repo)
    const input: CreateTicketInput = { projectId: 'demo', title: 'Recover startup', goal: 'Atomic create receipt', kind: 'analysis', autonomy: 'confirm', requestId: 'startup-create' }
    vi.spyOn(repo, 'putSource').mockRejectedValueOnce(new Error('synthetic interruption before write'))
    await expect(service.createTicket(input, 'ui')).rejects.toThrow('synthetic interruption')
    const original = repo.tickets()[0]
    const restartedRepo = store(domain)
    const restarted = makeService(restartedRepo)
    try {
      await restarted.initialize()
      expect(restartedRepo.ticket(original.ticketId)?.creationReceipt?.complete).toBe(true)
      expect(restartedRepo.tickets()).toHaveLength(1)
      expect(restartedRepo.events(original.ticketId).filter(e => e.type === 'ticket.created')).toHaveLength(1)
      expect((await restarted.createTicket(input, 'ui')).ticketId).toBe(original.ticketId)
    } finally { restarted.close() }
  })

  it('uses the same Host preview and create plan, then blocks a stale first start', async () => {
    const repo = store()
    await seedAgents(repo)
    const rows = new Map()
    const config = new ScenarioCompositionService(scenarioRegistry, {
      get: key => rows.get(key), put: async (key, value) => { rows.set(key, value) },
    })
    const service = makeService(repo, undefined, undefined, {
      composition: async projectId => config.read('workspace', projectId),
      sourceVersion: async (workspace, source) => workspace === 'workspace' && source.projectId === 'demo' && source.assetId === 'REQ-01'
        ? { fingerprint: 'authority', revision: '2' } : undefined,
      context: async () => undefined,
      bind: async () => undefined,
    })
    const input = { title: '版本计划', goal: '确定范围', projectId: 'demo', scenarioEntry: 'release', autonomy: 'confirm' as const,
      acceptance: [{ text: '列出验收与回滚' }], scenarioSource: { assetType: 'requirement' as const, assetId: 'REQ-01', revision: '2' } }
    const preview = await service.previewTicketComposition(input)
    expect(preview?.route.stages).toEqual(['analysis'])
    expect(repo.tickets()).toHaveLength(0)
    await expect(service.createTicket(input, 'ui')).rejects.toThrow(/确认/)
    const ticket = await service.createTicket({ ...input, scenarioConfirmation: preview!.confirmation }, 'ui')
    expect(ticket.kind).toBe('release-plan')
    expect(ticket.scenarioComposition).toMatchObject({ entry: 'release', projectRevision: 0, primaryScenarioIds: ['release'] })
    expect(ticket.scenarioComposition).toMatchObject({ sourceFingerprint: 'authority', source: { projectId: 'demo', assetId: 'REQ-01' } })
    await expect(service.previewTicketComposition({ ...input, scenarioSource: { ...input.scenarioSource, revision: '1' } })).rejects.toThrow(/来源版本已变化/)
    expect(ticket.plan.map(step => step.agentId)).toEqual(preview?.steps.map(item => item.agentId))
    await config.write({ workspaceRoot: 'workspace', projectId: 'demo', expectedWorkspaceRevision: 0, expectedProjectRevision: 0, requestedIds: ['release'] })
    await expect(service.startTicket(ticket.ticketId)).rejects.toThrow(/场景组合.*变化/)
    expect(repo.assignments(ticket.ticketId)).toHaveLength(0)

    const replan = { ticketId: ticket.ticketId, expectedRevision: ticket.revision }
    await repo.updateTicket(ticket.ticketId, current => ({
      ...current, status: 'BLOCKED', blockedReason: '场景组合已变化，请重新预览并确认任务计划', queuedAt: NOW,
    }))
    const refreshed = await service.previewScenarioReplan(replan)
    expect(refreshed.projectRevision).toBe(1)
    expect(repo.ticket(ticket.ticketId)?.scenarioComposition?.projectRevision).toBe(0)
    await expect(service.confirmScenarioReplan({ ...replan, confirmation: 'stale' })).rejects.toThrow(/确认/)
    const updated = await service.confirmScenarioReplan({ ...replan, confirmation: refreshed.confirmation! })
    expect(updated.ticketId).toBe(ticket.ticketId)
    expect(updated.scenarioComposition?.projectRevision).toBe(1)
    expect(updated.status).toBe('READY')
    expect(updated.queuedAt).toBeUndefined()
    expect(repo.assignments(ticket.ticketId)).toHaveLength(0)
    await expect(service.confirmScenarioReplan({ ...replan, confirmation: refreshed.confirmation! })).rejects.toThrow(/版本/)

    const expanded = { ...input, scenarioEntry: 'ui-design' }
    const pending = await service.previewTicketComposition(expanded)
    expect(pending?.resolution).toBe('needs-confirmation')
    expect(pending?.confirmation).toMatch(/^[a-f0-9]{64}$/)
    await expect(service.createTicket(expanded, 'ui')).rejects.toThrow(/确认/)
    await expect(service.createTicket({ ...expanded, goal: '改变目标', scenarioConfirmation: pending!.confirmation }, 'ui')).rejects.toThrow(/确认/)
    await expect(service.createTicket({ ...expanded, scenarioConfirmation: pending!.confirmation }, 'agent')).rejects.toThrow(/确认/)
    const confirmed = await service.createTicket({ ...expanded, scenarioConfirmation: pending!.confirmation }, 'ui')
    expect(confirmed.scenarioComposition?.requiredScenarioIds).toEqual(['ui-design'])
    const exact = repo.agent(confirmed.plan[0].agentId)!
    await repo.putAgent({ ...exact, enabled: false })
    await expect(service.startTicket(confirmed.ticketId)).rejects.toThrow(/没有可用的 Agent/)
    expect(repo.assignments(confirmed.ticketId)).toHaveLength(0)
  })

  it('serializes kickoff reservations across windows and keeps unknown outcomes after restart', async () => {
    const workId = '00000000-0000-4000-8000-000000000269'
    const sessionId = Runtime.workSessionId(workId)
    const repo = store()
    const identity: SessionIdentity = {
      sessionId, ticketId: '', assignmentId: '', agentId: 'agent-orchestrator', role: 'orchestrator',
      preset: 'workbench-orchestrator', workId, projectIds: [], workbenchScope: { workspaceRoot: '/w', projects: [] },
    }
    const restart = () => makeService(repo, undefined, new Map([[sessionId, identity]]), {
      context: async () => ({ workId, title: '设计', goal: '设计', status: 'draft', revision: 1, archived: false,
        workspaceRoot: '/w', workbenchWorkspaceRoot: '/w', projectIds: [], projects: [], missingProjectIds: [] }),
      bind: async () => undefined,
    })
    const service = restart()
    const input = { workId, sessionId, requestId: 'a', status: 'unknown' as const }
    const results = await Promise.all([service.recordWorkKickoff(input), service.recordWorkKickoff(input)])
    expect(results.filter(result => result.send)).toHaveLength(1)
    const fresh = restart()
    await expect(fresh.recordWorkKickoff({ ...input, requestId: 'b' })).resolves.toMatchObject({ send: false, status: 'unknown' })
    await expect(fresh.recordWorkKickoff({ ...input, sessionId: 'other' })).rejects.toThrow()
    await expect(fresh.recordWorkKickoff({ ...input, workId: 'other' })).rejects.toThrow()
    await expect(fresh.recordWorkKickoff({ ...input, status: 'accepted', requestId: 'b' })).rejects.toThrow()
    await fresh.recordWorkKickoff({ ...input, status: 'accepted' })
    await expect(restart().recordWorkKickoff(input)).resolves.toMatchObject({ send: false, status: 'accepted' })
    await expect(fresh.recordWorkKickoff({ ...input, status: 'refused' })).rejects.toThrow()
    identity.workbenchScope!.workspaceRoot = '/other'
    await expect(fresh.recordWorkKickoff(input)).rejects.toThrow()
  })

  it('creates a Ticket from the stored Work entry and source, and rejects an Agent override', async () => {
    const repo = store()
    await seedAgents(repo)
    const config = new ScenarioCompositionService(scenarioRegistry, {
      get: () => undefined, put: async () => undefined,
    })
    const workId = '00000000-0000-4000-8000-000000000199'
    const session = Runtime.workSessionId(workId)
    const source = { projectId: 'demo', assetType: 'requirement', assetId: 'REQ-01', revision: '3' }
    let currentSource = source
    let currentFingerprint = 'ledger-v3'
    const identity: SessionIdentity = {
      sessionId: session, ticketId: '', assignmentId: '', agentId: 'agent-orchestrator',
      role: 'orchestrator', preset: 'workbench-orchestrator', workId, projectIds: ['demo'],
    }
    const service = makeService(repo, undefined, new Map([[session, identity]]), {
      composition: async projectId => config.read('workspace', projectId),
      sourceVersion: async () => ({ revision: '3', fingerprint: currentFingerprint }),
      context: async () => ({
        workId, title: '设计', goal: '完成设计', status: 'draft', revision: 1, archived: false,
        workspaceRoot: 'F:/demo', projectIds: ['demo'], projects: [], missingProjectIds: [],
        scenarioId: 'ui-design', scenarioSource: currentSource,
      }),
      bind: async () => undefined,
    })
    const input = { title: '设计', goal: '完成设计', projectId: 'demo', autonomy: 'confirm' as const, acceptance: [{ text: '设计完成' }] }
    await expect(withCallerSession(session, () => service.createTicket({ ...input, scenarioEntry: 'development' }, session))).rejects.toThrow(/已保存/)
    expect(repo.tickets()).toHaveLength(0)
    const draft = await withCallerSession(session, () => service.previewWorkTicketComposition(input, session))
    expect(draft?.route.stages).toEqual(['analysis', 'design'])
    expect(draft).not.toHaveProperty('confirmation')
    expect(repo.tickets()).toHaveLength(0)
    await expect(withCallerSession(session, () => service.createTicket(input, session))).rejects.toThrow(/看板确认草稿/)
    expect(repo.tickets()).toHaveLength(0)
    const pending = (await service.workScenarioDraft(workId))!
    await expect(withCallerSession(session, () => service.confirmWorkScenarioDraft(workId, pending.draftId))).rejects.toThrow(/仅用户/)
    const ticket = await service.confirmWorkScenarioDraft(workId, pending.draftId)
    expect(ticket.kind).toBe('ui-design')
    expect(ticket.scenarioComposition).toMatchObject({ source, primaryScenarioIds: ['ui-design'] })
    expect(ticket.scenarioComposition?.sourceFingerprint).toBe('ledger-v3')
    expect(ticket.scenarioComposition?.planFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(ticket.links).toContainEqual(expect.objectContaining({ id: workId, kind: 'work' }))
    currentFingerprint = 'different-content-same-revision'
    await expect(service.startTicket(ticket.ticketId)).rejects.toThrow(/原始来源.*变化/)
    currentSource = { ...source, revision: '4' }
    await expect(service.previewScenarioReplan({ ticketId: ticket.ticketId, expectedRevision: ticket.revision })).rejects.toThrow(/来源已变化/)
  })

  it('lets only the human confirm the latest Work scenario expansion and creates one bound ticket', async () => {
    const repo = store()
    await seedAgents(repo)
    const config = new ScenarioCompositionService(scenarioRegistry, { get: () => undefined, put: async () => undefined })
    const workId = '00000000-0000-4000-8000-000000000200'
    const session = Runtime.workSessionId(workId)
    const identity: SessionIdentity = {
      sessionId: session, ticketId: '', assignmentId: '', agentId: 'agent-orchestrator',
      role: 'orchestrator', preset: 'workbench-orchestrator', workId, projectIds: ['demo'],
    }
    let revision = 1
    const service = makeService(repo, undefined, new Map([[session, identity]]), {
      composition: async projectId => ({ ...config.read('workspace', projectId), enabled: [], effectiveRequestedIds: [], scenarioVersions: [] }),
      context: async () => ({
        workId, title: '设计', goal: '完成设计', status: 'draft', revision, archived: false,
        workspaceRoot: 'F:/demo', projectIds: ['demo'], projects: [], missingProjectIds: [], scenarioId: 'ui-design',
      }),
      bind: async () => undefined,
    })
    const input = { title: '设计', goal: '完成设计', projectId: 'demo', autonomy: 'auto' as const, acceptance: [{ text: '设计完成' }] }
    const preview = () => withCallerSession(session, () => service.previewWorkTicketComposition(input, session))
    expect((await preview())?.resolution).toBe('needs-confirmation')
    const first = (await service.workScenarioDraft(workId))!
    await expect(withCallerSession(session, () => service.confirmWorkScenarioDraft(workId, first.draftId))).rejects.toThrow(/仅用户/)
    await expect(withCallerSession(session, () => service.createTicket(input, session))).rejects.toThrow(/确认/)
    revision++
    await expect(service.confirmWorkScenarioDraft(workId, first.draftId)).rejects.toThrow(/工作任务已变化/)
    await preview()
    const second = (await service.workScenarioDraft(workId))!
    expect(second.draftId).not.toBe(first.draftId)
    const ticket = await service.confirmWorkScenarioDraft(workId, second.draftId)
    expect(ticket.autonomy).toBe('confirm')
    expect(ticket.links).toContainEqual(expect.objectContaining({ id: workId, kind: 'work' }))
    expect(ticket.scenarioComposition?.workId).toBe(workId)
    expect((await service.confirmWorkScenarioDraft(workId, second.draftId)).ticketId).toBe(ticket.ticketId)
    expect(await service.workScenarioDraft(workId)).toBeNull()
    expect(repo.tickets()).toHaveLength(1)
  })

  function readyReviewTicket(over: Partial<TicketRecord> = {}): TicketRecord {
    return baseTicket({
      projectRoot,
      status: 'READY',
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING', dependsOn: ['dev'] },
      ],
      ...over,
    })
  }

  it('writes the accepted scenario plan reference to both real dispatch records', async () => {
    const repo = store()
    await seedAgents(repo)
    const config = new ScenarioCompositionService(scenarioRegistry, {
      get: () => undefined, put: async () => undefined,
    })
    const service = makeService(repo, undefined, undefined, {
      composition: async projectId => config.read('workspace', projectId),
      context: async () => undefined, bind: async () => undefined,
    }, false, undefined, projectRoot)
    const input = { projectId: 'demo', title: '发布计划', goal: '说明范围', scenarioEntry: 'release',
      acceptance: [{ text: '提供范围' }], autonomy: 'confirm' as const }
    const preview = await service.previewTicketComposition(input)
    const ticket = await service.createTicket({ ...input, scenarioConfirmation: preview!.confirmation }, 'ui')
    await service.startTicket(ticket.ticketId)
    const [assignment] = repo.assignments(ticket.ticketId)
    const [session] = repo.sessions(ticket.ticketId)
    expect(assignment.scenarioExecution).toMatchObject({ planFingerprint: preview!.confirmation, scenarioIds: ['release'] })
    expect(session.scenarioExecution).toEqual(assignment.scenarioExecution)
  })

  async function manualPolicy(repo: Store): Promise<void> {
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'manual' }))
  }

  async function runningDevelopment(repo: Store, over: Partial<TicketRecord> = {}): Promise<RunningReviewFixture> {
    const sessionId = 'sa-worker-exec'
    const ticket = baseTicket({
      projectRoot,
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-exec',
      activeStepId: 'dev',
      attempt: 1,
      stages: [{ name: 'requirements', status: 'PASSED' }, { name: 'design', status: 'PASSED' }, { name: 'development', status: 'RUNNING' }],
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'RUNNING' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING', dependsOn: ['dev'] },
      ],
      ...over,
    })
    const assignment: AssignmentRecord = {
      assignmentId: 'asg-exec',
      ticketId: ticket.ticketId,
      agentId: ticket.plan[0].agentId,
      stage: 'development',
      stepId: 'dev',
      role: 'execute',
      instruction: '实现',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: [sessionId],
      currentSessionId: sessionId,
      attempt: 1,
      createdAt: NOW,
      startedAt: NOW,
      deadlineAt: '2026-11-08T02:00:00.000Z',
    }
    await repo.putTicket(ticket)
    await repo.putAssignment(assignment)
    await repo.putSession({
      sessionId,
      assignmentId: assignment.assignmentId,
      ticketId: ticket.ticketId,
      agentId: assignment.agentId,
      preset: assignment.agentId === TEST_DEVELOPMENT_AGENT.agentId ? TEST_DEVELOPMENT_AGENT.preset : 'development-engineer',
      status: 'RUNNING',
      startedAt: NOW,
      metrics: { messages: 0, toolCalls: 0 },
    })
    return { assignment, sessionId }
  }

  it('binds a read-only review to current assets saved by the test development assignment', async () => {
    const domain = memoryDomain()
    const repo = store(domain)
    const { agentId, preset } = TEST_DEVELOPMENT_AGENT
    const step = { id: 'dev', title: '测试开发', stage: 'development' as const, agentId, instruction: '编写 pytest', status: 'RUNNING' as const }
    const reviewStep = {
      id: 'review', title: '测试资产审核', stage: 'development' as const, agentId: REVIEWER_AGENT.code,
      role: 'review' as const, instruction: '审核实际测试资产', status: 'RUNNING' as const, dependsOn: ['dev'],
    }
    const { assignment, sessionId } = await runningDevelopment(repo, {
      kind: 'automation', plan: [step, reviewStep],
      scenarioComposition: {
        entry: 'testing:automation-dev', resolverVersion: 1, workspaceIdentity: 'scope', workspaceRevision: 0, projectRevision: 0,
        scenarioVersions: [], primaryScenarioIds: ['testing'], requiredScenarioIds: ['testing'],
        steps: [{ stepId: step.id, scenarioIds: ['testing'], agentId, preset }],
      },
    })
    const saved = 'a'.repeat(64)
    let current = saved
    let persisted = false
    const testAsset = vi.fn(async (_projectId: string, _workspace: string, request: { action: string }) => {
      if (request.action === 'write') persisted = true
      return { revision: persisted ? current : 'missing' }
    })
    const identities = new Map<string, SessionIdentity>([[sessionId, {
      sessionId, assignmentId: assignment.assignmentId, ticketId: assignment.ticketId, agentId, role: 'worker', preset,
    }]])
    const service = makeService(repo, undefined, identities, { testAsset, context: async () => undefined, bind: async () => undefined })
    const request = { kind: 'script', action: 'write', path: 'test_check.py', expectedRevision: 'missing', text: 'def test_check(): assert True' } as const
    await expect(service.scopedTestAsset(request, sessionId)).resolves.toEqual({ revision: saved })
    const eventTable = domain.table('events')
    expect(Array.from(eventTable.entries())).toEqual([
      [expect.any(String), expect.objectContaining({ type: 'test-asset.saved', message: '测试资产 script · ' + saved })],
    ])
    await eventTable.put('old-save', {
      eventId: 'old-save', ticketId: assignment.ticketId, at: NOW,
      type: 'test-asset.saved', message: '测试资产 data/internal/customer.json · ' + saved,
    })
    await eventTable.put('invalid-save', {
      eventId: 'invalid-save', ticketId: assignment.ticketId, at: NOW,
      type: 'test-asset.saved', message: '测试资产 script/old-project.py · invalid-revision',
    })
    const projectedEvents = service.events(assignment.ticketId)
    expect(projectedEvents.map(item => item.message)).toEqual([
      '测试资产 data · ' + saved, '测试资产已保存', '测试资产 script · ' + saved,
    ])
    const detail = service.ticket(assignment.ticketId, sessionId)
    expect(detail.sessions.find(item => item.sessionId === sessionId)?.testAssetWrites).toEqual([{ kind: 'script', revision: saved }])
    expect(detail.events).toEqual(projectedEvents)
    expect((await service.runCenter('demo')).events).toEqual([...projectedEvents].sort((a, b) => b.at.localeCompare(a.at)))
    expect(testAsset).toHaveBeenCalledWith('demo', 'scope', request)
    await repo.updateAssignment(assignment.assignmentId, current => ({ ...current, status: 'ENDED' }))
    await expect(service.scopedTestAsset(request, sessionId)).rejects.toThrow(/已结束/)
    expect(testAsset).toHaveBeenCalledTimes(2)

    const reviewSession = 'sa-reviewer-test-assets'
    const reviewAssignment = {
      ...assignment, agentId: REVIEWER_AGENT.code, assignmentId: 'asg-review', stepId: reviewStep.id,
      sessionIds: [reviewSession], currentSessionId: reviewSession, role: 'review' as const,
    }
    await repo.putAssignment(reviewAssignment)
    await repo.putSession({
      ...repo.session(sessionId)!, sessionId: reviewSession, assignmentId: reviewAssignment.assignmentId,
      agentId: REVIEWER_AGENT.code, preset: REVIEWER_PRESET.code, testAssetReviewFiles: undefined,
    })
    identities.set(reviewSession, {
      ...identities.get(sessionId)!, sessionId: reviewSession, assignmentId: reviewAssignment.assignmentId,
      agentId: REVIEWER_AGENT.code, preset: REVIEWER_PRESET.code,
    })
    await repo.updateTicket(assignment.ticketId, ticket => ({
      ...ticket, activeAssignmentId: reviewAssignment.assignmentId, activeStepId: reviewStep.id,
      plan: [{ ...step, status: 'PASSED' }, reviewStep],
    }))
    const settledFiles = repo.session(sessionId)?.testAssetReviewFiles ?? []
    await repo.updateSession(sessionId, item => ({
      ...item, testAssetReviewFiles: [...settledFiles, { kind: 'data', path: 'pending.json', writeId: 'interrupted' }],
    }))
    await expect(service.scopedTestAsset({ action: 'review' }, reviewSession)).rejects.toThrow(/写入未确认/)
    await repo.updateSession(sessionId, item => ({ ...item, testAssetReviewFiles: settledFiles }))
    const manifest = await service.scopedTestAsset({ action: 'review' }, reviewSession)
    expect(manifest).toMatchObject({
      files: [{ kind: 'script', path: request.path, revision: saved }],
      artifactRevision: expect.stringMatching(/^[a-f0-9]{64}$/), requiresCommit: false,
    })
    expect(service.ticket(assignment.ticketId, reviewSession).sessions[0]).not.toHaveProperty('testAssetReviewFiles')
    await expect(service.scopedTestAsset(request, reviewSession)).rejects.toThrow(/只能读取/)
    await expect(service.scopedTestAsset({ ...request, action: 'read', path: 'unrelated.py' }, reviewSession))
      .rejects.toThrow(/不属于当前审核范围/)
    const revision = 'artifactRevision' in manifest ? manifest.artifactRevision : undefined
    const review = {
      ticketId: assignment.ticketId, targetKind: 'code' as const, result: 'PASS' as const, summary: '测试资产可审',
    }
    await expect(service.submitReview(review, reviewSession)).rejects.toThrow(/绑定当前测试资产修订/)
    await expect(service.submitReview({ ...review, artifactRevision: revision }, reviewSession))
      .resolves.toMatchObject({ result: 'PASS', artifactRevision: revision })
    current = 'b'.repeat(64)
    await expect(service.submitReview({ ...review, artifactRevision: revision }, reviewSession)).rejects.toThrow(/修订已经变化/)
  })

  it('caps new evidence in the ticket detail while keeping older session identity', async () => {
    const repo = store()
    const service = makeService(repo)
    const { assignment, sessionId } = await runningDevelopment(repo, {})
    const session = repo.session(sessionId)!
    const first = { callSeq: 1, resultSeq: 2, tool: 'dsh_superagent_report', outcome: 'returned' as const }
    await repo.updateSession(sessionId, item => ({ ...item, toolEvidence: [first] }))
    for (let index = 1; index <= 64; index++) {
      await repo.putSession({ ...session, sessionId: 'later-' + index, startedAt: new Date(Date.UTC(2027, 0, index)).toISOString(), toolEvidence: [first] })
    }
    const detail = service.ticket(assignment.ticketId)
    expect(detail.sessions).toHaveLength(65)
    expect(detail.sessions.find(item => item.sessionId === sessionId)?.toolEvidence).toBeUndefined()
    expect(detail.sessions.find(item => item.sessionId === 'later-64')?.toolEvidence).toEqual([first])
  })

  it('adds the independent review to createTicket custom plans', async () => {
    const repo = store()
    const service = makeService(repo)
    const input: CreateTicketInput = {
      projectId: 'demo', title: '自定义计划', goal: '不能绕过审核', stages: ['development'],
      acceptance: [{ text: '完成' }], plan: customPlan, requestId: 'create-custom',
    }

    const view = await service.createTicket(input, 'sa-orchestrator-demo')

    expect(view.plan.some(step => step.stage === 'development' && step.role === 'review')).toBe(true)
  })

  it('adds the independent review when planTicket replaces an unstarted plan', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', autoCodeReview: true }))
    await repo.putTicket(baseTicket())
    const service = makeService(repo)

    const view = await service.planTicket('SA-POLICY', customPlan)

    expect(view.plan.at(-1)).toMatchObject({ stage: 'development', role: 'review', dependsOn: ['dev'] })
  })

  it('migrates legacy review booleans to dispatch modes', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({
      autonomy: 'confirm',
      autoRequirementReview: false,
      autoCodeReview: true,
    }))

    expect(makeService(repo).projectPolicy('demo')).toMatchObject({
      requirementReviewMode: 'manual',
      codeReviewMode: 'automatic',
    })
  })

  it('rejects legacy review keys on new policy saves', async () => {
    const service = makeService(store())

    await expect(service.setProjectPolicy('demo', { autoCodeReview: false } as never))
      .rejects.toThrow('未知策略字段')
  })

  it('rejects unknown, invalid, unsupported and stale policy patches', async () => {
    const service = makeService(store())

    await expect(service.setProjectPolicy('demo', { autoReview: true } as never)).rejects.toThrow('未知策略字段')
    await expect(service.setProjectPolicy('demo', { timeoutMinutes: 0 })).rejects.toThrow('timeoutMinutes')
    await expect(service.setProjectPolicy('demo', { autoPush: true })).rejects.toThrow('自动推送尚未接入')
    await expect(service.setProjectPolicy('demo', { autoCommit: false }, 999)).rejects.toThrow('策略版本冲突')
  })

  it('reports only capabilities the host can actually enforce', async () => {
    const service = makeService(store())

    const workspace = await service.workspace()

    expect(workspace.capabilities).toEqual({
      roleModelOverride: false,
      orchestratorModelInheritance: false,
      autoPush: false,
      autoMerge: false,
      projectWorkerLimit: false,
    })
    expect(workspace.maxConcurrentWorkers).toBeGreaterThan(0)
  })
  it('increments the policy revision after a valid save', async () => {
    const service = makeService(store())

    await service.setProjectPolicy('demo', { codeReviewMode: 'manual' }, 0)

    expect(service.projectPolicy('demo')).toMatchObject({ codeReviewMode: 'manual', revision: 1 })
  })

  it('automatically dispatches a readonly reviewer after a real execution report in confirm mode', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'automatic' }))
    await seedAgents(repo)
    const running = await runningDevelopment(repo)
    const identities = new Map<string, {
      sessionId: string
      ticketId: string
      assignmentId: string
      agentId: string
      role: 'worker'
      preset: string
    }>()
    identities.set(running.sessionId, {
      sessionId: running.sessionId,
      ticketId: 'SA-POLICY',
      assignmentId: running.assignment.assignmentId,
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const service = makeService(repo, 1, identities)

    const detail = await service.report({
      ticketId: 'SA-POLICY',
      state: 'ready',
      summary: '开发完成',
      requestId: 'report-exec-ready',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: '实现证据' }],
      deliverables: ['README.md'],
      unresolved: [],
    }, running.sessionId)

    const review = detail.assignments.find(item => item.role === 'review')
    expect(review).toMatchObject({
      agentId: 'agent-code-reviewer',
      stepId: 'review',
      role: 'review',
      status: 'RUNNING',
    })
    expect(detail.sessions.find(item => item.sessionId === review?.currentSessionId)).toMatchObject({
      preset: 'code-reviewer',
      status: 'RUNNING',
    })
    expect(detail.ticket).toMatchObject({
      status: 'IN_PROGRESS',
      activeStepId: 'review',
      activeAssignmentId: review?.assignmentId,
    })
    expect(detail.ticket.status).not.toBe('COMPLETED')
    const ensured = ((service as unknown as { testEnsuredSessions: Array<{ sessionId: string; permission: string; preset: string }> }).testEnsuredSessions)
    expect(ensured.find(item => item.sessionId === review?.currentSessionId)).toMatchObject({
      permission: 'read-only',
      preset: 'code-reviewer',
    })
  })

  it('records review dispatch when startTicket directly launches an automatic review', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'automatic' }))
    await seedAgents(repo)
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    await service.startTicket('SA-POLICY')

    expect(repo.assignments('SA-POLICY').find(item => item.role === 'review')).toMatchObject({
      agentId: 'agent-code-reviewer',
      status: 'RUNNING',
    })
    expect(repo.events('SA-POLICY').some(item => item.type === 'review.dispatch-started')).toBe(true)
  })

  it('records queued review dispatch when startTicket queued the review step before a slot opened', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'automatic' }))
    await seedAgents(repo)
    await repo.putTicket(baseTicket({
      projectRoot,
      ticketId: 'SA-OCCUPIED',
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-occupied',
    }))
    await repo.putAssignment({
      assignmentId: 'asg-occupied',
      ticketId: 'SA-OCCUPIED',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: 'occupy worker slot',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: ['sa-worker-occupied'],
      currentSessionId: 'sa-worker-occupied',
      attempt: 1,
      createdAt: NOW,
      startedAt: NOW,
    })
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo, 1)

    const queued = await service.startTicket('SA-POLICY')
    expect(queued.queuedAt).toBeTruthy()
    expect(queued.reviewDispatchRequestedAt).toBeTruthy()

    await repo.updateAssignment('asg-occupied', current => ({
      ...current,
      status: 'ENDED',
      endReason: 'COMPLETED',
      endedAt: NOW,
    }))
    await repo.updateTicket('SA-OCCUPIED', current => ({
      ...current,
      status: 'COMPLETED',
      activeAssignmentId: undefined,
    }))
    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const dispatched = repo.events('SA-POLICY').find(item => item.type === 'review.dispatch-started')
    expect(dispatched?.message).toContain('队列补派')
  })

  it('queues an automatic review after a real report and drains it as a review when a slot opens', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'automatic' }))
    await seedAgents(repo)
    await repo.putTicket(baseTicket({
      projectRoot,
      ticketId: 'SA-OCCUPIED',
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-occupied',
    }))
    await repo.putAssignment({
      assignmentId: 'asg-occupied',
      ticketId: 'SA-OCCUPIED',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '占用槽位',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: ['sa-worker-occupied'],
      currentSessionId: 'sa-worker-occupied',
      attempt: 1,
      createdAt: NOW,
      startedAt: NOW,
    })
    const running = await runningDevelopment(repo)
    const identities = new Map<string, {
      sessionId: string
      ticketId: string
      assignmentId: string
      agentId: string
      role: 'worker'
      preset: string
    }>()
    identities.set(running.sessionId, {
      sessionId: running.sessionId,
      ticketId: 'SA-POLICY',
      assignmentId: running.assignment.assignmentId,
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const service = makeService(repo, 1, identities)

    const reported = await service.report({
      ticketId: 'SA-POLICY',
      state: 'ready',
      summary: '开发完成',
      requestId: 'report-exec-queued-review',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: '实现证据' }],
      deliverables: ['README.md'],
      unresolved: [],
    }, running.sessionId)

    expect(reported.ticket).toMatchObject({
      status: 'REVIEW',
      waitingOn: 'queue',
    })
    expect(reported.ticket.queuedAt).toBeTruthy()
    expect(reported.ticket.reviewDispatchRequestedAt).toBeTruthy()
    expect(reported.assignments.filter(item => item.role === 'review')).toHaveLength(0)
    const board = await service.board('demo')
    const policyTicket = board.tickets.find(item => item.ticket.ticketId === 'SA-POLICY')
    expect(policyTicket?.queuePosition).toBe(1)
    expect(policyTicket?.ticket.nextAction).toMatchObject({ kind: 'wait', label: '代码独立审核已排队' })
    expect(board.stats).toMatchObject({ queued: 1, review: 0 })

    await repo.updateAssignment('asg-occupied', current => ({
      ...current,
      status: 'ENDED',
      endReason: 'COMPLETED',
      endedAt: NOW,
    }))
    await repo.updateTicket('SA-OCCUPIED', current => ({
      ...current,
      status: 'COMPLETED',
      activeAssignmentId: undefined,
    }))
    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const assignment = repo.assignments('SA-POLICY').find(item => item.role === 'review')
    expect(assignment).toMatchObject({
      agentId: 'agent-code-reviewer',
      status: 'RUNNING',
    })
    expect(repo.ticket('SA-POLICY')).toMatchObject({
      status: 'IN_PROGRESS',
      activeStepId: 'review',
      activeAssignmentId: assignment?.assignmentId,
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
    expect(repo.events('SA-POLICY').map(item => item.type)).toEqual(expect.arrayContaining([
      'review.dispatch-queued',
      'review.dispatch-started',
    ]))
  })

  it('keeps manual review pending after a real report and starts it from the resulting REVIEW state', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    const running = await runningDevelopment(repo)
    const identities = new Map<string, {
      sessionId: string
      ticketId: string
      assignmentId: string
      agentId: string
      role: 'worker'
      preset: string
    }>()
    identities.set(running.sessionId, {
      sessionId: running.sessionId,
      ticketId: 'SA-POLICY',
      assignmentId: running.assignment.assignmentId,
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const service = makeService(repo, 1, identities)

    const reported = await service.report({
      ticketId: 'SA-POLICY',
      state: 'ready',
      summary: '开发完成',
      requestId: 'report-exec-manual',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: '实现证据' }],
      deliverables: ['README.md'],
      unresolved: [],
    }, running.sessionId)

    expect(reported.ticket.status).toBe('REVIEW')
    expect(reported.assignments.filter(item => item.role === 'review')).toHaveLength(0)

    const dispatched = await service.startReview('SA-POLICY', 'code')
    expect(dispatched.ticket).toMatchObject({ status: 'IN_PROGRESS', activeStepId: 'review' })
    expect(dispatched.assignments.find(item => item.role === 'review')).toMatchObject({
      agentId: 'agent-code-reviewer',
      status: 'RUNNING',
    })
  })

  it('dispatches an existing pending review immediately when its policy changes to automatic', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket({
      ...readyReviewTicket(),
      status: 'REVIEW',
      attempt: 1,
    })
    const service = makeService(repo, 1)

    await service.setProjectPolicy('demo', { codeReviewMode: 'automatic' })

    const review = repo.assignments('SA-POLICY').find(item => item.role === 'review')
    expect(review).toMatchObject({
      agentId: 'agent-code-reviewer',
      status: 'RUNNING',
    })
    expect(repo.ticket('SA-POLICY')).toMatchObject({
      status: 'IN_PROGRESS',
      activeAssignmentId: review?.assignmentId,
      activeStepId: 'review',
    })
  })

  it('keeps the review node and blocks automatic dispatch in manual mode', async () => {
    const repo = store()
    const manual = { autonomy: 'confirm', codeReviewMode: 'manual' } as Partial<ProjectPolicy>
    await repo.putConfig('project-policy:demo', JSON.stringify(manual))
    await repo.putTicket(baseTicket({
      status: 'READY',
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'PENDING', dependsOn: ['dev'] },
      ],
    }))
    const service = makeService(repo)

    await expect(service.startTicket('SA-POLICY')).rejects.toThrow('请人工启动独立审核')
    expect(repo.ticket('SA-POLICY')?.plan.find(step => step.role === 'review')).toMatchObject({ status: 'PENDING' })
  })
  it('does not relaunch a pending review in manual mode', async () => {
    const repo = store()
    await repo.putConfig('project-policy:demo', JSON.stringify({ autonomy: 'confirm', codeReviewMode: 'manual' }))
    await repo.putTicket(baseTicket({
      status: 'REVIEW',
      attempt: 1,
      activeAssignmentId: 'asg-review',
      plan: [
        { id: 'dev', title: '开发', stage: 'development', agentId: 'agent-developer', instruction: '实现', role: 'execute', status: 'PASSED' },
        { id: 'review', title: '代码审核', stage: 'development', agentId: 'agent-code-reviewer', instruction: '审核', role: 'review', status: 'FAILED', dependsOn: ['dev'] },
      ],
    }))
    const assignment: AssignmentRecord = {
      assignmentId: 'asg-review',
      ticketId: 'SA-POLICY',
      agentId: 'agent-code-reviewer',
      stage: 'development',
      stepId: 'review',
      role: 'review',
      instruction: '审核',
      expectedOutput: '审核结论',
      status: 'ENDED',
      sessionIds: [],
      attempt: 1,
      createdAt: NOW,
      endedAt: NOW,
      endReason: 'FAILED',
    }
    await repo.putAssignment(assignment)
    const service = makeService(repo)

    await expect(service.retryTicket('SA-POLICY', 'new-session')).rejects.toThrow('请人工启动独立审核')

    expect(repo.sessions('SA-POLICY')).toHaveLength(0)
  })

  it('dispatches the fixed code reviewer for a manual review request', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    const detail = await service.startReview('SA-POLICY', 'code')

    const assignment = detail.assignments.find(item => item.role === 'review')
    expect(assignment).toMatchObject({
      agentId: 'agent-code-reviewer',
      stepId: 'review',
      role: 'review',
      status: 'RUNNING',
    })
    expect(detail.sessions.find(item => item.sessionId === assignment?.currentSessionId)).toMatchObject({
      preset: 'code-reviewer',
      status: 'RUNNING',
    })
    expect(detail.ticket).toMatchObject({
      status: 'IN_PROGRESS',
      activeAssignmentId: assignment?.assignmentId,
      activeStepId: 'review',
    })
    expect(detail.ticket.reviewDispatchRequestedAt).toBeUndefined()
    expect(repo.events('SA-POLICY').some(item => item.type === 'review.dispatch-started')).toBe(true)
  })

  it('makes repeated manual review requests idempotent', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    await service.startReview('SA-POLICY', 'code')
    await service.startReview('SA-POLICY', 'code')

    expect(repo.assignments('SA-POLICY').filter(item => item.role === 'review')).toHaveLength(1)
    expect(repo.sessions('SA-POLICY')).toHaveLength(1)
  })

  it('queues a manual review when every worker slot is occupied and drains it as a review', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket(baseTicket({
      projectRoot,
      ticketId: 'SA-OCCUPIED',
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-occupied',
    }))
    await repo.putAssignment({
      assignmentId: 'asg-occupied',
      ticketId: 'SA-OCCUPIED',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '占用槽位',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: [],
      attempt: 1,
      createdAt: NOW,
    })
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo, 1)

    const queued = await service.startReview('SA-POLICY', 'code')
    expect(queued.ticket).toMatchObject({ status: 'READY', waitingOn: 'queue' })
    expect(queued.ticket.reviewDispatchRequestedAt).toBeTruthy()
    expect(queued.ticket.queuedAt).toBeTruthy()
    expect(queued.assignments).toHaveLength(0)

    await repo.updateAssignment('asg-occupied', current => ({ ...current, status: 'ENDED', endReason: 'COMPLETED', endedAt: NOW }))
    await (service as unknown as { drainWorkerQueue(): Promise<void> }).drainWorkerQueue()

    const assignment = repo.assignments('SA-POLICY').find(item => item.role === 'review')
    expect(assignment).toMatchObject({ agentId: 'agent-code-reviewer', status: 'RUNNING' })
    expect(assignment?.dispatchTimings).toMatchObject([{ queuedAt: queued.ticket.queuedAt }])
    expect(repo.ticket('SA-POLICY')).toMatchObject({
      status: 'IN_PROGRESS',
      activeAssignmentId: assignment?.assignmentId,
      activeStepId: 'review',
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
  })

  it('automatically dispatches the fixed reviewer in automatic mode', async () => {
    const repo = store()
    await seedAgents(repo)
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    const view = await service.startTicket('SA-POLICY')

    const assignment = repo.assignments('SA-POLICY').find(item => item.role === 'review')
    expect(view).toMatchObject({ status: 'IN_PROGRESS', activeStepId: 'review' })
    expect(assignment).toMatchObject({
      agentId: 'agent-code-reviewer',
      stepId: 'review',
      role: 'review',
      status: 'RUNNING',
    })
    expect(repo.sessions('SA-POLICY').find(item => item.sessionId === assignment?.currentSessionId)).toMatchObject({
      preset: 'code-reviewer',
      status: 'RUNNING',
    })
  })

  it('blocks instead of showing a retryable review when automatic reviewer dispatch fails', async () => {
    const repo = store()
    for (const agent of AGENT_SEEDS.filter(item => item.agentId !== 'agent-code-reviewer')) await repo.putAgent(agent)
    const running = await runningDevelopment(repo)
    const identities = new Map<string, {
      sessionId: string
      ticketId: string
      assignmentId: string
      agentId: string
      role: 'worker'
      preset: string
    }>()
    identities.set(running.sessionId, {
      sessionId: running.sessionId,
      ticketId: 'SA-POLICY',
      assignmentId: running.assignment.assignmentId,
      agentId: 'agent-developer',
      role: 'worker',
      preset: 'development-engineer',
    })
    const service = makeService(repo, 1, identities)

    const detail = await service.report({
      ticketId: 'SA-POLICY',
      state: 'ready',
      summary: '开发完成',
      requestId: 'report-reviewer-missing',
      evidence: [{ acId: 'AC-1', kind: 'file', locator: 'README.md', note: '实现证据' }],
      deliverables: ['README.md'],
      unresolved: [],
    }, running.sessionId)

    expect(detail.ticket).toMatchObject({
      status: 'BLOCKED',
      activeAssignmentId: undefined,
      activeStepId: undefined,
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
    expect(detail.ticket.blockedReason).toContain('固定代码 Reviewer 未绑定')
    expect(detail.assignments.some(item => item.role === 'review')).toBe(false)
    expect(detail.sessions.some(item => item.preset === 'code-reviewer')).toBe(false)
    expect(detail.events.some(item => item.type === 'review.dispatch-failed')).toBe(true)
    expect(detail.events.some(item => item.type === 'ticket.auto-advance-failed')).toBe(true)
  })

  it('rejects a queued manual review when the fixed reviewer is disabled', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    const reviewer = AGENT_SEEDS.find(item => item.agentId === 'agent-code-reviewer')!
    await repo.putAgent({ ...reviewer, enabled: false })
    await repo.putTicket(readyReviewTicket())

    await expect(makeService(repo).startReview('SA-POLICY', 'code'))
      .rejects.toThrow('固定代码 Reviewer 未绑定：需要 agent-code-reviewer / code-reviewer，且 enabled、assignable')
    expect(repo.assignments('SA-POLICY')).toHaveLength(0)
    expect(repo.sessions('SA-POLICY')).toHaveLength(0)
  })

  it('rejects a queued manual review when the fixed reviewer is not assignable', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    const reviewer = AGENT_SEEDS.find(item => item.agentId === 'agent-code-reviewer')!
    await repo.putAgent({ ...reviewer, assignable: false })
    await repo.putTicket(readyReviewTicket())

    await expect(makeService(repo).startReview('SA-POLICY', 'code'))
      .rejects.toThrow('固定代码 Reviewer 未绑定：需要 agent-code-reviewer / code-reviewer，且 enabled、assignable')
    expect(repo.assignments('SA-POLICY')).toHaveLength(0)
    expect(repo.sessions('SA-POLICY')).toHaveLength(0)
  })

  it('rejects a queued manual review when the fixed reviewer is missing', async () => {
    const repo = store()
    await manualPolicy(repo)
    for (const agent of AGENT_SEEDS.filter(item => item.agentId !== 'agent-code-reviewer')) await repo.putAgent(agent)
    await repo.putTicket(readyReviewTicket())

    await expect(makeService(repo).startReview('SA-POLICY', 'code'))
      .rejects.toThrow('固定代码 Reviewer 未绑定：需要 agent-code-reviewer / code-reviewer，且 enabled、assignable')
    expect(repo.assignments('SA-POLICY')).toHaveLength(0)
    expect(repo.sessions('SA-POLICY')).toHaveLength(0)
  })

  it('drains a queued manual review when the active assignment times out', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket(baseTicket({
      projectRoot,
      ticketId: 'SA-OCCUPIED',
      status: 'IN_PROGRESS',
      activeAssignmentId: 'asg-occupied',
    }))
    await repo.putAssignment({
      assignmentId: 'asg-occupied',
      ticketId: 'SA-OCCUPIED',
      agentId: 'agent-developer',
      stage: 'development',
      instruction: '占用槽位',
      expectedOutput: 'report',
      status: 'RUNNING',
      sessionIds: ['sa-worker-occupied'],
      currentSessionId: 'sa-worker-occupied',
      attempt: 1,
      createdAt: NOW,
      startedAt: NOW,
      deadlineAt: '2026-11-08T00:05:00.000Z',
    })
    await repo.putSession({
      sessionId: 'sa-worker-occupied',
      assignmentId: 'asg-occupied',
      ticketId: 'SA-OCCUPIED',
      agentId: 'agent-developer',
      preset: 'development-engineer',
      status: 'RUNNING',
      startedAt: NOW,
      metrics: { messages: 0, toolCalls: 0 },
    })
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo, 1)

    const queued = await service.startReview('SA-POLICY', 'code')
    expect(queued.ticket).toMatchObject({ status: 'READY', waitingOn: 'queue' })
    expect(queued.ticket.reviewDispatchRequestedAt).toBeTruthy()

    await (service as unknown as { expireAssignments(now: Date): Promise<void> })
      .expireAssignments(new Date('2026-11-08T00:16:00.000Z'))

    const assignment = repo.assignments('SA-POLICY').find(item => item.role === 'review')
    expect(assignment).toMatchObject({ agentId: 'agent-code-reviewer', status: 'RUNNING' })
    expect(repo.ticket('SA-POLICY')).toMatchObject({
      status: 'IN_PROGRESS',
      activeAssignmentId: assignment?.assignmentId,
      activeStepId: 'review',
      queuedAt: undefined,
      reviewDispatchRequestedAt: undefined,
    })
    expect(repo.session('sa-worker-occupied')?.status).toBe('TIMED_OUT')
  })

  it('rejects a fixed reviewer with the wrong preset before creating an assignment', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    const reviewer = AGENT_SEEDS.find(item => item.agentId === 'agent-code-reviewer')!
    await repo.putAgent({ ...reviewer, preset: 'development-engineer' })
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    await expect(service.startReview('SA-POLICY', 'code'))
      .rejects.toThrow('固定代码 Reviewer 未绑定：需要 agent-code-reviewer / code-reviewer，且 enabled、assignable')

    expect(repo.assignments('SA-POLICY')).toHaveLength(0)
    expect(repo.sessions('SA-POLICY')).toHaveLength(0)
  })
  it('rejects a mismatched review target and records why dispatch was rejected', async () => {
    const repo = store()
    await manualPolicy(repo)
    await seedAgents(repo)
    await repo.putTicket(readyReviewTicket())
    const service = makeService(repo)

    await expect(service.startReview('SA-POLICY', 'requirement')).rejects.toThrow('代码步骤只能启动代码独立审核')
    expect(repo.events('SA-POLICY').some(item => item.type === 'review.dispatch-rejected')).toBe(true)
    expect(repo.assignments('SA-POLICY')).toHaveLength(0)
  })

  it('rejects manual review dispatch outside a manual READY review gate', async () => {
    const automatic = store()
    await seedAgents(automatic)
    await automatic.putTicket(readyReviewTicket())
    await expect(makeService(automatic).startReview('SA-POLICY', 'code'))
      .rejects.toThrow('当前审核策略不是人工启动')

    const manual = store()
    await manualPolicy(manual)
    await seedAgents(manual)
    await manual.putTicket(readyReviewTicket({ status: 'IN_PROGRESS', activeAssignmentId: 'asg-running' }))
    await manual.putAssignment({
      assignmentId: 'asg-running', ticketId: 'SA-POLICY', agentId: 'agent-developer', stage: 'development',
      instruction: '执行', expectedOutput: 'report', status: 'RUNNING', sessionIds: [], attempt: 1, createdAt: NOW,
    })
    await expect(makeService(manual).startReview('SA-POLICY', 'code'))
      .rejects.toThrow('Ticket 已有正在执行的 Assignment')
  })

})
