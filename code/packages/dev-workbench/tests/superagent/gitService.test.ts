import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import type { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { ReleasesView } from '../../src/shared/api.ts'
import { resolveVersionTarget } from '../../src/superagent/host/version-target.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'
import type { ApprovalRecord, DeliverableRecord, EvalRecord, EventRecord, MandateRecord, TicketRecord, IsolationRecord } from '../../src/superagent/host/schema.ts'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 30_000 })

let root = ''
let projectRoot = ''
let reportRoot = ''
let lease: IsolationRecord | undefined
let versionLedger: ReleasesView | undefined
let remote = ''
let ticket: TicketRecord
let approvals: ApprovalRecord[] = []
let mandates: MandateRecord[] = []
let deliverables: DeliverableRecord[] = []
let events: EventRecord[] = []
let evals: EvalRecord[] = []

const SESSION = 'sa-worker-git-test'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeTicket(): TicketRecord {
  return {
    ticketId: 'SA-GIT', projectId: 'demo', projectRoot, title: 'Git workflow', goal: 'prove git',
    kind: 'requirement', sourceKind: 'chat', status: 'IN_PROGRESS', stage: 'development',
    stages: [{ name: 'development', status: 'RUNNING' }], acceptance: [{ acId: 'AC-1', text: 'done', status: 'pending' }],
    plan: [], autonomy: 'confirm', priority: 'P2', mode: 'async', attempt: 1, maxAttempts: 3,
    latestEvalId: 'eval-git',
    dependsOn: [], revision: 1, createdBy: 'tester', createdAt: 'x', updatedAt: 'x', links: [],
  }
}

function makeStore(): Store {
  return {
    ticket: () => ticket,
    isolation: () => lease,
    isolations: () => lease ? [lease] : [],
    updateTicket: async (_id: string, fn: (value: TicketRecord) => TicketRecord) => {
      ticket = fn(ticket)
      return ticket
    },
    approval: (id: string) => approvals.find(item => item.approvalId === id),
    approvals: () => [...approvals],
    putApproval: async (value: ApprovalRecord) => { approvals.push(value) },
    updateApproval: async (id: string, fn: (value: ApprovalRecord) => ApprovalRecord) => {
      const index = approvals.findIndex(item => item.approvalId === id)
      approvals[index] = fn(approvals[index])
      return approvals[index]
    },
    mandates: () => [...mandates],
    putMandate: async (value: MandateRecord) => { mandates.push(value) },
    updateMandate: async (id: string, fn: (value: MandateRecord) => MandateRecord) => {
      const index = mandates.findIndex(item => item.mandateId === id)
      mandates[index] = fn(mandates[index])
      return mandates[index]
    },
    pendingReports: () => [],
    reports: () => [],
    deliverables: () => [...deliverables],
    putDeliverable: async (value: DeliverableRecord) => { deliverables.push(value) },
    appendEvent: async (ticketId: string, type: string, message: string) => {
      events.push({ eventId: `e-${events.length}`, ticketId, at: new Date().toISOString(), type, message })
    },
    events: () => [...events],
    // 实时授权复核要求分派与 Session 记录可查且仍在运行，stub 必须反映这条真实契约，
    // 否则 fail-closed 会把用例本身挡在门外，测不到 Git 行为。
    assignment: () => ({
      assignmentId: 'asg-1', isolationId: lease?.isolationId, ticketId: ticket.ticketId, agentId: 'agent-developer', stage: ticket.stage,
      instruction: '', expectedOutput: '', status: 'RUNNING', sessionIds: [SESSION], currentSessionId: SESSION,
      attempt: 1, createdAt: 'x',
    }),
    session: () => ({
      sessionId: SESSION, assignmentId: 'asg-1', isolationId: lease?.isolationId, executionRoot: lease?.executionRoot, ticketId: ticket.ticketId, agentId: 'agent-developer',
      preset: 'development-engineer', status: 'RUNNING', startedAt: 'x',
    }),
    eval: (id: string) => evals.find(item => item.evalId === id),
    evals: () => [...evals],
    reviews: () => [],
    config: () => undefined,
    putConfig: async () => undefined,
  } as unknown as Store
}

function makePolicy(): PolicyEngine {
  return {
    identity: (sessionId: string) => sessionId === SESSION
      ? { sessionId, ticketId: ticket.ticketId, assignmentId: 'asg-1', agentId: 'agent-developer', role: 'worker', preset: 'development-engineer' }
      : undefined,
    policyVersion: () => 1,
    mandateAllows: (_identity: unknown, operation: string) => mandates.find(item => item.operation === operation && !item.revokedAt),
    block: async (_ticketId: string, reason: string) => {
      ticket = { ...ticket, status: 'BLOCKED', blockedReason: reason, revision: ticket.revision + 1 }
    },
  } as unknown as PolicyEngine
}

function makeService(): SuperagentService {
  const runtime = {} as Runtime
  const workbench = (versionLedger ? { available: () => true, project: async () => ({id:'demo',name:'Demo',projectRoot,sourceCheckoutPath:projectRoot}), releaseTargetSnapshot: async () => versionLedger! } : {}) as WorkbenchPort
  const policy = makePolicy()
  return new SuperagentService({
    store: makeStore(),
    config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
    runtime,
    workbench,
    policy,
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sa-service-git-'))
  git(root, ['init', '-b', 'main'])
  git(root, ['config', 'user.name', 'SuperAgent Test'])
  git(root, ['config', 'user.email', 'sa-test@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  await writeFile(join(root, '.gitignore'), '.dev-workbench/\n', 'utf8')
  await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', 'initial'])

  remote = await mkdtemp(join(tmpdir(), 'sa-service-remote-'))
  git(remote, ['init', '--bare', '-b', 'main'])
  git(root, ['remote', 'add', 'origin', remote])
  git(root, ['push', '-u', 'origin', 'main'])

  projectRoot = root
  git(projectRoot, ['switch', '--detach'])
  root = await mkdtemp(join(tmpdir(), 'sa-git-worktree-'))
  git(projectRoot, ['worktree', 'add', root, 'main'])
  reportRoot = await mkdtemp(join(tmpdir(), 'sa-git-report-'))
  lease = { isolationId: 'lease-git', ticketId: 'SA-GIT', assignmentId: 'asg-1', sessionId: SESSION,
    projectRoot, repoRoot: projectRoot, executionRoot: root, worktreePath: root, dataRoot: root, reportRoot,
    env: {}, intent: 'write', mode: 'worktree', status: 'leased', cleanup: 'on-complete', createdAt: 'x' }
  ticket = makeTicket()
  evals = [{ evalId: 'eval-git', ticketId: 'SA-GIT', gate: 'PASS', decision: 'PASS', checks: [], createdAt: 'x' } as unknown as EvalRecord]
  approvals = []
  mandates = []
  deliverables = []
  events = []
})

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  if (remote) await rm(remote, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  root = ''
  projectRoot = ''
  if (reportRoot) await rm(reportRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  reportRoot = ''
  lease = undefined
  versionLedger = undefined
  remote = ''
})

describe('service git workflow', () => {
  it('never creates a task branch in the original checkout when no live isolation lease exists', async () => {
    const service = makeService()
    lease = undefined
    const before = git(projectRoot, ['rev-parse', 'HEAD'])
    await expect(service.git('SA-GIT', 'branch', {}, SESSION)).rejects.toThrow(/isolation lease/i)
    expect(git(projectRoot, ['branch', '--show-current'])).toBe('')
    expect(git(projectRoot, ['rev-parse', 'HEAD'])).toBe(before)
    expect(git(projectRoot, ['branch', '--list', 'sa/sa-git'])).toBe('')
  })

  it.each(['released', 'wrong-assignment', 'readonly', 'shared-root', 'unrelated-repository'] as const)('rejects %s lease before any Git write', async kind => {
    const service = makeService()
    const prior = git(projectRoot, ['rev-parse', 'HEAD'])
    const current = lease!
    if (kind === 'released') lease = { ...current, status: 'released' }
    else if (kind === 'wrong-assignment') lease = { ...current, assignmentId: 'other' }
    else if (kind === 'readonly') lease = { ...current, intent: 'read' }
    else if (kind === 'shared-root') lease = { ...current, executionRoot: projectRoot, worktreePath: projectRoot }
    else lease = { ...current, executionRoot: remote, worktreePath: remote }
    await expect(service.git('SA-GIT', 'branch', {}, SESSION)).rejects.toThrow()
    expect(git(projectRoot, ['rev-parse', 'HEAD'])).toBe(prior)
    expect(git(projectRoot, ['branch', '--list', 'sa/sa-git'])).toBe('')
    expect(events).toHaveLength(0)
  })

  it('uses saved version base instead of default HEAD and rejects target drift', async () => {
    git(projectRoot, ['switch', '-c', 'release/example'])
    await writeFile(join(projectRoot, 'README.md'), 'version baseline'); git(projectRoot, ['commit', '-am', 'version baseline'])
    git(projectRoot, ['switch', '--detach'])
    git(projectRoot, ['update-ref','refs/remotes/origin/release/example','refs/heads/release/example'])
    git(projectRoot, ['remote','set-url','origin','https://github.com/acme/demo.git'])
    versionLedger = { projectId: 'demo', revision: 1, errors: [], git: { available: true, repos: [{ root: projectRoot }] }, releases: [{
      releaseId: 'V1', status: 'active', repository: 'acme/demo', repositoryStatus: 'confirmed', owner: 'maintainer', targetBranch: 'release/example', baselineBranch: 'main', requirements: [{ requirementId: 'REQ-1', targetBranch: 'release/example' }],
    }] } as unknown as ReleasesView
    ticket.links = [{ kind: 'requirement', id: 'REQ-1', title: 'one' }]
    ticket.versionTarget = await resolveVersionTarget(versionLedger, 'demo', projectRoot, ['REQ-1'], projectRoot)
    lease!.seedCommit = ticket.versionTarget!.initialBaseCommit
    git(root, ['switch', '--detach', lease!.seedCommit])
    const service = makeService()
    lease!.gitRepository = 'acme/demo'
    lease!.gitScope = { repository: 'acme/demo', branch: 'sa/wrong-ticket' }
    await expect(service.git('SA-GIT', 'branch', {}, SESSION)).rejects.toThrow(/scope/)
    expect(git(projectRoot, ['branch','--list','sa/sa-git'])).toBe('')
    lease!.gitScope = { repository: 'acme/demo', branch: 'sa/sa-git' }
    await expect(service.git('SA-GIT', 'branch', { base: 'main' }, SESSION)).rejects.toThrow(/release\/example/)
    expect(await service.git('SA-GIT', 'branch', {}, SESSION)).toMatchObject({ branch: 'sa/sa-git', base: 'release/example' })
    expect(git(root, ['rev-parse','HEAD'])).toBe(git(projectRoot, ['rev-parse','release/example']))
    await writeFile(join(root,'feature.ts'),'feature'); await service.git('SA-GIT', 'commit', { message: 'feat: version feature' }, SESSION)
    expect(await service.git('SA-GIT', 'review', {}, SESSION)).toMatchObject({ base: 'release/example' })
    versionLedger.releases[0].owner = 'changed'
    await expect(service.git('SA-GIT','push',{}, SESSION)).rejects.toThrow(/版本目标/)
    expect(approvals).toHaveLength(0)
  })

  it('runs branch, commit, review and blocks push until a mandate exists', async () => {
    const service = makeService()
    expect(await service.git('SA-GIT', 'status', {}, SESSION)).toMatchObject({ branch: 'main', base: 'main' })
    expect(await service.git('SA-GIT', 'branch', {}, SESSION)).toMatchObject({ branch: 'sa/sa-git' })

    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    const commit = await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)
    expect(commit).toMatchObject({ branch: 'sa/sa-git' })

    const review = await service.git('SA-GIT', 'review', {}, SESSION)
    expect(review).toMatchObject({ branch: 'sa/sa-git', base: 'main' })
    expect(String(review.reviewPath).replaceAll('\\','/')).toContain(reportRoot.replaceAll('\\','/'))
    expect(await readFile(String(review.reviewPath),'utf8')).toContain('Code review')
    expect(git(root, ['status','--porcelain','--ignored=matching'])).toBe('')
    expect(deliverables.some(item => item.kind === 'review' && item.name === `code-review-${String(review.head)}`)).toBe(true)
    expect(events.some(item => item.type === 'git.reviewed')).toBe(true)

    const firstPush = await service.git('SA-GIT', 'push', {}, SESSION)
    expect(firstPush).toMatchObject({ status: 'approval_required' })
    expect(ticket.status).toBe('BLOCKED')
    expect(approvals).toHaveLength(1)
    expect(approvals[0].operation).toBe('git:push:sa/sa-git')

    await service.grantMandate('SA-GIT', approvals[0].operation, 'once', 'tester')
    const pushed = await service.git('SA-GIT', 'push', {}, SESSION)
    expect(pushed).toMatchObject({ status: 'pushed', branch: 'sa/sa-git' })
    expect(mandates[0].revokedAt).toBeTruthy()
    expect(git(remote, ['rev-parse', 'refs/heads/sa/sa-git'])).toMatch(/^[0-9a-f]{40}$/)
    expect(events.some(item => item.type === 'git.pushed')).toBe(true)
  })

  it('requires a fresh approval to merge and records the merge event', async () => {
    const service = makeService()
    await service.git('SA-GIT', 'branch', {}, SESSION)
    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)
    await service.git('SA-GIT', 'review', {}, SESSION)

    const firstMerge = await service.git('SA-GIT', 'merge', {}, SESSION)
    expect(firstMerge).toMatchObject({ status: 'approval_required' })
    const source = git(root, ['rev-parse', 'HEAD'])
    const base = git(root, ['rev-parse', 'main'])
    expect(approvals[0].operation).toBe(`git:merge:sa/sa-git:main:${source}:${base}`)

    await service.grantMandate('SA-GIT', approvals[0].operation, 'once', 'tester')
    const merged = await service.git('SA-GIT', 'merge', {}, SESSION)
    expect(merged).toMatchObject({ status: 'merged', base: 'main' })
    expect(events.some(item => item.type === 'git.merged')).toBe(true)
    expect(git(root, ['show', 'main:feature.ts'])).toBe('export const feature = true')
    await readFile(join(root, 'README.md'), 'utf8')
  })

  it('ignores ticket-wide mandates for push and requires a fresh approval', async () => {
    const service = makeService()
    await service.git('SA-GIT', 'branch', {}, SESSION)
    await writeFile(join(root, 'feature.ts'), 'export const feature = true\\n', 'utf8')
    await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)
    await service.git('SA-GIT', 'review', {}, SESSION)

    await expect(service.grantMandate('SA-GIT', 'git:push:sa/sa-git', 'ticket', 'tester')).rejects.toThrow(/一次性/)
    const push = await service.git('SA-GIT', 'push', {}, SESSION)
    expect(push).toMatchObject({ status: 'approval_required' })
    expect(approvals).toHaveLength(1)
    expect(ticket.status).toBe('BLOCKED')
  })

  it('exposes log, diff, fetch and pull through the service', async () => {
    const service = makeService()
    await service.git('SA-GIT', 'branch', {}, SESSION)

    // Advance the remote base before the task branch has local commits, so pull can fast-forward.
    git(root, ['switch', 'main'])
    await writeFile(join(root, 'upstream.ts'), 'export const upstream = true\n', 'utf8')
    git(root, ['add', '-A'])
    git(root, ['commit', '-m', 'feat: upstream'])
    git(root, ['push', 'origin', 'main'])
    git(root, ['switch', 'sa/sa-git'])

    const pulled = await service.git('SA-GIT', 'pull', {}, SESSION)
    expect(pulled).toMatchObject({ branch: 'sa/sa-git', base: 'main', remote: 'origin' })
    expect(events.some(item => item.type === 'git.pulled')).toBe(true)

    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)

    const log = await service.git('SA-GIT', 'log', { limit: 3 }, SESSION)
    expect(log).toMatchObject({ branch: 'sa/sa-git' })
    expect(Array.isArray(log.entries)).toBe(true)

    const diff = await service.git('SA-GIT', 'diff', {}, SESSION)
    expect(diff).toMatchObject({ branch: 'sa/sa-git', base: 'main' })
    expect(Array.isArray(diff.files)).toBe(true)

    const fetched = await service.git('SA-GIT', 'fetch', {}, SESSION)
    expect(fetched).toMatchObject({ remote: 'origin' })
  })

  it('rejects git calls from a non-worker session', async () => {
    const service = makeService()
    // 未注册的会话在实时授权门就被挡下，比后置的角色判断更早、更明确。
    await expect(service.git('SA-GIT', 'status', {}, 'someone-else')).rejects.toThrow(/未被注册/)
  })
})
