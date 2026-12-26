import { execFile } from 'node:child_process'
import { appendFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

/**
 * Controlled Git workflow for SuperAgent workers.
 *
 * The worker never gets raw `git` write commands: the policy still hard-denies
 * `git commit/push/merge` in shell. This module is the only execution path and
 * exposes a reviewable workflow: read/sync (status/log/diff/fetch/pull),
 * local changes (branch/commit/review/rebase), and approved remote effects
 * (push/merge). GitHub PR 环节在 `gh.ts`：push → pr → pr-merge。
 */

export type GitOp =
  | 'status' | 'log' | 'diff' | 'fetch' | 'pull'
  | 'branch' | 'commit' | 'review' | 'rebase'
  | 'push' | 'pr' | 'pr-status' | 'pr-merge'
  | 'merge'

export interface GitInput {
  message?: string
  paths?: string[]
  base?: string
  remote?: string
  limit?: number
  /** PR 编号；省略时按本 Ticket 记录或任务分支查找。 */
  number?: number
}

export interface GitLogEntry {
  hash: string
  short: string
  author: string
  date: string
  subject: string
}

export interface GitLog {
  branch: string
  base: string
  head?: string
  entries: GitLogEntry[]
}

export interface GitDiff {
  branch: string
  base: string
  head: string
  files: string[]
  stat: string
  patch: string
  truncated: boolean
}

export interface GitSync {
  branch: string
  base: string
  remote: string
  head: string
  output: string
}

export interface GitStatus {
  repoRoot: string
  branch: string
  base: string
  head?: string
  dirty: boolean
  changed: string[]
  remote?: string
  ahead: number
  behind: number
}

export interface GitReview {
  branch: string
  base: string
  baseCommit: string
  head: string
  sourceCommit: string
  files: string[]
  stat: string
  patch: string
  truncated: boolean
  reviewPath: string
  reviewFile: string
}

export class IntegrationFailure extends Error {
  constructor(
    readonly operation: 'merge' | 'rebase',
    readonly branch: string,
    readonly base: string,
    readonly sourceCommit: string,
    readonly baseCommit: string,
    readonly conflictPaths: string[],
    readonly cleanupConfirmed: boolean,
  ) {
    super(`${operation} 未合成：${conflictPaths.length ? '存在冲突' : 'Git 操作失败'}；${cleanupConfirmed ? '已核对恢复到原分支与提交' : '未能确认恢复，保留现场，请人工核对'}`)
    this.name = 'IntegrationFailure'
  }
}

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

const MAX_PATCH = 160_000

export function taskBranch(ticketId: string): string {
  return `sa/${ticketId.toLowerCase()}`
}

function validateRef(value: string, label: string): string {
  const text = value.trim()
  if (!text || !/^[A-Za-z0-9._/-]+$/.test(text) || text.includes('..') || text.startsWith('-')) {
    throw new Error(`${label}不是合法的 Git 引用：${value}`)
  }
  return text
}

function run(cwd: string, args: string[]): Promise<RunResult> {
  return new Promise(resolve => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
      const raw = error as (Error & { code?: number | string }) | null
      const code = raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

async function must(cwd: string, args: string[]): Promise<string> {
  const result = await run(cwd, args)
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split('\n').slice(0, 6).join('\n')
    throw new Error(`git ${args.join(' ')} 失败：${detail || `退出码 ${result.code}`}`)
  }
  return result.stdout.trim()
}

async function optional(cwd: string, args: string[]): Promise<string | undefined> {
  const result = await run(cwd, args)
  return result.code === 0 ? result.stdout.trim() : undefined
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  return (await run(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).code === 0
}

async function repositoryRoot(cwd: string): Promise<string> {
  const root = await optional(cwd, ['rev-parse', '--show-toplevel'])
  if (!root) throw new Error(`项目目录不是 Git 仓库：${cwd}`)
  return root
}

/** Assert the configured checkout itself is the repository root, not an ancestor or symlink. */
export async function assertExactGitRoot(checkoutPath: string): Promise<string> {
  if (!checkoutPath.trim() || !isAbsolute(checkoutPath)) throw new Error('源码仓库未登记或不是绝对路径')
  const absolute = resolve(checkoutPath)
  const actual = await realpath(absolute)
  if (!(await lstat(absolute)).isDirectory() || relative(absolute, actual) !== '' || relative(actual, await realpath(await repositoryRoot(actual))) !== '') {
    throw new Error('登记源码路径不是独立 Git 仓库根目录')
  }
  return actual
}

/** Never allow a recorded lease to redirect writes to a shared or unrelated checkout. */
export async function assertLinkedGitWorktree(projectRoot: string, executionRoot: string): Promise<void> {
  const project = await realpath(projectRoot)
  const execution = await realpath(executionRoot)
  if (!(await lstat(executionRoot)).isDirectory() || relative(resolve(executionRoot), execution) !== '') throw new Error('Git worktree path changed')
  if (relative(project, execution) === '' || relative(execution, await realpath(await repositoryRoot(execution))) !== '') {
    throw new Error('Git write requires a linked worktree, not the original checkout')
  }
  // A linked worktree has a .git pointer file. A second cloned repo or a
  // symlink to an unrelated checkout does not satisfy the same-common-dir proof.
  const pointer = await lstat(join(execution, '.git'))
  if (!pointer.isFile() || pointer.isSymbolicLink()) throw new Error('Git write requires a linked worktree')
  const common = async (cwd: string) => realpath(resolve(cwd, await must(cwd, ['rev-parse', '--git-common-dir'])))
  if (relative(await common(project), await common(execution)) !== '') throw new Error('Git worktree repository mismatch')
}

/** Resolve only a local branch ref, never a worker-supplied revision expression. */
export async function exactBranchCommit(cwd: string, branch: string, requireRemoteMatch = false): Promise<string> {
  const root = await repositoryRoot(cwd)
  const name = validateRef(branch, 'branch')
  if (name !== branch || name.startsWith('refs/') || (await run(root, ['check-ref-format', 'refs/heads/' + name])).code !== 0) {
    throw new Error('Invalid branch ref')
  }
  const local = await optional(root, ['rev-parse', '--verify', `refs/heads/${name}^{commit}`])
  const remote = await optional(root, ['rev-parse', '--verify', `refs/remotes/origin/${name}^{commit}`])
  if (!local || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(local) || (requireRemoteMatch && remote !== local)) {
    throw new Error(`Version branch ${name} local/remote ref is missing or not synchronized`)
  }
  return local
}

/** Resume a known local ticket branch, or start from the verified version integration commit. */
export async function versionSeedCommit(cwd: string, ticketId: string, integrationBranch: string, initialBaseCommit: string): Promise<string> {
  const root = await repositoryRoot(cwd)
  const base = await exactBranchCommit(cwd, integrationBranch, true)
  const branch = taskBranch(ticketId)
  const task = await optional(root, ['rev-parse','--verify',`refs/heads/${branch}^{commit}`])
  const remote = await optional(root, ['rev-parse','--verify',`refs/remotes/origin/${branch}^{commit}`])
  if (!task && remote) throw new Error('远端任务分支已存在，但缺少已核实的本地检查点，请先明确交接。')
  if (task) {
    if ((await run(root, ['merge-base','--is-ancestor',initialBaseCommit,task])).code !== 0
      || (remote && (await run(root, ['merge-base','--is-ancestor',remote,task])).code !== 0)) {
      throw new Error('Local task branch does not match the bound version or remote checkpoint')
    }
    return task
  }
  return base
}

export interface VersionTaskHandoffInput {
  checkpoint: string
  initialBaseCommit: string
  previousWriter: string
  receivingHost: string
  previousWriterStopped: boolean
}

/** Internal Host primitive: accepts an explicitly confirmed handoff, never a worker
 * request. It changes only the local task ref/tracking config, not any checkout,
 * integration branch or remote branch. The caller must enforce human authority,
 * the bound version/repository and persist the receipt before dispatch.
 */
export async function acceptVersionTaskHandoff(cwd: string, ticketId: string, input: VersionTaskHandoffInput) {
  const previousWriter = input.previousWriter.trim(), receivingHost = input.receivingHost.trim()
  if (input.previousWriterStopped !== true || !previousWriter || !receivingHost || previousWriter === receivingHost ||
    previousWriter.length > 256 || receivingHost.length > 256) {
    throw new Error('请先明确确认旧写入者已停止及本次接手身份。')
  }
  const hash = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
  if (!hash.test(input.checkpoint) || !hash.test(input.initialBaseCommit) || input.checkpoint.length !== input.initialBaseCommit.length) {
    throw new Error('远端检查点必须是有效的完整提交 SHA。')
  }
  const root = await repositoryRoot(cwd)
  const branch = validateRef(taskBranch(ticketId),'task branch')
  const ref = 'refs/heads/' + branch, tracking = 'refs/remotes/origin/' + branch
  if ((await run(root,['check-ref-format',ref])).code !== 0) throw new Error('Invalid task branch')
  const local = await optional(root,['rev-parse','--verify',ref+'^{commit}'])
  if (local && local !== input.checkpoint) throw new Error('本地任务分支已有不同检查点，拒绝覆盖。')
  const remoteCheckpoint = async (): Promise<string> => {
    const result = await run(root,['ls-remote','--exit-code','--heads','origin',ref])
    const matches = result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>line.split('\t'))
    if (result.code !== 0 || matches.length !== 1 || matches[0][1] !== ref || !hash.test(matches[0][0])) {
      throw new Error('无法核实远端任务检查点，请检查仓库和网络。')
    }
    return matches[0][0]
  }
  if (await remoteCheckpoint() !== input.checkpoint) throw new Error('远端任务检查点不一致，交接未确认。')
  const fetched = await run(root,['fetch','--no-tags','--no-write-fetch-head','origin',ref+':'+tracking])
  if (fetched.code !== 0) throw new Error('拉取远端检查点失败；本地任务分支未改变。')
  if (await optional(root,['rev-parse','--verify',tracking+'^{commit}']) !== input.checkpoint ||
    await remoteCheckpoint() !== input.checkpoint) throw new Error('交接期间远端检查点变化，请重新确认。')
  if ((await run(root,['merge-base','--is-ancestor',input.initialBaseCommit,input.checkpoint])).code !== 0) {
    throw new Error('远端检查点不属于已绑定版本的提交历史。')
  }
  if (!local) {
    // Compare-and-set creation: do not overwrite a branch created concurrently.
    await must(root,['update-ref',ref,input.checkpoint,'0'.repeat(input.checkpoint.length)])
  } else if (await optional(root,['rev-parse','--verify',ref+'^{commit}']) !== input.checkpoint) {
    throw new Error('交接期间本地任务检查点变化，拒绝覆盖。')
  }
  await must(root,['branch','--set-upstream-to','origin/'+branch,branch])
  return { branch, checkpoint:input.checkpoint, initialBaseCommit:input.initialBaseCommit, previousWriter, receivingHost, confirmedAt:new Date().toISOString() }
}

/** A confirmed handoff must still name the live remote checkpoint when
 * dispatching, not merely the locally cached origin ref. After a verified
 * receiving write lease, later local work may advance from the checkpoint.
 */
export async function verifyReceivedVersionCheckpoint(cwd: string, ticketId: string, checkpoint: string, firstReceivingDispatch: boolean): Promise<void> {
  const root=await repositoryRoot(cwd), branch=validateRef(taskBranch(ticketId),'task branch')
  const ref='refs/heads/'+branch, tracking='refs/remotes/origin/'+branch
  const response=await run(root,['ls-remote','--exit-code','--heads','origin',ref])
  const matches=response.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>line.split('\t'))
  const actual=response.code===0&&matches.length===1&&matches[0][1]===ref?matches[0][0]:undefined
  const local=await optional(root,['rev-parse','--verify',ref+'^{commit}'])
  const cached=await optional(root,['rev-parse','--verify',tracking+'^{commit}'])
  if(!actual || !local || cached!==actual || (firstReceivingDispatch && (actual!==checkpoint || local!==checkpoint)) ||
    (await run(root,['merge-base','--is-ancestor',checkpoint,local])).code!==0) {
    throw new Error('远端交接检查点已变化或不可读取，请重新确认后再启动。')
  }
}

async function detectBase(root: string, branch: string): Promise<string> {
  const originHead = await optional(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (originHead) return originHead.replace(/^origin\//, '')
  for (const candidate of ['main', 'master']) {
    if (await refExists(root, `refs/heads/${candidate}`)) return candidate
  }
  if (branch && branch !== 'HEAD' && !branch.startsWith('sa/')) return branch
  return 'main'
}

export async function repoStatus(cwd: string, baseHint?: string): Promise<GitStatus> {
  const root = await repositoryRoot(cwd)
  const branch = (await optional(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']))
    ?? (await optional(root, ['rev-parse', '--abbrev-ref', 'HEAD']))
    ?? 'HEAD'
  const base = baseHint ? validateRef(baseHint, '基线分支') : await detectBase(root, branch)
  const head = await optional(root, ['rev-parse', '--short', 'HEAD'])
  const porcelain = await optional(root, ['status', '--porcelain']) ?? ''
  const changed = porcelain.split('\n').map(line => line.trimEnd()).filter(Boolean)
  const remote = await optional(root, ['remote', 'get-url', 'origin'])
  let ahead = 0
  let behind = 0
  if (head && await refExists(root, base)) {
    const counts = await optional(root, ['rev-list', '--left-right', '--count', `${base}...HEAD`])
    if (counts) {
      const [left, right] = counts.split(/\s+/).map(value => Number.parseInt(value, 10))
      behind = Number.isFinite(left) ? left : 0
      ahead = Number.isFinite(right) ? right : 0
    }
  }
  return { repoRoot: root, branch, base, head, dirty: changed.length > 0, changed, remote, ahead, behind }
}

/** 当前 HEAD 的完整提交号；没有提交或不是仓库时返回 undefined。 */
export async function headCommit(cwd: string): Promise<string | undefined> {
  try {
    const root = await repositoryRoot(cwd)
    return await optional(root, ['rev-parse', 'HEAD'])
  } catch {
    return undefined
  }
}

export async function logRepo(cwd: string, input: GitInput = {}): Promise<GitLog> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 10), 1), 50)
  const raw = await must(repo, ['log', `-n${limit}`, '--date=short', '--pretty=format:%H%x09%h%x09%an%x09%ad%x09%s'])
  const entries = raw.split('\n').filter(Boolean).map(line => {
    const [hash, short, author, date, ...subject] = line.split('\t')
    return { hash, short, author, date, subject: subject.join('\t') }
  })
  return { branch: status.branch, base: status.base, head: status.head, entries }
}

export async function diffTask(cwd: string, input: GitInput = {}): Promise<GitDiff> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const base = validateRef(input.base ?? status.base, '基线分支')
  if (!await refExists(repo, base)) throw new Error(`基线分支 ${base} 不存在`)
  const head = status.head ?? await must(repo, ['rev-parse', '--short', 'HEAD'])
  const files = ((await optional(repo, ['diff', '--name-only', `${base}...HEAD`])) ?? '')
    .split('\n').map(item => item.trim()).filter(Boolean)
  const stat = (await optional(repo, ['diff', '--stat', `${base}...HEAD`])) ?? ''
  const rawPatch = (await optional(repo, ['diff', `${base}...HEAD`])) ?? ''
  const truncated = rawPatch.length > MAX_PATCH
  const patch = truncated ? `${rawPatch.slice(0, MAX_PATCH)}\n…（diff 已截断，共 ${rawPatch.length} 字符）` : rawPatch
  return { branch: status.branch, base, head, files, stat, patch, truncated }
}

export async function ensureTaskBranch(cwd: string, ticketId: string, input: GitInput = {}): Promise<GitStatus> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  const remoteTask = await refExists(repo, 'refs/remotes/origin/' + branch)
  if (status.branch !== branch) {
    if (status.branch.startsWith('sa/')) {
      throw new Error(`当前在另一条任务分支 ${status.branch}，请先切回基线分支再开始本任务单`)
    }
    if (status.dirty) throw new Error('工作区有未提交改动，不能切换分支；请先提交或清理当前改动')
    if (await refExists(repo, `refs/heads/${branch}`)) {
      await must(repo, ['switch', branch])
    } else {
      if (remoteTask) throw new Error('远端任务分支已存在，但缺少已核实的本地检查点，请先明确交接。')
      const base = validateRef(input.base ?? status.base, '基线分支')
      if (!await refExists(repo, base) && !await refExists(repo, `refs/remotes/origin/${base}`)) {
        throw new Error(`基线分支 ${base} 不存在`)
      }
      await must(repo, ['switch', '-c', branch, base])
    }
  }
  // Integration base is a review target, not the task branch's upstream.
  if (remoteTask) await must(repo, ['branch', '--set-upstream-to', 'origin/' + branch, branch])
  else {
    const upstream = await optional(repo, ['for-each-ref','--format=%(upstream:short)','refs/heads/' + branch])
    if (upstream && upstream !== 'origin/' + branch) await must(repo, ['branch','--unset-upstream',branch])
  }
  return repoStatus(repo, input.base ?? status.base)
}

export async function commitTask(cwd: string, ticketId: string, input: GitInput): Promise<{ branch: string; commit: string; short: string; files: string[] }> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先在任务分支 ${branch} 上提交，当前是 ${status.branch}`)
  const message = String(input.message ?? '').trim()
  if (!message) throw new Error('提交信息不能为空')
  const paths = (input.paths ?? []).map(path => String(path).trim()).filter(Boolean)
  if (paths.some(path => path.includes('\0'))) throw new Error('提交路径不合法')
  await must(repo, paths.length > 0 ? ['add', '--', ...paths] : ['add', '-A'])
  const staged = await run(repo, ['diff', '--cached', '--quiet'])
  if (staged.code === 0) throw new Error('没有可提交的改动')
  await must(repo, ['commit', '-m', message])
  const short = await must(repo, ['rev-parse', '--short', 'HEAD'])
  const commit = await must(repo, ['rev-parse', 'HEAD'])
  const names = (await optional(repo, ['show', '--pretty=format:', '--name-only', 'HEAD'])) ?? ''
  const files = names.split('\n').map(item => item.trim()).filter(Boolean)
  return { branch, commit, short, files }
}

/**
 * Review artifacts live inside the project, so keep them out of `git status`.
 * Without this, the first review would dirty the tree and block both merge and
 * later branch switches in projects that do not already ignore the subdirectory.
 */
async function ensureArtifactsExcluded(repo: string, artifactsSubdir: string): Promise<void> {
  const rel = artifactsSubdir.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '')
  if (!rel) return
  const gitPath = await must(repo, ['rev-parse', '--git-path', 'info/exclude'])
  const excludePath = isAbsolute(gitPath) ? gitPath : join(repo, gitPath)
  let current = ''
  try {
    current = await readFile(excludePath, 'utf8')
  } catch {
    // A missing info/exclude is normal for a fresh repository.
  }
  const pattern = `/${rel}/`
  const present = current.split(/\r?\n/).some(line => {
    const value = line.trim()
    return value === pattern || value === `${rel}/` || value === rel
  })
  if (present) return
  await mkdir(dirname(excludePath), { recursive: true })
  await appendFile(excludePath, `${current && !current.endsWith('\n') ? '\n' : ''}${pattern}\n`, 'utf8')
}

export async function reviewTask(cwd: string, ticketId: string, artifactsSubdir: string, input: GitInput = {}, reportRoot?: string): Promise<GitReview> {
  const repo = await repositoryRoot(cwd)
  if (!reportRoot) await ensureArtifactsExcluded(repo, artifactsSubdir)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再 review，当前是 ${status.branch}`)
  const head = status.head ?? await must(repo, ['rev-parse', '--short', 'HEAD'])
  const base = validateRef(input.base ?? status.base, '基线分支')
  if (!await refExists(repo, base)) throw new Error(`基线分支 ${base} 不存在`)
  const sourceCommit = await must(repo, ['rev-parse', '--verify', 'HEAD^{commit}'])
  const baseCommit = await must(repo, ['rev-parse', '--verify', `${base}^{commit}`])
  if (!sourceCommit.startsWith(head)) throw new Error('任务提交已改变，请重新生成审核材料')
  const ahead = Number.parseInt(await must(repo, ['rev-list', '--count', `${baseCommit}..${sourceCommit}`]), 10)
  if (!Number.isFinite(ahead) || ahead === 0) throw new Error(`任务分支 ${branch} 还没有相对 ${base} 的提交`)
  const range = `${baseCommit}...${sourceCommit}`
  const files = (await must(repo, ['diff', '--name-only', range])).split('\n').map(item => item.trim()).filter(Boolean)
  const stat = await must(repo, ['diff', '--stat', range])
  const rawPatch = await must(repo, ['diff', range])
  const truncated = rawPatch.length > MAX_PATCH
  const patch = truncated ? `${rawPatch.slice(0, MAX_PATCH)}\n…（diff 已截断，共 ${rawPatch.length} 字符）` : rawPatch
  const reviewFile = reportRoot
    ? join(reportRoot, 'reviews', `${base.replaceAll('/', '_')}-${baseCommit.slice(0,12)}-${head}.md`)
    : join(repo, artifactsSubdir, ticketId, 'reviews', `${base}-${head}.md`)
  await mkdir(dirname(reviewFile), { recursive: true })
  const body = [
    `# Code review · ${ticketId}`,
    '',
    `- 分支：${branch}`,
    `- 基线：${base} @ ${baseCommit}`,
    `- HEAD：${sourceCommit}`,
    `- 文件：${files.length}`,
    '',
    '## 变更统计',
    '',
    '```text',
    stat || '（无）',
    '```',
    '',
    '## Diff',
    '',
    '```diff',
    patch || '（无）',
    '```',
    '',
  ].join('\n')
  await writeFile(reviewFile, body, 'utf8')
  return {
    branch,
    base,
    head,
    files,
    stat,
    patch,
    truncated,
    baseCommit,
    sourceCommit,
    reviewPath: (reportRoot ? resolve(reviewFile) : relative(repo, reviewFile)).replace(/\\/g, '/'),
    reviewFile,
  }
}

export async function fetchRepo(cwd: string, input: GitInput = {}): Promise<{ remote: string; output: string }> {
  const repo = await repositoryRoot(cwd)
  const remote = validateRef(input.remote ?? 'origin', '远端名称')
  const result = await run(repo, ['fetch', '--prune', remote])
  if (result.code !== 0) throw new Error(`git fetch 失败：${(result.stderr || result.stdout).trim().slice(0, 1200)}`)
  return { remote, output: (result.stderr || result.stdout).trim() }
}

export async function pullTask(cwd: string, ticketId: string, input: GitInput = {}): Promise<GitSync> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再拉取，当前是 ${status.branch}`)
  if (status.dirty) throw new Error('工作区有未提交改动，不能拉取；请先提交')
  const base = validateRef(input.base ?? status.base, '基线分支')
  const remote = validateRef(input.remote ?? 'origin', '远端名称')
  const fetched = await run(repo, ['fetch', remote, base])
  if (fetched.code !== 0) throw new Error(`git fetch 失败：${(fetched.stderr || fetched.stdout).trim().slice(0, 1200)}`)
  const merged = await run(repo, ['merge', '--ff-only', 'FETCH_HEAD'])
  if (merged.code !== 0) {
    throw new Error(`任务分支 ${branch} 与 ${remote}/${base} 已分叉，不能快进；请使用 rebase 或先合并基线后再提交`)
  }
  return {
    branch,
    base,
    remote,
    head: await must(repo, ['rev-parse', '--short', 'HEAD']),
    output: (merged.stdout || merged.stderr).trim(),
  }
}

const REBASE_MARKERS = ['rebase-merge', 'rebase-apply'] as const
const INTEGRATION_MARKERS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer', ...REBASE_MARKERS] as const

async function hasGitMarker(repo: string, marker: string): Promise<boolean> {
  const location = await must(repo, ['rev-parse', '--git-path', marker])
  try {
    await lstat(isAbsolute(location) ? location : join(repo, location))
    return true
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') return false
    throw error
  }
}

async function cleanIntegrationWorkspace(repo: string): Promise<boolean> {
  if ((await must(repo, ['status', '--porcelain=v1', '--untracked-files=normal'])) !== '') return false
  for (const marker of INTEGRATION_MARKERS) if (await hasGitMarker(repo, marker)) return false
  return true
}

export async function integrationWorkspaceRestored(cwd: string, branch: string, sourceCommit: string): Promise<boolean> {
  const repo = await repositoryRoot(cwd)
  return await optional(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']) === branch
    && await headCommit(repo) === sourceCommit && await cleanIntegrationWorkspace(repo)
}

async function rollbackIntegration(
  repo: string, operation: 'merge' | 'rebase', branch: string, base: string, sourceCommit: string, baseCommit: string,
): Promise<IntegrationFailure> {
  const conflicts = await run(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])
  const conflictPaths = conflicts.code === 0 ? conflicts.stdout.split('\0').filter(Boolean).slice(0, 50) : []
  let cleanupConfirmed = false
  try {
    const markers = operation === 'merge' ? ['MERGE_HEAD'] : REBASE_MARKERS
    const interrupted = (await Promise.all(markers.map(marker => hasGitMarker(repo, marker)))).some(Boolean)
    // Never abort an operation that was not observed, never reset or force-switch.
    if (interrupted && (await run(repo, [operation, '--abort'])).code !== 0) {
      return new IntegrationFailure(operation, branch, base, sourceCommit, baseCommit, conflictPaths, false)
    }
    if (await cleanIntegrationWorkspace(repo)) {
      const current = await optional(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
      const head = await headCommit(repo)
      if (operation === 'merge' && current === base && head === baseCommit) {
        await run(repo, ['switch', branch])
      }
      cleanupConfirmed = await integrationWorkspaceRestored(repo, branch, sourceCommit)
    }
  } catch { /* leave the worktree untouched if cleanup couldn't be verified */ }
  return new IntegrationFailure(operation, branch, base, sourceCommit, baseCommit, conflictPaths, cleanupConfirmed)
}

export async function rebaseTask(cwd: string, ticketId: string, input: GitInput = {}): Promise<GitSync> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再 rebase，当前是 ${status.branch}`)
  if (!await cleanIntegrationWorkspace(repo)) throw new Error('工作区不干净或已有集成操作，不能 rebase')
  const base = validateRef(input.base ?? status.base, '基线分支')
  const remote = validateRef(input.remote ?? 'origin', '远端名称')
  if (!await refExists(repo, base)) throw new Error(`基线分支 ${base} 不存在`)
  if (await refExists(repo, `refs/remotes/${remote}/${branch}`)) {
    throw new Error(`任务分支 ${branch} 已推送到 ${remote}；rebase 会改写历史，需要 force push，已拒绝`)
  }
  const sourceCommit = await must(repo, ['rev-parse', '--verify', 'HEAD^{commit}'])
  const baseCommit = await must(repo, ['rev-parse', '--verify', `${base}^{commit}`])
  const rebased = await run(repo, ['-c', 'rerere.enabled=false', 'rebase', baseCommit])
  if (rebased.code !== 0) throw await rollbackIntegration(repo, 'rebase', branch, base, sourceCommit, baseCommit)
  return {
    branch,
    base,
    remote,
    head: await must(repo, ['rev-parse', '--short', 'HEAD']),
    output: (rebased.stdout || rebased.stderr).trim(),
  }
}

/** 远端地址；没有远端时返回 undefined，供 PR 环节判断是否 GitHub 仓库。 */
export async function remoteUrl(cwd: string, remote = 'origin'): Promise<string | undefined> {
  try {
    const repo = await repositoryRoot(cwd)
    const name = validateRef(remote, '远端名称')
    // 读配置里的原始地址：`remote get-url` 会应用 url.<base>.insteadOf 改写，
    // 那样会给「这个仓库到底是什么远端」一个假答案。
    const url = await optional(repo, ['config', '--get-all', `remote.${name}.url`])
    if (!url || url.split(/\r?\n/).length !== 1) return undefined
    return url.trim() || undefined
  } catch {
    return undefined
  }
}

/** 任务分支是否已经推到远端；PR 只能建在远端分支上。 */
export async function branchPushed(cwd: string, branch: string, remote = 'origin', expectedHead?: string): Promise<boolean> {
  const repo = await repositoryRoot(cwd)
  const ref = await optional(repo, ['rev-parse','--verify',`refs/remotes/${remote}/${branch}^{commit}`])
  return Boolean(ref && (!expectedHead || expectedHead === ref))
}

export async function effectivePushUrls(cwd: string, remote = 'origin'): Promise<string[]> {
  const repo = await repositoryRoot(cwd)
  return (await must(repo, ['remote','get-url','--push','--all',validateRef(remote,'remote')])).split(/\r?\n/).filter(Boolean)
}

/**
 * PR 合并后把本地基线快进到远端：先 fetch，再切回基线做 `--ff-only`，
 * 避免本地基线停在合并前的提交上，后续 rebase/pull 才会看到 PR 的合并。
 */
export async function syncBaseAfterMerge(cwd: string, base: string, remote = 'origin'): Promise<{ base: string; head: string; output: string }> {
  const repo = await repositoryRoot(cwd)
  const name = validateRef(base, '基线分支')
  const origin = validateRef(remote, '远端名称')
  const status = await repoStatus(repo, name)
  if (status.dirty) throw new Error('工作区有未提交改动，不能同步基线；请先提交或清理当前改动')
  const fetched = await run(repo, ['fetch', origin, name])
  if (fetched.code !== 0) throw new Error(`git fetch 失败：${(fetched.stderr || fetched.stdout).trim().slice(0, 1200)}`)
  if (status.branch !== name) await must(repo, ['switch', name])
  const merged = await run(repo, ['merge', '--ff-only', `refs/remotes/${origin}/${name}`])
  if (merged.code !== 0) {
    throw new Error(`本地 ${name} 与 ${origin}/${name} 已分叉，不能快进；请人工确认后处理`)
  }
  return { base: name, head: await must(repo, ['rev-parse', '--short', 'HEAD']), output: (merged.stdout || merged.stderr).trim() }
}

export async function pushTask(cwd: string, ticketId: string, input: GitInput = {}): Promise<{ branch: string; remote: string; output: string }> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再推送，当前是 ${status.branch}`)
  const remote = validateRef(input.remote ?? 'origin', '远端名称')
  const result = await run(repo, ['push', '-u', remote, `refs/heads/${branch}:refs/heads/${branch}`])
  if (result.code !== 0) throw new Error(`git push 失败：${(result.stderr || result.stdout).trim().slice(0, 1200)}`)
  return { branch, remote, output: (result.stderr || result.stdout).trim() }
}

export async function mergeTask(cwd: string, ticketId: string, input: GitInput = {}, expected?: { sourceCommit: string; baseCommit: string }): Promise<{ base: string; branch: string; head: string; alreadyMerged: boolean }> {
  const repo = await repositoryRoot(cwd)
  const status = await repoStatus(repo, input.base)
  const branch = taskBranch(ticketId)
  if (status.branch !== branch) throw new Error(`请先切到任务分支 ${branch} 再合并，当前是 ${status.branch}`)
  if (!await cleanIntegrationWorkspace(repo)) throw new Error('工作区不干净或已有集成操作，不能合并')
  const base = validateRef(input.base ?? status.base, '基线分支')
  if (!await refExists(repo, base)) throw new Error(`基线分支 ${base} 不存在`)
  const sourceCommit = await must(repo, ['rev-parse', '--verify', 'HEAD^{commit}'])
  const baseCommit = await must(repo, ['rev-parse', '--verify', `${base}^{commit}`])
  if (expected && (sourceCommit !== expected.sourceCommit || baseCommit !== expected.baseCommit)) {
    throw new Error('任务提交或基线已变化，请重新核对审核材料')
  }
  const ancestor = await run(repo, ['merge-base', '--is-ancestor', sourceCommit, baseCommit])
  if (ancestor.code === 0) return { base, branch, head: baseCommit, alreadyMerged: true }
  if (ancestor.code !== 1) throw new Error('无法核对任务提交与基线的祖先关系')
  await must(repo, ['switch', base])
  if (await headCommit(repo) !== baseCommit || !await cleanIntegrationWorkspace(repo)) {
    // Do not switch away or roll back unknown activity in a worktree we no longer recognize.
    throw new IntegrationFailure('merge', branch, base, sourceCommit, baseCommit, [], false)
  }
  const result = await run(repo, ['-c', 'rerere.enabled=false', 'merge', '--no-ff', sourceCommit, '-m', `merge ${branch} into ${base}`])
  if (result.code !== 0) throw await rollbackIntegration(repo, 'merge', branch, base, sourceCommit, baseCommit)
  return { base, branch, head: await must(repo, ['rev-parse', 'HEAD']), alreadyMerged: false }
}

/** Only full object IDs may enter the ancestry check. */
export async function containsCommit(root: string, tip: string, commit: string): Promise<boolean> {
  const full = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
  return full.test(tip) && full.test(commit) && (await run(root, ['merge-base','--is-ancestor',commit,tip])).code === 0
}
