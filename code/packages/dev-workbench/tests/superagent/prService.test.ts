import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../../src/superagent/host/config.ts'
import type { GhPort, PullRequestState } from '../../src/superagent/host/gh.ts'
import type { PolicyEngine } from '../../src/superagent/host/policy.ts'
import type { Runtime } from '../../src/superagent/host/runtime.ts'
import { SuperagentService } from '../../src/superagent/host/service.ts'
import type { Store } from '../../src/superagent/host/store.ts'
import type { WorkbenchPort } from '../../src/superagent/host/workbench.ts'
import type { ApprovalRecord, DeliverableRecord, EvalRecord, EventRecord, MandateRecord, TicketRecord, IsolationRecord } from '../../src/superagent/host/schema.ts'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 30_000 })

const SESSION = 'sa-worker-git-test'
const GITHUB_URL = 'https://github.com/acme/demo.git'

let root = ''
let projectRoot = ''
let reportRoot = ''
let lease: IsolationRecord | undefined
let remote = ''
let ticket: TicketRecord
let approvals: ApprovalRecord[] = []
let mandates: MandateRecord[] = []
let deliverables: DeliverableRecord[] = []
let events: EventRecord[] = []
let evals: EvalRecord[] = []

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function ticketRecord(): TicketRecord {
  return {
    ticketId: 'SA-GIT', projectId: 'demo', projectRoot, title: 'PR workflow', goal: 'prove PR',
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
    // 实时授权复核要求分派与 Session 记录可查且仍在运行，stub 必须反映这条真实契约。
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

class FakeGh implements GhPort {
  created: { title: string; body: string; base: string; head: string }[] = []
  merged: number[] = []
  availableCalls = 0
  failMergedReadback = false

  constructor(private pr: PullRequestState) {}

  async available(): Promise<boolean> {
    this.availableCalls += 1
    return true
  }

  async createPr(_cwd: string, input: { title: string; body: string; base: string; head: string }): Promise<{ number: number; url: string }> {
    this.created.push(input)
    return { number: this.pr.number, url: this.pr.url }
  }

  setPr(pr: PullRequestState): void { this.pr = pr }

  async viewPr(): Promise<PullRequestState> { if(this.failMergedReadback&&this.pr.state==='MERGED')throw new Error('readback unavailable');return this.pr }

  async findPr(): Promise<PullRequestState | undefined> { return this.pr }

  async mergePr(_cwd: string, number: number): Promise<string> {
    this.merged.push(number)
    this.pr = { ...this.pr, state: 'MERGED', mergeCommit:this.pr.headRefOid, mergedBy:'fixture-merger' }
    return this.pr.headRefOid ?? ''
  }
}

function cleanPr(overrides: Partial<PullRequestState> = {}): PullRequestState {
  return {
    number: 42,
    url: 'https://github.com/acme/demo/pull/42',
    state: 'OPEN',
    mergeable: 'MERGEABLE',
    checks: [{ name: 'ci', state: 'pass' }],
    ...overrides,
  }
}

function checkedPr(): PullRequestState {
  return cleanPr({
    isDraft: false,
    isCrossRepository: false,
    headRefName: 'sa/sa-git',
    headRefOid: git(root, ['rev-parse', 'HEAD']),
    baseRefName: 'main',
    baseRefOid: git(root, ['rev-parse', 'main']),
  })
}

function makeService(gh: GhPort): SuperagentService {
  return new SuperagentService({
    store: makeStore(),
    config: { ...DEFAULT_CONFIG, artifactsSubdir: '.dev-workbench/superagent' },
    runtime: {} as Runtime,
    workbench: {} as WorkbenchPort,
    policy: makePolicy(),
    gh,
  })
}

/** 走完 branch → commit → review → push（带一次审批），得到已推送到远端的任务分支。 */
async function preparePushedBranch(service: SuperagentService): Promise<void> {
  await service.git('SA-GIT', 'branch', {}, SESSION)
  await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
  await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)
  await service.git('SA-GIT', 'review', {}, SESSION)
  const pending = await service.git('SA-GIT', 'push', {}, SESSION)
  await service.grantMandate('SA-GIT', String(pending.operation), 'once', 'tester')
  await service.git('SA-GIT', 'push', {}, SESSION)
}

/** 把 origin 改写成 GitHub 形式，让 PR 环节生效；本地 refs/remotes 仍来自真实的 bare 推送。 */
function pretendGitHub(routeLocal = false): void {
  git(root, ['remote', 'set-url', 'origin', GITHUB_URL])
  if (!routeLocal) return
  // 用 insteadOf 把 GitHub 地址的传输改到本地 bare 目录：测试不联网，但配置里仍是 GitHub 地址。
  const base = `file:///${remote.replace(/\\/g, '/').replace(/\/+$/, '')}/`
  git(root, ['config', `url.${base}.insteadOf`, GITHUB_URL])
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'sa-pr-root-'))
  git(root, ['init', '-b', 'main'])
  git(root, ['config', 'user.name', 'SuperAgent Test'])
  git(root, ['config', 'user.email', 'sa-test@example.com'])
  git(root, ['config', 'commit.gpgsign', 'false'])
  await writeFile(join(root, '.gitignore'), '.dev-workbench/\n', 'utf8')
  await writeFile(join(root, 'README.md'), '# demo\n', 'utf8')
  git(root, ['add', '-A'])
  git(root, ['commit', '-m', 'initial'])

  remote = await mkdtemp(join(tmpdir(), 'sa-pr-remote-'))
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
  ticket = ticketRecord()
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
  remote = ''
})

describe('service PR workflow', () => {
  it('creates a PR only after review and push, and only with an approval', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)
    pretendGitHub()

    const pending = await service.git('SA-GIT', 'pr', {}, SESSION)
    expect(pending).toMatchObject({ status: 'approval_required', operation: 'git:pr:sa/sa-git' })
    expect(gh.created).toHaveLength(0)
    expect(ticket.status).toBe('BLOCKED')

    await service.grantMandate('SA-GIT', 'git:pr:sa/sa-git', 'once', 'tester')
    const created = await service.git('SA-GIT', 'pr', {}, SESSION)
    expect(created).toMatchObject({ status: 'created', number: 42, branch: 'sa/sa-git', base: 'main', repository: 'acme/demo' })
    expect(ticket.pullRequest).toMatchObject({ number: 42, branch: 'sa/sa-git', base: 'main', state: 'OPEN', createdSourceCommit:git(root,['rev-parse','HEAD']),createdBaseCommit:git(root,['rev-parse','main']) })
    expect(events.some(item => item.type === 'git.pr-created')).toBe(true)
    expect(gh.created[0]).toMatchObject({ base: 'main', head: 'sa/sa-git' })
    expect(gh.created[0].title).toContain('SA-GIT')
    expect(gh.created[0].body).toContain('验收门禁：PASS')
    expect(gh.created[0].body).toContain('AC-1')

    const again = await service.git('SA-GIT', 'pr', {}, SESSION)
    expect(again).toMatchObject({ status: 'pr-exists', number: 42 })
  })

  it('refuses to create a PR from an older remote task checkpoint', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)
    await writeFile(join(root, 'new.ts'), 'new revision')
    await service.git('SA-GIT','commit',{ message: 'feat: new revision' },SESSION)
    await service.git('SA-GIT','review',{},SESSION)
    pretendGitHub()
    await expect(service.git('SA-GIT','pr',{},SESSION)).rejects.toThrow(/push/)
    expect(gh.created).toHaveLength(0)
    expect(approvals.filter(item => item.operation.startsWith('git:pr:'))).toHaveLength(0)
  })

  it('refuses to open a PR before the branch is pushed', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await service.git('SA-GIT', 'branch', {}, SESSION)
    await writeFile(join(root, 'feature.ts'), 'export const feature = true\n', 'utf8')
    await service.git('SA-GIT', 'commit', { message: 'feat: add feature' }, SESSION)
    await service.git('SA-GIT', 'review', {}, SESSION)
    pretendGitHub()

    await expect(service.git('SA-GIT', 'pr', {}, SESSION)).rejects.toThrow(/先执行 op="push"/)
    expect(gh.created).toHaveLength(0)
  })

  it('keeps PR ops unavailable on a non-GitHub remote', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)

    await expect(service.git('SA-GIT', 'pr', {}, SESSION)).rejects.toThrow(/只支持 GitHub/)
  })

  it('disables local merge on a GitHub repository and points at the PR flow', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)
    pretendGitHub()

    await expect(service.git('SA-GIT', 'merge', {}, SESSION)).rejects.toThrow(/必须走 PR/)
    expect(approvals.filter(item => item.operation.startsWith('git:merge:'))).toHaveLength(0)
  })

  it('reports PR status and its blockers without touching the remote', async () => {
    const gh = new FakeGh(cleanPr({ checks: [{ name: 'unit', state: 'fail' }, { name: 'e2e', state: 'pending' }] }))
    const service = makeService(gh)
    await preparePushedBranch(service)
    pretendGitHub()

    const status = await service.git('SA-GIT', 'pr-status', {}, SESSION)
    expect(status).toMatchObject({ number: 42, ready: false, repository: 'acme/demo' })
    expect(String((status.blockers as string[]).join('\n'))).toMatch(/unit/)
    expect(gh.created).toHaveLength(0)
    expect(gh.merged).toHaveLength(0)
  })

  it('refuses to merge a PR whose checks are not green and records why', async () => {
    const gh = new FakeGh(cleanPr({ checks: [{ name: 'unit', state: 'fail' }] }))
    const service = makeService(gh)
    await preparePushedBranch(service)
    pretendGitHub()
    await service.grantMandate('SA-GIT', 'git:pr:sa/sa-git', 'once', 'tester')
    await service.git('SA-GIT', 'pr', {}, SESSION)

    await expect(service.git('SA-GIT', 'pr-merge', {}, SESSION)).rejects.toThrow(/检查未通过：unit/)
    expect(gh.merged).toHaveLength(0)
    expect(ticket.pullRequest?.state).toBe('OPEN')
    expect(events.some(item => item.type === 'git.pr-denied')).toBe(true)
  })

  it('merges the PR after approval and records it on the ticket', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)
    const pr = checkedPr()
    gh.setPr(pr)
    pretendGitHub(true)
    await service.grantMandate('SA-GIT', 'git:pr:sa/sa-git', 'once', 'tester')
    await service.git('SA-GIT', 'pr', {}, SESSION)

    const pending = await service.git('SA-GIT', 'pr-merge', {}, SESSION)
    const operation = `git:pr-merge:acme/demo:42:main:${pr.headRefOid}:${pr.baseRefOid}`
    expect(pending).toMatchObject({ status: 'approval_required', operation })
    expect(gh.merged).toHaveLength(0)

    await service.grantMandate('SA-GIT', operation, 'once', 'tester')
    const merged = await service.git('SA-GIT', 'pr-merge', {}, SESSION)
    expect(merged).toMatchObject({ status: 'pr-merged', number: 42, branch: 'sa/sa-git', base: 'main' })
    expect(merged.syncWarning).toBeUndefined()
    expect(String(merged.head)).toMatch(/^[0-9a-f]+$/)
    expect(gh.merged).toEqual([42])
    expect(ticket.pullRequest).toMatchObject({ number: 42, state: 'MERGED',createdSourceCommit:pr.headRefOid,createdBaseCommit:pr.baseRefOid,mergedSourceCommit:pr.headRefOid,mergedBaseCommit:pr.baseRefOid,mergedBy:'fixture-merger' })
    expect(ticket.pullRequest?.mergedAt).toBeTruthy()
    expect(ticket.pullRequest?.mergeCommit).toBeTruthy()
    expect(events.some(item => item.type === 'git.pr-merged')).toBe(true)
  })

  it('rejects approval reuse after the remote base moves', async () => {
    const gh = new FakeGh(cleanPr())
    const service = makeService(gh)
    await preparePushedBranch(service)
    const pr = checkedPr()
    gh.setPr(pr)
    pretendGitHub(true)

    const pending = await service.git('SA-GIT', 'pr-merge', {}, SESSION)
    await service.grantMandate('SA-GIT', String(pending.operation), 'once', 'tester')
    gh.setPr({ ...pr, baseRefOid: pr.headRefOid })
    await expect(service.git('SA-GIT', 'pr-merge', {}, SESSION)).rejects.toThrow(/与审核快照不一致/)
    expect(gh.merged).toHaveLength(0)
    expect(mandates.at(-1)?.revokedAt).toBeFalsy()
  })

  it('reports a merged PR even when the local base cannot be synced', async () => {
    const gh = new FakeGh(cleanPr());gh.failMergedReadback=true
    const service = makeService(gh)
    await preparePushedBranch(service)
    gh.setPr(checkedPr())
    // 配置里是 GitHub 地址，但传输指向一个不存在的目录：fetch 立刻失败，不联网。
    git(root, ['remote', 'set-url', 'origin', GITHUB_URL])
    git(root, ['config', 'url.file:///F:/definitely-not-a-repo/.insteadOf', GITHUB_URL])

    const pending = await service.git('SA-GIT', 'pr-merge', {}, SESSION)
    await service.grantMandate('SA-GIT', String(pending.operation), 'once', 'tester')
    const merged = await service.git('SA-GIT', 'pr-merge', {}, SESSION)
    expect(merged).toMatchObject({ status: 'pr-merged', number: 42 })
    expect(merged.syncWarning).toMatch(/PR 已合并，但本地 main 未同步/)
    expect(ticket.pullRequest).toMatchObject({ number: 42, state: 'MERGED',mergedSourceCommit:expect.stringMatching(/^[a-f0-9]{40}$/),mergedBaseCommit:expect.stringMatching(/^[a-f0-9]{40}$/) })
    expect(ticket.pullRequest?.mergedBy).toBeUndefined()
  })
})
