import { execFile } from 'node:child_process'
import type { EvalRecord, ReviewRecord, TicketRecord } from './schema.ts'

/**
 * GitHub PR 环节：`gh` 是唯一出口，只支持 github.com 远端。
 *
 * `git.ts` 负责本地与远端分支，这里负责 PR 这种“远端对象”：
 * 创建、读状态与检查、合并。三者都是受控流程的一部分——
 * 创建与合并要人工审批，读取不改变任何远端状态。
 */

export interface GitHubRemote {
  host: string
  owner: string
  repo: string
}

/** 解析 GitHub 远端地址；不是 github.com 就返回 undefined（不猜、不兜底）。 */
export function parseGitHubRemote(url: string): GitHubRemote | undefined {
  const text = url.trim()
  if (!text) return undefined
  const patterns = [
    /^(?:https?|ssh):\/\/(?:[^@/]+@)?github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
    /^(?:[^@/]+@)?github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
  ]
  for (const pattern of patterns) {
    const matched = pattern.exec(text)
    if (!matched) continue
    const owner = matched[1]
    const repo = matched[2]
    if (!owner || !repo) continue
    return { host: 'github.com', owner, repo }
  }
  return undefined
}

export type CheckState = 'pass' | 'fail' | 'pending'

export interface PrCheck {
  name: string
  state: CheckState
}

export interface PullRequestState {
  number: number
  url: string
  state: 'OPEN' | 'CLOSED' | 'MERGED' | 'UNKNOWN'
  /** gh 的 mergeable 取值：MERGEABLE / CONFLICTING / UNKNOWN */
  mergeable?: string
  headRefName?: string
  headRefOid?: string
  baseRefName?: string
  baseRefOid?: string
  isCrossRepository?: boolean
  isDraft?: boolean
  reviewDecision?: string
  mergeCommit?: string
  mergedBy?: string
  checks: PrCheck[]
}

export interface GhRun {
  code: number
  stdout: string
  stderr: string
}

export type GhRunner = (cwd: string, args: string[]) => Promise<GhRun>

const MAX_OUTPUT = 8 * 1024 * 1024
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const PR_FIELDS = 'number,url,state,mergeable,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,baseRefOid,reviewDecision,statusCheckRollup,mergeCommit,mergedBy'

function defaultRunner(cwd: string, args: string[]): Promise<GhRun> {
  return new Promise(resolve => {
    execFile('gh', args, { cwd, windowsHide: true, maxBuffer: MAX_OUTPUT, timeout: 60_000 }, (error, stdout, stderr) => {
      const raw = error as (Error & { code?: number | string }) | null
      const code = raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

function detail(result: GhRun): string {
  return (result.stderr || result.stdout).trim().split('\n').slice(0, 6).join('\n')
}

/** `statusCheckRollup` 的条目既有 CheckRun 也有 StatusContext，这里统一成 name/state。 */
export function normalizeChecks(raw: unknown): PrCheck[] {
  if (!Array.isArray(raw)) return []
  const checks: PrCheck[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    const name = String(value.name ?? value.context ?? value.__typename ?? 'check')
    const conclusion = String(value.conclusion ?? value.state ?? value.status ?? '').toUpperCase()
    const state: CheckState = ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(conclusion)
      ? 'pass'
      : ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(conclusion)
        ? 'fail'
        : 'pending'
    checks.push({ name, state })
  }
  return checks
}

/** PR 合并门禁：状态、冲突、未通过或未跑完的检查，任一命中即拒绝。 */
export function prBlockers(pr: PullRequestState): string[] {
  const blockers: string[] = []
  if (pr.state === 'MERGED') return ['PR 已经合并，无需重复合入']
  if (pr.state !== 'OPEN') blockers.push(`PR 状态是 ${pr.state}，只有 OPEN 的 PR 可以合并`)
  if (pr.isDraft) blockers.push('草稿 PR 不能合并')
  if (pr.reviewDecision === 'CHANGES_REQUESTED') blockers.push('远端审核要求返工')
  if (pr.mergeable === 'CONFLICTING') blockers.push('PR 与基线存在冲突，需要在任务分支解决后再推送')
  else if (pr.mergeable !== 'MERGEABLE') blockers.push('GitHub 尚未确认 PR 可合并')
  const failing = pr.checks.filter(item => item.state === 'fail').map(item => item.name)
  if (failing.length > 0) blockers.push(`检查未通过：${failing.join('、')}`)
  const pending = pr.checks.filter(item => item.state === 'pending').map(item => item.name)
  if (pending.length > 0) blockers.push(`检查尚未完成：${pending.join('、')}`)
  return blockers
}

export function sameIntegrationTarget(pr: PullRequestState, remote: GitHubRemote, expected: { number?: number; branch: string; head: string; base: string; baseCommit?: string }): boolean {
  if (pr.isCrossRepository !== false || pr.isDraft !== false || !Number.isSafeInteger(pr.number) || pr.number < 1
    || (expected.number !== undefined && expected.number !== pr.number)
    || !FULL_SHA.test(expected.head) || pr.headRefOid !== expected.head || pr.headRefName !== expected.branch
    || pr.baseRefName !== expected.base || !expected.baseCommit || !FULL_SHA.test(expected.baseCommit)
    || pr.baseRefOid !== expected.baseCommit) return false
  try {
    const url = new URL(pr.url)
    return url.origin === 'https://github.com' && !url.username && !url.password && !url.search && !url.hash
      && url.pathname.toLowerCase() === `/${remote.owner}/${remote.repo}/pull/${pr.number}`.toLowerCase()
  } catch {
    return false
  }
}

/** A post-merge actor is evidence only when GitHub confirms the exact merged PR.
 * The base commit may advance after merge; use the pre-merge checked snapshot separately. */
export function confirmedMergeActor(pr:PullRequestState,remote:GitHubRemote,expected:{number:number;branch:string;head:string;base:string;mergeCommit:string}):string|undefined {
  if(pr.state!=='MERGED'||pr.isCrossRepository!==false||pr.number!==expected.number||pr.headRefName!==expected.branch||pr.headRefOid!==expected.head||pr.baseRefName!==expected.base||!FULL_SHA.test(expected.mergeCommit)||pr.mergeCommit!==expected.mergeCommit||!pr.mergedBy||! /^[A-Za-z0-9-]{1,100}(?:\[bot\])?$/.test(pr.mergedBy))return undefined
  try{
    const url=new URL(pr.url)
    if(url.origin!=='https://github.com'||url.username||url.password||url.search||url.hash||url.pathname.toLowerCase()!==`/${remote.owner}/${remote.repo}/pull/${pr.number}`.toLowerCase())return undefined
    return pr.mergedBy
  }catch{return undefined}
}


export interface PrBodyInput {
  ticket: TicketRecord
  review?: ReviewRecord
  evalRecord?: EvalRecord
  formalEvidence?: EvalRecord['formalQuality']
  head: string
  base: string
  files: string[]
}

/**
 * PR 正文由数据生成，不靠 Agent 自由发挥：需求、AC、评审结论、测试证据、
 * 变更范围与回退方式缺一不可，人工只需判断「要不要合」。
 */
export function buildPrBody(input: PrBodyInput): string {
  const { ticket, review, evalRecord, formalEvidence, head, base, files } = input
  const formalForCurrent = !!head && FULL_SHA.test(head) && formalEvidence?.sourceCommit === head
  const qualityLabel = { 'not-run': '未完成', blocked: '受阻', failed: '未通过', missing: '缺证', stale: '旧版本', passed: '当次通过' } as const
  const requirements = ticket.links.filter(link => link.kind === 'requirement')
  const lines: string[] = [
    `## 需求`,
    requirements.length > 0
      ? requirements.map(link => `- ${link.id} ${link.title}`).join('\n')
      : '- （本 Ticket 未关联需求资产）',
    '',
    '## 验收标准',
    ticket.acceptance.length > 0
      ? ticket.acceptance.map(item => `- [${item.status === 'met' ? 'x' : ' '}] ${item.acId} ${item.text}`).join('\n')
      : '- （未登记验收标准）',
    '',
    '## 评审结论',
    review
      ? [
        `- 结果：${review.result}（第 ${review.round} 轮）`,
        `- 被审提交：${review.commit?.slice(0, 12) || '审核记录未绑定提交'}`,
        `- 摘要：${review.summary || '（无摘要）'}`,
        ...review.findings
          .filter(item => ['BLOCKER', 'CRITICAL', 'MAJOR'].includes(item.severity))
          .map(item => `- 遗留 ${item.severity}：${item.file ? `${item.file}${item.line ? `:${item.line}` : ''} ` : ''}${item.problem}`),
      ].join('\n')
      : '- （缺少代码审核记录）',
    '',
    '## 测试证据',
    evalRecord
      ? [
        `- 验收门禁：${evalRecord.gate}`,
        `- 被验收提交：${evalRecord.commit?.slice(0, 12) || 'Eval 记录未绑定提交'}`,
        `- 摘要：${evalRecord.summary || '（无摘要）'}`,
      ].join('\n')
      : '- 验收：暂无 Eval 记录',
    formalForCurrent && formalEvidence
      ? `- 正式 L3：${qualityLabel[formalEvidence.status]}（匹配本次提交的记录；不代表真实流程验收）`
      : '- 正式 L3：没有匹配本次提交的记录。',
    '- L4 真实流程：本自动正文不核定通过，须查看维护者的实机验收证据。',
    ...ticket.links.filter(link => link.kind === 'run').map(link => `- 已关联运行（非通过声明）：${link.id}`),
    '',
    '## 变更范围',
    `- 基线：${base}`,
    `- 提交：${head.slice(0, 12)}`,
    `- 文件数：${files.length}`,
    ...files.slice(0, 30).map(file => `- ${file}`),
    files.length > 30 ? `- …（共 ${files.length} 个文件）` : '',
    '',
    '## 风险与回退',
    '- 风险：本 PR 由 SuperAgent 按 Ticket 计划自动生成，改动范围以「变更范围」为准。',
    `- 回退：合并后如需撤销，执行 \`git revert -m 1 <merge commit>\`；合并前可直接关闭本 PR。`,
    '',
    `> 由 SuperAgent 生成 · Ticket ${ticket.ticketId}`,
    '',
  ]
  return lines.filter((line, index) => !(line === '' && lines[index - 1] === '')).join('\n')
}

export interface GhPort {
  /** gh 是否可用（未安装时给出可执行提示，而不是静默失败）。 */
  available(cwd: string): Promise<boolean>
  createPr(cwd: string, input: { title: string; body: string; base: string; head: string; repository?: GitHubRemote }): Promise<{ number: number; url: string }>
  viewPr(cwd: string, number: number, repository?: GitHubRemote): Promise<PullRequestState>
  /** 按 head 分支找 PR；没有则返回 undefined。 */
  findPr(cwd: string, head: string, repository?: GitHubRemote): Promise<PullRequestState | undefined>
  mergePr(cwd: string, number: number, remote: GitHubRemote, expectedHead: string): Promise<string>
}

function repoArgs(repository?: GitHubRemote): string[] {
  if (!repository) return []
  if (repository.host !== 'github.com' || !/^[A-Za-z0-9_.-]+$/.test(repository.owner) || !/^[A-Za-z0-9_.-]+$/.test(repository.repo)
    || [repository.owner, repository.repo].some(part => part === '.' || part === '..')) throw new Error('GitHub repository identity invalid')
  return ['--repo', `github.com/${repository.owner}/${repository.repo}`]
}

export class GhClient implements GhPort {
  constructor(private readonly runner: GhRunner = defaultRunner) {}

  private async must(cwd: string, args: string[]): Promise<string> {
    const result = await this.runner(cwd, args)
    if (result.code !== 0) throw new Error(`gh ${args.join(' ')} 失败：${detail(result) || `退出码 ${result.code}`}`)
    return result.stdout.trim()
  }

  async available(cwd: string): Promise<boolean> {
    const result = await this.runner(cwd, ['--version'])
    return result.code === 0
  }

  async createPr(cwd: string, input: { title: string; body: string; base: string; head: string; repository?: GitHubRemote }): Promise<{ number: number; url: string }> {
    if (!await this.available(cwd)) throw new Error('未找到 gh CLI；请先安装 GitHub CLI 并执行 gh auth login')
    const url = await this.must(cwd, [
      'pr', 'create',
      ...repoArgs(input.repository),
      '--base', input.base,
      '--head', input.head,
      '--title', input.title,
      '--body', input.body,
    ])
    const number = Number.parseInt((/(\d+)\s*$/.exec(url) ?? [])[1] ?? '', 10)
    if (!Number.isFinite(number)) throw new Error(`gh pr create 未返回 PR 编号：${url || '（空输出）'}`)
    return { number, url: url.split('\n').filter(Boolean).pop() ?? url }
  }

  async viewPr(cwd: string, number: number, repository?: GitHubRemote): Promise<PullRequestState> {
    const raw = await this.must(cwd, ['pr', 'view', String(number), ...repoArgs(repository), '--json', PR_FIELDS])
    return parsePrView(raw)
  }

  async findPr(cwd: string, head: string, repository?: GitHubRemote): Promise<PullRequestState | undefined> {
    const raw = await this.must(cwd, ['pr', 'list', ...repoArgs(repository), '--head', head, '--state', 'all', '--json', PR_FIELDS])
    const list = JSON.parse(raw || '[]') as unknown[]
    if (!Array.isArray(list) || list.length === 0) return undefined
    return parsePrView(JSON.stringify(list[0]))
  }

  async mergePr(cwd: string, number: number, remote: GitHubRemote, expectedHead: string): Promise<string> {
    if (!Number.isSafeInteger(number) || number < 1 || !FULL_SHA.test(expectedHead)) throw new Error('缺少已核对的 PR 编号或完整提交')
    if (!/^[A-Za-z0-9_.-]+$/.test(remote.owner) || !/^[A-Za-z0-9_.-]+$/.test(remote.repo)
      || [remote.owner, remote.repo].some(part => part === '.' || part === '..')) throw new Error('GitHub 仓库标识无效')
    // Explicit REST merge cannot opt the PR into auto-merge or a merge queue.
    const response = await this.must(cwd, [
      'api', '--hostname', 'github.com', '--method', 'PUT',
      `repos/${remote.owner}/${remote.repo}/pulls/${number}/merge`,
      '-f', `sha=${expectedHead}`, '-f', 'merge_method=merge',
    ])
    const result = JSON.parse(response) as { merged?: unknown; sha?: unknown }
    if (result.merged !== true || typeof result.sha !== 'string' || !FULL_SHA.test(result.sha)) {
      throw new Error('GitHub 未确认 PR 已合并，且未返回可核对的合并提交')
    }
    return result.sha
  }
}

/** gh 的 JSON 输出解析；单独导出以便用固定样例测试，不依赖网络。 */
export function parsePrView(raw: string): PullRequestState {
  const parsed = JSON.parse(raw) as Record<string, unknown>
  const state = String(parsed.state ?? '').toUpperCase()
  return {
    number: Number(parsed.number ?? 0),
    url: String(parsed.url ?? ''),
    state: state === 'MERGED' || state === 'CLOSED' || state === 'OPEN' ? state : 'UNKNOWN',
    mergeable: typeof parsed.mergeable === 'string' ? parsed.mergeable : undefined,
    headRefName: typeof parsed.headRefName === 'string' ? parsed.headRefName : undefined,
    headRefOid: typeof parsed.headRefOid === 'string' ? parsed.headRefOid : undefined,
    baseRefName: typeof parsed.baseRefName === 'string' ? parsed.baseRefName : undefined,
    baseRefOid: typeof parsed.baseRefOid === 'string' ? parsed.baseRefOid : undefined,
    isCrossRepository: typeof parsed.isCrossRepository === 'boolean' ? parsed.isCrossRepository : undefined,
    isDraft: typeof parsed.isDraft === 'boolean' ? parsed.isDraft : undefined,
    reviewDecision: parsed.reviewDecision === undefined || parsed.reviewDecision === null
      ? undefined
      : String(parsed.reviewDecision),
    mergeCommit: parsed.mergeCommit && typeof parsed.mergeCommit==='object' && typeof (parsed.mergeCommit as {oid?:unknown}).oid==='string' && FULL_SHA.test((parsed.mergeCommit as {oid:string}).oid) ? (parsed.mergeCommit as {oid:string}).oid : undefined,
    mergedBy: parsed.mergedBy && typeof parsed.mergedBy==='object' && typeof (parsed.mergedBy as {login?:unknown}).login==='string' ? (parsed.mergedBy as {login:string}).login : undefined,
    checks: normalizeChecks(parsed.statusCheckRollup),
  }
}
