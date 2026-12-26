import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { assertExactGitRoot, integrationWorkspaceRestored, remoteUrl, taskBranch } from './git.ts'
import { parseGitHubRemote } from './gh.ts'
import type { IsolationRecord } from './schema.ts'
import type { Store } from './store.ts'

export type IsolationIntent = IsolationRecord['intent']
export type IsolationMode = IsolationRecord['mode']

export interface IsolationRequest {
  ticketId: string
  assignmentId: string
  sessionId: string
  projectRoot: string
  /** Host-verified version source checkout, distinct from project asset/control root. */
  sourceCheckoutPath?: string
  versionRepository?: string
  intent: IsolationIntent
  port?: number
  cleanup?: IsolationRecord['cleanup']
  createWorktree?: boolean
  /** Host-selected exact Git commit for version-scoped assignments, including read-only reviewers. */
  seedCommit?: string
  /** Host-derived scope, only for verified version Git write assignments. */
  gitScope?: NonNullable<IsolationRecord['gitScope']>
}

export interface IsolationManagerOptions {
  root?: string
  now?: () => string
  /** Test hook: skip the real git worktree command while preserving the lease contract. */
  createWorktree?: (projectRoot: string, worktreePath: string) => Promise<boolean>
}

export function safeIsolationSegment(value: string, label: string): string {
  const text = value.trim()
  if (!text || text === '.' || text === '..' || /[\\/]/.test(text) || text.includes('..') || !/^[A-Za-z0-9._-]+$/.test(text)) {
    throw new Error(`${label}包含非法路径片段`)
  }
  return text
}

export function assertPathWithin(root: string, candidate: string, label = '路径'): string {
  const rootPath = resolve(root)
  const candidatePath = resolve(candidate)
  const rel = relative(rootPath, candidatePath)
  if (rel === '..' || rel.startsWith(`..${candidatePath.includes('\\') ? '\\' : '/'}`) || isAbsolute(rel)) {
    throw new Error(`${label}越过隔离根目录`)
  }
  return candidatePath
}

/** Scope derived from an immutable Host version target, never a worker command. */
export function versionWriteScope(ticketId: string, repository: string): NonNullable<IsolationRecord['gitScope']> {
  return { repository: repository.toLowerCase(), branch: taskBranch(ticketId) }
}

/** Queue admission and reservation use the same conservative conflict rules. */
export function findProjectWriteLease(records: readonly IsolationRecord[], projectRoot: string,
  scope?: IsolationRecord['gitScope'], repository = scope?.repository): IsolationRecord | undefined {
  const key = resolve(projectRoot).toLowerCase()
  return records.find(item => {
    if (item.status !== 'leased' || item.intent === 'read') return false
    const sameRoot = resolve(item.projectRoot).toLowerCase() === key
    const sameRepo = Boolean(repository && (item.gitRepository || item.gitScope?.repository) === repository)
    if (!sameRoot && !sameRepo) return false
    // A legacy, test, directory, unknown or quarantined lease cannot justify parallel execution.
    if (!scope || !item.gitScope || item.mode !== 'worktree' || item.intent !== 'write' || !item.seedCommit ||
      item.stop || item.integrationHold || scope.repository !== item.gitScope.repository ||
      item.gitScope.branch !== taskBranch(item.ticketId) || item.gitRepository !== scope.repository) return true
    return scope.branch === item.gitScope.branch
  })
}

async function repositoryIdentity(projectRoot: string): Promise<string | undefined> {
  const url = await remoteUrl(projectRoot, 'origin')
  const repo = url && parseGitHubRemote(url)
  return repo ? (repo.owner + '/' + repo.repo).toLowerCase() : undefined
}

function hashProject(projectRoot: string): string {
  return createHash('sha256').update(resolve(projectRoot).toLowerCase()).digest('hex').slice(0, 16)
}
/** Separate the audit identity from its physical directory name; Git for Windows has path limits even with core.longpaths. */
function leaseSegment(isolationId: string): string {
  return `l-${createHash('sha256').update(isolationId).digest('hex').slice(0, 24)}`
}

/** Existing leases used the full logical ID. Resolve only one of the two deterministic layouts from BOTH persisted roots. */
function recordedLeaseRoot(projectBucket: string, record: IsolationRecord): string {
  const parent = join(projectBucket, 'leases')
  const id = safeIsolationSegment(record.isolationId, 'Isolation')
  const roots = [leaseSegment(id), id].map(name => assertPathWithin(parent, join(parent, name), '隔离租约目录'))
  const matches = roots.filter(root => relative(join(root, 'test-data'), resolve(record.dataRoot)) === ''
    && relative(join(root, 'reports'), resolve(record.reportRoot)) === '')
  if (matches.length !== 1) throw new Error('运行产出路径与租约不一致，保留现场')
  return matches[0]
}

/** Only the exact stopped, released checkout may lose its native workspace membership.
 * A historic lease can have a different temp base, but both durable roots and its
 * deterministic project/lease identity must match. This never removes files. */
export function releasedExecutionCheckout(record: IsolationRecord): string | undefined {
  if(record.status!=='released'||record.stop?.state!=='stop-confirmed'||record.mode==='shared-readonly')return undefined
  if(record.isolationId!==`iso-${record.ticketId}-${record.assignmentId}-${record.sessionId}`||!record.sessionId.startsWith('sa-worker-'))throw new Error('Invalid execution lease identity')
  const checkout=resolve(record.executionRoot), lease=dirname(checkout), leases=dirname(lease), bucket=dirname(leases), root=dirname(bucket)
  if(basename(root)!=='dsh-workbench-superagent-isolation'||basename(bucket)!==hashProject(record.projectRoot)||basename(leases)!=='leases'||basename(checkout)!=='worktree'||relative(resolve(record.projectRoot),checkout)==='')throw new Error('Execution checkout is not an owned lease')
  if(relative(join(recordedLeaseRoot(bucket,record),'worktree'),checkout)!=='')throw new Error('Execution checkout path does not match lease')
  if(record.mode==='worktree'&&(!record.worktreePath||relative(checkout,resolve(record.worktreePath))!==''))throw new Error('Git worktree path does not match lease')
  return checkout
}

/** Git worktree 命令固定启用 Windows 长路径，避免项目深路径与隔离根拼接超过 MAX_PATH。 */
export function worktreeGitArgs(action: 'add' | 'remove', worktreePath: string, seedCommit = 'HEAD'): string[] {
  if (seedCommit !== 'HEAD' && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(seedCommit)) throw new Error('Invalid worktree seed commit')
  return action === 'add'
    ? ['-c', 'core.longpaths=true', 'worktree', 'add', '--detach', worktreePath, seedCommit]
    : ['-c', 'core.longpaths=true', 'worktree', 'remove', worktreePath]
}

function runGit(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {  return new Promise(resolveResult => {
    execFile('git', ['-C', cwd, ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
      const raw = error as (Error & { code?: number | string }) | null
      resolveResult({
        code: raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      })
    })
  })
}

async function isGitRepository(projectRoot: string): Promise<boolean> {
  const result = await runGit(projectRoot, ['rev-parse', '--show-toplevel'])
  return result.code === 0 && Boolean(result.stdout.trim())
}

async function copyDirectory(source: string, destination: string): Promise<void> {
  await cp(source, destination, {
    recursive: true,
    force: false,
    errorOnExist: false,
    filter: sourcePath => !['.git', 'node_modules', 'tmp', '.dsh'].includes(basename(sourcePath)),
  })
}

const DIRECTORY_ARTIFACT_LIMIT = 64 * 1024 * 1024
function artifactParts(path: string): string[] | undefined {
  const parts = path.trim().replaceAll('\\', '/').split('/')
  if (!['workspace', 'code'].includes(parts[0]) || parts.length < 2 || parts.length > 20
    || parts.some(part => !part || part.trim() !== part || part.endsWith('.') || part.startsWith('.') || /[:*?"<>|\u0000-\u001f]/.test(part)
      || ['node_modules', '__pycache__', 'tmp'].includes(part.toLowerCase())
      || /\.(key|pem|pfx|p12)$/i.test(part))) return undefined
  return parts
}

async function checkedFile(root: string, parts: string[], createParents: boolean): Promise<string> {
  let current = root
  if (!(await lstat(root)).isDirectory()) throw new Error('交接目录无效')
  for (const part of parts.slice(0, -1)) {
    current = assertPathWithin(root, join(current, part), '交接目录')
    if (createParents) await mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error })
    if (!(await lstat(current)).isDirectory()) throw new Error('交接路径不是普通目录')
  }
  const result = assertPathWithin(root, join(current, parts.at(-1)!), '交接文件')
  const info = await lstat(result).catch(error => {
    if (createParents && error.code === 'ENOENT') return undefined
    throw error
  })
  if (info && !info.isFile()) throw new Error('交接只允许普通文件')
  if (!createParents && (!info || info.size > DIRECTORY_ARTIFACT_LIMIT)) throw new Error('交接文件不存在或超限')
  return result
}

export class RecoveryDraftPreservationError extends Error {
  constructor(cause: unknown) {
    super('未能安全保留旧执行草稿，隔离保持锁定', { cause })
  }
}


export class ExecutionIsolationManager {
  private readonly root: string
  private readonly now: () => string
  private readonly createWorktreeHook?: IsolationManagerOptions['createWorktree']
  /** 按规范化 projectRoot 分键的进程内互斥；只覆盖租约创建，不覆盖 Agent 执行。 */
  private readonly projectLocks = new Map<string, Promise<void>>()
  private readonly portLocks = new Map<number, Promise<void>>()
  private readonly repositoryLocks = new Map<string, Promise<void>>()

  constructor(private readonly store: Store, options: IsolationManagerOptions = {}) {
    this.root = resolve(options.root ?? join(tmpdir(), 'dsh-workbench-superagent-isolation'))
    this.now = options.now ?? (() => new Date().toISOString())
    this.createWorktreeHook = options.createWorktree
  }

  private async withLock<K, T>(locks: Map<K, Promise<void>>, key: K, action: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve()
    let unlock: () => void = () => undefined
    const gate = new Promise<void>(resolveGate => { unlock = resolveGate })
    const tail = previous.then(() => gate)
    locks.set(key, tail)
    await previous
    try {
      return await action()
    } finally {
      unlock()
      if (locks.get(key) === tail) locks.delete(key)
    }
  }

  private handoffRoot(record: Pick<IsolationRecord, 'projectRoot' | 'ticketId'>): string {
    return join(this.root, hashProject(record.projectRoot), 'handoff', safeIsolationSegment(record.ticketId, 'Ticket'))
  }

  async stageDirectoryDeliverables(record: IsolationRecord, paths: readonly string[]): Promise<number> {
    if (record.mode !== 'directory' || record.intent === 'read' || record.status !== 'leased') return 0
    return this.withLock(this.projectLocks, resolve(record.projectRoot).toLowerCase(), async () => {
      const live = this.store.isolation(record.isolationId)
      if (!live || live.status !== 'leased' || live.sessionId !== record.sessionId) throw new Error('交接执行租约已失效')
      const files = [...new Set(paths.map(value => artifactParts(value)?.join('/')).filter((value): value is string => Boolean(value)))]
      if (!files.length) return 0
      if (files.length > 256) throw new Error('交接文件太多，请仅申报本阶段必要产物')
      const parent = this.handoffRoot(record)
      await mkdir(parent, { recursive: true })
      const target = assertPathWithin(parent, join(parent, safeIsolationSegment(record.assignmentId, 'Assignment')), '交接快照')
      const temp = await mkdtemp(join(parent, 'pending-'))
      let bytes = 0
      try {
        for (const path of files) {
          const parts = artifactParts(path)!
          const from = await checkedFile(record.executionRoot, parts, false)
          bytes += (await lstat(from)).size
          if (bytes > DIRECTORY_ARTIFACT_LIMIT) throw new Error('交接产物总大小超限')
          await copyFile(from, await checkedFile(temp, parts, true))
        }
        await writeFile(join(temp, 'manifest.json'), JSON.stringify(files), 'utf8')
        try {
          await rename(temp, target)
        } catch (error) {
          const old = await readFile(join(target, 'manifest.json'), 'utf8').catch(() => undefined)
          if (old !== JSON.stringify(files)) throw error
          if (!Array.isArray(files) || files.length > 256) throw new Error('目录交接清单无效')
          for (const path of files) {
            const parts = artifactParts(path)!
            const before = await readFile(await checkedFile(target, parts, false))
            const now = await readFile(await checkedFile(temp, parts, false))
            if (!before.equals(now)) throw new Error('此阶段已保留不同版本的交接产物')
          }
        }
        return files.length
      } finally {
        await rm(temp, { recursive: true, force: true })
      }
    })
  }

  /** Only host-staged regular files from this exact directory assignment. */
  async directoryCheckpointPaths(record: IsolationRecord): Promise<string[]> {
    if (record.mode !== 'directory' || record.intent === 'read') return []
    const parent = this.handoffRoot(record)
    const folder = assertPathWithin(parent, join(parent, safeIsolationSegment(record.assignmentId, 'Assignment')), 'directory checkpoint')
    const files: unknown = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
    if (!Array.isArray(files) || files.length > 256) throw new Error('Invalid directory checkpoint manifest')
    const verified: string[] = []
    for (const path of files) {
      const parts = typeof path === 'string' ? artifactParts(path) : undefined
      if (!parts || path !== parts.join('/')) throw new Error('Invalid directory checkpoint path')
      await checkedFile(folder, parts, false)
      verified.push(path)
    }
    return verified
  }

  /** Bind a review to the host checkpoint and verify the reviewer received those exact files. */
  async directoryCheckpointRevision(source: IsolationRecord, consumer?: IsolationRecord): Promise<string> {
    if (consumer && (consumer.mode !== 'directory' || consumer.intent !== 'read' || consumer.status !== 'leased'
      || consumer.ticketId !== source.ticketId || resolve(consumer.projectRoot).toLowerCase() !== resolve(source.projectRoot).toLowerCase())) {
      throw new Error('审核隔离目录与交付任务不一致')
    }
    const paths = (await this.directoryCheckpointPaths(source)).sort()
    if (!paths.length || new Set(paths).size !== paths.length) throw new Error('缺少可复核的目录交付快照')
    const folder = assertPathWithin(this.handoffRoot(source),
      join(this.handoffRoot(source), safeIsolationSegment(source.assignmentId, 'Assignment')), 'directory checkpoint')
    const hash = createHash('sha256').update(JSON.stringify([source.ticketId, source.assignmentId]))
    let bytes = 0
    for (const path of paths) {
      const parts = artifactParts(path)!
      const file = await checkedFile(folder, parts, false)
      bytes += (await lstat(file)).size
      if (bytes > DIRECTORY_ARTIFACT_LIMIT) throw new Error('目录交付快照大小超限')
      const contents = await readFile(file)
      if (consumer) {
        const received = await checkedFile(consumer.executionRoot, parts, false)
        if ((await lstat(received)).size !== contents.length || !(await readFile(received)).equals(contents)) {
          throw new Error('审核目录内容与交付快照不一致：' + path)
        }
      }
      hash.update(JSON.stringify([path, createHash('sha256').update(contents).digest('hex')]))
    }
    return hash.digest('hex')
  }

  private recoveryPath(record: IsolationRecord): string {
    const parent = join(this.root, hashProject(record.projectRoot), 'test-draft-recovery', safeIsolationSegment(record.ticketId, 'Ticket'))
    return assertPathWithin(parent, join(parent, safeIsolationSegment(record.isolationId, 'Isolation')), '复原草稿目录')
  }

  /** Keep interrupted test inputs separate from accepted cross-step deliverables. */
  private async preserveInterruptedTestDraft(record: IsolationRecord, leaseRoot: string): Promise<void> {
    if (record.mode !== 'directory' || record.intent !== 'test'
      || record.stop?.state !== 'stop-confirmed' || !['recovery', 'retry'].includes(record.stop.requestedBy)) return
    try {
      const target = this.recoveryPath(record)
      const existing = await lstat(target).catch(error => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })
      if (existing) {
        if (!existing.isDirectory()) throw new Error('草稿快照路径不合法')
        await this.readRecoveryDraft(target)
        return
      }
      if (relative(join(leaseRoot, 'worktree'), record.executionRoot) !== '') throw new Error('旧执行目录与租约不符')
      for (const path of [leaseRoot, record.executionRoot, join(record.executionRoot, 'workspace'), join(record.executionRoot, 'workspace', 'testcases')]) {
        const info = await lstat(path).catch(error => {
          if (error.code !== 'ENOENT') throw error
          return undefined
        })
        if (!info) return
        if (!info.isDirectory()) throw new Error('旧执行目录不是普通目录')
      }
      await mkdir(dirname(target), { recursive: true })
      const temp = await mkdtemp(join(dirname(target), 'pending-'))
      const files: { path: string; sha256: string }[] = []
      let byteCount = 0
      let seen = 0
      try {
        const visit = async (parts: string[]): Promise<void> => {
          for (const item of await readdir(join(record.executionRoot, ...parts), { withFileTypes: true })) {
            if (++seen > 1500) throw new Error('旧执行草稿目录超出核验范围')
            const path = [...parts, item.name].join('/')
            const segments = artifactParts(path)
            if (!segments || /(^|[._-])(secrets?|credentials?|passwords?)([._-]|$)/i.test(item.name)) continue
            if (item.isDirectory()) { await visit(segments); continue }
            if (!item.isFile() || !/\.(py|ya?ml|json|csv|md|txt)$/i.test(item.name)) continue
            if (files.length >= 128) throw new Error('旧执行草稿文件过多')
            const source = await checkedFile(record.executionRoot, segments, false)
            const bytes = await readFile(source)
            byteCount += bytes.byteLength
            if (byteCount > 16 * 1024 * 1024) throw new Error('旧执行草稿文件过大')
            await writeFile(await checkedFile(temp, segments, true), bytes, { flag: 'wx' })
            files.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') })
          }
        }
        await visit(['workspace', 'testcases'])
        if (!files.length) return
        await writeFile(join(temp, 'manifest.json'), JSON.stringify(files), { encoding: 'utf8', flag: 'wx' })
        await rename(temp, target)
      } finally {
        await rm(temp, { recursive: true, force: true })
      }
    } catch (error) {
      throw new RecoveryDraftPreservationError(error)
    }
  }

  private async readRecoveryManifest(folder: string): Promise<{ path: string; sha256: string }[]> {
    if (!(await lstat(folder)).isDirectory()) throw new Error('草稿快照目录无效')
    const index = await checkedFile(folder, ['manifest.json'], false)
    if ((await lstat(index)).size > 64 * 1024) throw new Error('草稿快照清单超限')
    const files = JSON.parse(await readFile(index, 'utf8')) as { path: string; sha256: string }[]
    if (!Array.isArray(files) || files.length > 128 || files.some(item => !item
      || typeof item.path !== 'string' || !item.path.startsWith('workspace/testcases/')
      || artifactParts(item.path)?.join('/') !== item.path || !/^[a-f0-9]{64}$/.test(item.sha256))) throw new Error('草稿快照清单无效')
    return files
  }

  private async restoreInterruptedTestDraft(request: IsolationRequest, executionRoot: string): Promise<void> {
    if (request.intent !== 'test') return
    const prior = this.store.isolations().filter(item => item.ticketId === request.ticketId && item.assignmentId === request.assignmentId
      && resolve(item.projectRoot).toLowerCase() === resolve(request.projectRoot).toLowerCase()
      && item.mode === 'directory' && item.intent === 'test' && item.sessionId !== request.sessionId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1)
    if (!prior || prior.status !== 'released' || prior.stop?.state !== 'stop-confirmed') return
    const folder = this.recoveryPath(prior)
    const exists = await lstat(folder).catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (!exists) return
    const files = await this.readRecoveryDraft(folder)
    for (const file of files) {
      const parts = artifactParts(file.path)!
      const path = await checkedFile(executionRoot, parts, true)
      const current = await readFile(path).catch(error => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })
      if (current && !current.equals(file.bytes)) throw new Error('旧草稿与当前项目测试文件冲突，已保留草稿等待处理')
      if (!current) await writeFile(path, file.bytes, { flag: 'wx' })
    }
  }

  private async readRecoveryDraft(folder: string): Promise<{ path: string; bytes: Buffer }[]> {
    const drafts: { path: string; bytes: Buffer }[] = []
    let byteCount = 0
    for (const file of await this.readRecoveryManifest(folder)) {
      const path = await checkedFile(folder, artifactParts(file.path)!, false)
      byteCount += (await lstat(path)).size
      if (byteCount > 16 * 1024 * 1024) throw new Error('保留的草稿文件超限')
      const bytes = await readFile(path)
      if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
        throw new Error('保留的草稿与快照不一致，拒绝自动恢复')
      }
      drafts.push({ path: file.path, bytes })
    }
    return drafts
  }

  private async directoryCheckpoints(request: IsolationRequest): Promise<string[]> {
    const parent = this.handoffRoot(request)
    const result: string[] = []
    for (const prior of this.store.isolations()
      .filter(item => item.ticketId === request.ticketId && item.assignmentId !== request.assignmentId
        && resolve(item.projectRoot).toLowerCase() === resolve(request.projectRoot).toLowerCase()
        && item.mode === 'directory' && item.intent !== 'read')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const directory = assertPathWithin(parent, join(parent, safeIsolationSegment(prior.assignmentId, 'Assignment')), '交接快照')
      try { if ((await lstat(directory)).isDirectory()) result.push(directory) }
      catch (error) { if ((error as { code?: string }).code !== 'ENOENT') throw error }
    }
    return [...new Set(result)]
  }

  async acquire(request: IsolationRequest): Promise<IsolationRecord> {
    // 检查 → 创建租约目录 → 写 lease.json → 落库必须原子，否则两个并发写请求
    // 会同时通过“无冲突”检查，突破同项目写互斥。
    const port = request.port
    const sourceRoot = request.sourceCheckoutPath ? await assertExactGitRoot(request.sourceCheckoutPath) : request.projectRoot
    const repository = request.intent !== 'read' || request.sourceCheckoutPath ? await repositoryIdentity(sourceRoot) : undefined
    if (request.sourceCheckoutPath && (!request.seedCommit || !request.versionRepository || repository !== request.versionRepository)) throw new Error('Version isolation source repository mismatch')
    const acquireRoot = () => this.withLock(this.projectLocks, resolve(request.projectRoot).toLowerCase(), () => this.acquireLocked(request, repository))
    const acquireProject = () => repository ? this.withLock(this.repositoryLocks, repository, acquireRoot) : acquireRoot()
    if (port === undefined) return acquireProject()
    if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
      throw new Error(`端口 ${port} 不在允许范围内`)
    }
    // 端口是 Host 资源。串行检查及落库也识别重启前留下的租约。
    return this.withLock(this.portLocks, port, () => {
      if (this.store.isolations().some(lease => lease.status === 'leased' && lease.port === port)) {
        throw new Error(`端口 ${port} 已被另一个 Run 占用`)
      }
      return acquireProject()
    })
  }

  private async acquireLocked(request: IsolationRequest, repository?: string): Promise<IsolationRecord> {
    const ticketId = safeIsolationSegment(request.ticketId, '任务单编号')
    const assignmentId = safeIsolationSegment(request.assignmentId, 'Assignment ID')
    const sessionId = safeIsolationSegment(request.sessionId, 'Session ID')
    const strictProjectRoot = request.intent !== 'read' || request.seedCommit !== undefined || request.sourceCheckoutPath !== undefined
    if (strictProjectRoot && !request.projectRoot.trim()) throw new Error('项目根目录为空，已拒绝写入隔离')
    const projectRoot = resolve(request.projectRoot)
    const sourceRoot = request.sourceCheckoutPath ? await assertExactGitRoot(request.sourceCheckoutPath) : projectRoot
    // lstat for writes: a directory-copy root must not be a symlink to the shared source.
    const projectStat = await (strictProjectRoot ? lstat : stat)(projectRoot).catch(() => undefined)
    if (strictProjectRoot && !projectStat?.isDirectory()) {
      throw new Error('项目根目录不存在、不可访问或不是目录，已拒绝写入隔离')
    }
    const scope = request.gitScope
    if ((request.intent !== 'read' || request.sourceCheckoutPath) && repository !== await repositoryIdentity(sourceRoot)) throw new Error('Git repository identity changed during reservation')
    if (scope && (request.intent !== 'write' || !request.seedCommit || request.createWorktree === false ||
      !repository || scope.repository !== repository || scope.branch !== taskBranch(ticketId))) {
      throw new Error('Invalid version Git write scope: repository, task branch or exact commit mismatch')
    }
    const leases = this.store.isolations()
    let active = request.intent === 'read' ? undefined : findProjectWriteLease(leases, projectRoot, scope, repository)
    // Pre-upgrade Git leases may not carry a repository identity. Inspect their registered
    // source rather than allowing a new scoped writer through a different checkout alias.
    if (!active && repository && request.intent !== 'read') {
      for (const legacy of leases.filter(item => item.status === 'leased' && item.intent !== 'read' && !item.gitRepository && item.repoRoot)) {
        if (await repositoryIdentity(legacy.repoRoot!) === repository) { active = legacy; break }
      }
    }
    if (active) {
      const state = active.stop?.state
      if (state === 'stop-pending' || state === 'quarantined') {
        throw new Error(`执行写入冲突：项目隔离租约 ${active.isolationId} 正在停止（${state}），拒绝新的写入执行`)
      }
      throw new Error(`执行写入冲突：项目已有活动隔离租约 ${active.isolationId}`)
    }

    if (request.seedCommit !== undefined) {
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(request.seedCommit) || request.createWorktree === false || !await isGitRepository(sourceRoot)) {
        throw new Error('Version isolation requires a valid exact Git commit')
      }
      const probe = await runGit(sourceRoot, ['rev-parse', '--verify', `${request.seedCommit}^{commit}`])
      if (probe.code !== 0 || probe.stdout.trim() !== request.seedCommit) throw new Error('Version isolation seed commit unavailable')
    }
    const git = Boolean(projectStat?.isDirectory()) && await isGitRepository(sourceRoot)
    // A repository created by project initialization can intentionally have no
    // commits. Explain that recoverable prerequisite before allocating a lease;
    // do not create commits or treat an unborn repository as non-Git.
    if (git && !request.seedCommit && request.createWorktree !== false && request.intent !== 'read') {
      const head = await runGit(sourceRoot, ['rev-parse', '--verify', 'HEAD^{commit}'])
      if (head.code !== 0) {
        const branch = await runGit(sourceRoot, ['symbolic-ref', '--quiet', 'HEAD'])
        const ref = branch.stdout.trim()
        if (branch.code === 0 && ref.startsWith('refs/heads/')) {
          const tip = await runGit(sourceRoot, ['show-ref', '--verify', '--quiet', ref])
          if (tip.code === 1) throw new Error('Git 仓库尚无首次提交，请先核对项目骨架并创建本地初始提交，再重试；不会自动提交或回退共享写入')
        }
        throw new Error('无法核对 Git HEAD 提交，已拒绝共享写入工作树；请检查仓库状态后重试')
      }
    }

    const isolationId = `iso-${ticketId}-${assignmentId}-${sessionId}`
    if (this.store.isolation(isolationId)?.status === 'leased') throw new Error(`隔离租约 ${isolationId} 已存在`)
    const projectBucket = join(this.root, hashProject(projectRoot))
    const leaseRoot = assertPathWithin(join(projectBucket, 'leases'), join(projectBucket, 'leases', leaseSegment(isolationId)), '隔离租约目录')
    await mkdir(dirname(leaseRoot), { recursive: true })
    try {
      await mkdir(leaseRoot)
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'EEXIST') throw new Error(`执行隔离冲突：租约目录已被占用（${isolationId}）`)
      throw error
    }

    const dataRoot = assertPathWithin(leaseRoot, join(leaseRoot, 'test-data'), '测试数据目录')
    const reportRoot = assertPathWithin(leaseRoot, join(leaseRoot, 'reports'), '报告目录')
    const worktreePath = assertPathWithin(leaseRoot, join(leaseRoot, 'worktree'), '执行工作区')
    await mkdir(dataRoot, { recursive: true })
    await mkdir(reportRoot, { recursive: true })
    const env: Record<string, string> = {
      DSH_RUN_ID: isolationId,
      DSH_RUN_DATA_DIR: dataRoot,
      DSH_RUN_REPORT_DIR: reportRoot,
    }
    let mode: IsolationMode = 'shared-readonly'
    let executionRoot = projectRoot
    let repoRoot: string | undefined
    let actualWorktree: string | undefined
    if (request.seedCommit && !git) {
      await rm(leaseRoot, { recursive: true, force: true })
      throw new Error('Version isolation source repository no longer available')
    }
    const checkpoints = git ? [] : await this.directoryCheckpoints(request)
    if (git && request.createWorktree !== false && (request.intent !== 'read' || request.seedCommit)) {
      const created = this.createWorktreeHook
        ? await this.createWorktreeHook(sourceRoot, worktreePath)
        : (await runGit(sourceRoot, worktreeGitArgs('add', worktreePath, request.seedCommit))).code === 0
      if (!created) {
        await rm(leaseRoot, { recursive: true, force: true })
        throw new Error('无法创建独立 Git 工作树，已拒绝共享写入工作树')
      }
      if (request.seedCommit) {
        const actual = await runGit(worktreePath, ['rev-parse','HEAD'])
        if (actual.code !== 0 || actual.stdout.trim() !== request.seedCommit) {
          // Preserve an unexpected worktree for recovery rather than deleting unknown changes.
          throw new Error('Version isolation worktree HEAD does not match the requested commit')
        }
      }
      mode = 'worktree'
      executionRoot = worktreePath
      actualWorktree = worktreePath
      repoRoot = sourceRoot
    } else if (request.intent !== 'read' || checkpoints.length) {
      try {
        await copyDirectory(projectRoot, worktreePath)
        for (const directory of checkpoints) {
          const files = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')) as string[]
          if (!Array.isArray(files) || files.length > 256) throw new Error('目录交接清单无效')
          for (const path of files) {
            const parts = typeof path === 'string' ? artifactParts(path) : undefined
            if (!parts) throw new Error('目录交接清单包含无效文件')
            await copyFile(await checkedFile(directory, parts, false), await checkedFile(worktreePath, parts, true))
          }
        }
        await this.restoreInterruptedTestDraft(request, worktreePath)
      } catch (error) {
        await rm(leaseRoot, { recursive: true, force: true })
        throw error
      }
      mode = 'directory'
      executionRoot = worktreePath
    } else if (git) {
      mode = 'shared-readonly'
      repoRoot = sourceRoot
    }

    if (request.port !== undefined) {
      const portRoot = join(projectBucket, 'ports')
      const portLock = assertPathWithin(portRoot, join(portRoot, String(request.port)), '端口租约')
      await mkdir(portRoot, { recursive: true })
      try {
        await mkdir(portLock)
      } catch (error) {
        await this.cleanupWorktree(sourceRoot, actualWorktree, mode)
        await rm(leaseRoot, { recursive: true, force: true })
        if ((error as { code?: string }).code === 'EEXIST') throw new Error(`端口 ${request.port} 已被另一个 Run 占用`)
        throw error
      }
      env.DSH_RUN_PORT = String(request.port)
    }

    const record: IsolationRecord = {
      isolationId,
      ticketId,
      assignmentId,
      sessionId,
      projectRoot,
      ...(repoRoot ? { repoRoot } : {}),
      executionRoot,
      ...(actualWorktree ? { worktreePath: actualWorktree } : {}),
      ...(request.seedCommit ? { seedCommit: request.seedCommit } : {}),
      ...(repository ? { gitRepository: repository } : {}),
      ...(scope ? { gitScope: scope } : {}),
      dataRoot,
      reportRoot,
      ...(request.port !== undefined ? { port: request.port } : {}),
      env,
      intent: request.intent,
      mode,
      status: 'leased',
      cleanup: request.cleanup ?? 'on-complete',
      createdAt: this.now(),
    }
    try {
      await writeFile(join(leaseRoot, 'lease.json'), JSON.stringify(record, null, 2), 'utf8')
      await this.store.putIsolation(record)
      return record
    } catch (error) {
      await this.cleanupWorktree(sourceRoot, actualWorktree, mode)
      await rm(leaseRoot, { recursive: true, force: true })
      throw error
    }
  }

  async release(isolationId: string, reason: string, failed = false, options: { force?: boolean } = {}): Promise<IsolationRecord | undefined> {
    const record = this.store.isolation(isolationId)
    if (!record || record.status !== 'leased') return record
    // stop-pending/quarantined 表示旧 Agent 可能仍在写；只有停止确认或显式强制释放才允许清理。
    const stopState = record.stop?.state
    if (!options.force && (stopState === 'stop-pending' || stopState === 'quarantined')) {
      throw new Error(`隔离租约 ${isolationId} 尚未确认停止（${stopState}），拒绝释放`)
    }
    if ((!options.force || record.mode === 'worktree') && record.integrationHold) {
      const { branch, sourceCommit } = record.integrationHold
      if (!await integrationWorkspaceRestored(record.executionRoot, branch, sourceCommit).catch(() => false)) {
        throw new Error('集成工作区尚未恢复；保留隔离，等待人工核对')
      }
    }
    const projectBucket = join(this.root, hashProject(record.projectRoot))
    const leaseRoot = recordedLeaseRoot(projectBucket, record)
    const expectedExecution = join(leaseRoot, 'worktree')
    if (record.mode === 'directory' && (relative(expectedExecution, resolve(record.executionRoot)) !== '' || (record.worktreePath && relative(expectedExecution, resolve(record.worktreePath)) !== ''))) {
      throw new Error('目录执行路径与租约不一致，保留现场')
    }
    if (record.mode === 'shared-readonly' && record.worktreePath) throw new Error('共享只读租约不允许独立工作树路径，保留现场')
    // Refuse replaced symlink/junction directory identities before any cleanup of contained paths.
    for (const folder of [projectBucket, join(projectBucket, 'leases'), leaseRoot]) {
      const info = await lstat(folder).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
      if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('隔离租约路径异常，保留现场')
    }
    if (record.mode === 'worktree') {
      if (stopState !== 'stop-confirmed' && !(stopState === undefined && failed && !this.store.session(record.sessionId))) throw new Error('Git 工作树尚未确认停止，拒绝释放')
      if (!record.worktreePath || relative(join(leaseRoot, 'worktree'), resolve(record.worktreePath)) !== '') throw new Error('Git 工作树与租约路径不一致，保留现场')
    }
    let retainedOutputs: IsolationRecord['retainedOutputs']
    try {
      await this.preserveInterruptedTestDraft(record, leaseRoot)
      retainedOutputs = await this.preserveRunOutputs(record, leaseRoot)
      await this.cleanupWorktree(record.repoRoot ?? record.projectRoot, record.worktreePath, record.mode)
      if (record.port !== undefined) {
        const portLock = assertPathWithin(join(projectBucket, 'ports'), join(projectBucket, 'ports', String(record.port)), '端口租约')
        const info = await lstat(portLock).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
        if (info) {
          if (!info.isDirectory()) throw new Error('端口租约路径异常，保留现场')
          await rmdir(portLock) // Never recursively remove unexpected port-lock content.
        }
      }
      if (!failed || record.cleanup === 'on-complete') {
        if (retainedOutputs) {
          if (record.mode === 'directory') {
            const expected = join(leaseRoot, 'worktree')
            if (relative(expected, resolve(record.executionRoot)) !== '') throw new Error('目录执行路径与租约不一致')
            const info = await lstat(expected).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
            if (info && !info.isDirectory()) throw new Error('目录执行路径异常，保留现场')
            if (info) await this.cleanupWorktree(record.projectRoot, expected, 'directory')
          }
        } else await rm(leaseRoot, { recursive: true, force: true })
      }
    } catch (error) {
      await this.store.updateIsolation(isolationId, current => ({ ...current, status: 'leased', releasedAt: undefined,
        ...(retainedOutputs ? { retainedOutputs } : {}),
        releaseReason: `待回收：${error instanceof Error ? error.message : String(error)}`.slice(0, 500) }))
      throw error
    }
    return this.store.updateIsolation(isolationId, current => ({
      ...current,
      status: failed ? 'failed' : 'released',
      integrationHold: undefined,
      ...(retainedOutputs ? { retainedOutputs } : {}),
      releasedAt: this.now(),
      releaseReason: reason.slice(0, 500),
    }))
  }

  /** Outputs stay at their original paths so previously recorded report locators remain valid. */
  private async preserveRunOutputs(record: IsolationRecord, leaseRoot: string): Promise<IsolationRecord['retainedOutputs']> {
    const files: { kind: 'data' | 'report'; path: string; sha256: string; bytes: number }[] = []
    let total = 0
    let seen = 0
    for (const [kind, folder, expected] of [['data', record.dataRoot, 'test-data'], ['report', record.reportRoot, 'reports']] as const) {
      if (relative(join(leaseRoot, expected), resolve(folder)) !== '') throw new Error('运行产出路径与租约不一致')
      const info = await lstat(folder).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
      if (!info) continue
      if (!info.isDirectory()) throw new Error('运行产出目录异常，保留现场')
      const visit = async (parts: string[]): Promise<void> => {
        const dir = assertPathWithin(folder, join(folder, ...parts), '产出目录')
        for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
          if (++seen > 2048 || parts.length > 24) throw new Error('运行产出超出核验范围，保留现场')
          const path = [...parts, entry.name]
          const absolute = assertPathWithin(folder, join(folder, ...path), '运行产出')
          if (entry.isDirectory()) { await visit(path); continue }
          if (!entry.isFile()) throw new Error('运行产出含非普通文件，保留现场')
          const before = await lstat(absolute)
          if (!before.isFile() || before.size > 32 * 1024 * 1024 || total + before.size > 128 * 1024 * 1024) throw new Error('运行产出超出核验范围，保留现场')
          const bytes = await readFile(absolute)
          const after = await lstat(absolute)
          if (!after.isFile() || before.size !== bytes.length || after.size !== before.size || before.mtimeMs !== after.mtimeMs) throw new Error('运行产出核验时发生变化，保留现场')
          total += bytes.length
          files.push({ kind, path: path.join('/'), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
        }
      }
      await visit([])
    }
    const receiptPath = join(leaseRoot, 'outputs-retention.json')
    const receipt = await lstat(receiptPath).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
    if (!files.length) {
      if (record.retainedOutputs || receipt) throw new Error('已保留的运行产出缺失，待核对')
      return undefined
    }
    if (record.stop?.state !== 'stop-confirmed') throw new Error('运行产出未确认停止，保留现场')
    const manifest = JSON.stringify(files)
    const manifestSha256 = createHash('sha256').update(manifest).digest('hex')
    if (receipt) {
      if (!receipt.isFile() || receipt.size > 1024 * 1024 || await readFile(receiptPath, 'utf8') !== manifest) throw new Error('运行产出保留回执不一致，保留现场')
    } else await writeFile(receiptPath, manifest, { flag: 'wx', encoding: 'utf8' })
    if (record.retainedOutputs && record.retainedOutputs.manifestSha256 !== manifestSha256) throw new Error('运行产出保留内容已变化，待核对')
    const roots = (['data', 'report'] as const).flatMap(kind => {
      const entries = files.filter(file => file.kind === kind)
      return entries.length ? [{ kind, files: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) }] : []
    })
    return { retainedAt: record.retainedOutputs?.retainedAt ?? this.now(), manifestSha256, roots }
  }

  async releaseForSession(sessionId: string, reason: string, failed = false): Promise<void> {
    await Promise.all(this.store.isolations().filter(item => item.sessionId === sessionId && item.status === 'leased').map(item => this.release(item.isolationId, reason, failed)))
  }

  async releaseForAssignment(assignmentId: string, reason: string, failed = false): Promise<void> {
    await Promise.all(this.store.isolations().filter(item => item.assignmentId === assignmentId && item.status === 'leased').map(item => this.release(item.isolationId, reason, failed)))
  }

  async reconcile(activeSessionIds: Set<string>): Promise<void> {
    // 只有“已确认停止”的租约才允许在恢复期释放；缺 stop 的旧租约必须由
    // verifyStaleExecutions 先向 Runtime 核验，不能因为 Session 不在活动集合就乐观释放。
    for (const item of this.store.isolations().filter(value =>
      value.status === 'leased'
      && !activeSessionIds.has(value.sessionId)
      && value.stop?.state === 'stop-confirmed')) {
      await this.release(item.isolationId, '宿主恢复：停止已确认', false).catch(() => undefined)
    }
    await this.cleanupOrphanLeases()
  }

  /**
   * 清理隔离根下的残留租约目录：
   * - 无对应记录的目录是“创建后未落库”的孤儿，直接删除；
   * - 记录已 released/failed 的目录是清理残留，直接删除；
   * - leased 记录一律保留，交给恢复核验决定是否释放。
   */
  private async cleanupOrphanLeases(): Promise<void> {
    let buckets: string[]
    try {
      buckets = (await readdir(this.root, { withFileTypes: true }))
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return
      throw error
    }
    // Preserve either naming layout for active/retained records, even when an old directory remains after a restart.
    const protectedLeases = new Set<string>()
    for (const item of this.store.isolations()) {
      if (item.status !== 'leased' && !item.retainedOutputs) continue
      const bucket = hashProject(item.projectRoot)
      protectedLeases.add(join(bucket, item.isolationId))
      protectedLeases.add(join(bucket, leaseSegment(item.isolationId)))
    }
    for (const bucket of buckets) {
      const leasesRoot = assertPathWithin(this.root, join(this.root, bucket, 'leases'), '隔离租约根目录')
      let entries
      try {
        const info = await lstat(leasesRoot)
        if (!info.isDirectory() || info.isSymbolicLink()) continue
        entries = await readdir(leasesRoot, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (protectedLeases.has(join(bucket, entry.name))) continue
        const target = assertPathWithin(leasesRoot, join(leasesRoot, entry.name), '隔离租约目录')
        // A crash may leave an unregistered Git worktree or unhanded files even without a durable record.
        const worktree = await lstat(join(target, 'worktree')).catch(error => {
          if (error.code === 'ENOENT') return undefined
          throw error
        })
        if (worktree) continue
        const hasOutput = async (name: string) => {
          const path = join(target, name)
          const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return undefined; throw error })
          return !!info && (!info.isDirectory() || (await readdir(path)).length > 0)
        }
        if (await hasOutput('reports') || await hasOutput('test-data') || await hasOutput('outputs-retention.json')) continue
        await rm(target, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  private async cleanupWorktree(projectRoot: string, worktreePath: string | undefined, mode: IsolationMode): Promise<void> {
    if (!worktreePath) return
    if (mode !== 'worktree') {
      await rm(worktreePath, { recursive: true, force: true })
      return
    }
    const list = async (): Promise<boolean> => {
      const result = await runGit(projectRoot, ['worktree', 'list', '--porcelain', '-z'])
      if (result.code !== 0) throw new Error('无法核实 Git 工作树登记，保留现场')
      return result.stdout.split('\0').some(line => line.startsWith('worktree ') && relative(resolve(line.slice(9)), resolve(worktreePath)) === '')
    }
    const info = await lstat(worktreePath).catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    const registered = await list()
    if (!info && !registered) return // idempotent cleanup after an interrupted receipt
    if (!info?.isDirectory() || !registered) throw new Error('Git 工作树目录与登记不一致，保留现场')
    const dirty = await runGit(worktreePath, ['status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching'])
    if (dirty.code !== 0 || dirty.stdout.trim()) throw new Error('Git 工作树包含未保全文件或状态不可核实，保留现场')
    const refs = await runGit(worktreePath, ['for-each-ref', '--contains', 'HEAD', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'])
    if (refs.code !== 0 || !refs.stdout.trim()) throw new Error('Git 工作树提交尚未由持久引用保全，保留现场')
    const removal = await runGit(projectRoot, worktreeGitArgs('remove', worktreePath))
    if (removal.code !== 0) throw new Error('Git 工作树清理失败，保留现场')
    const remaining = await lstat(worktreePath).catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (remaining || await list()) throw new Error('Git 工作树清理后未能核实目录及登记均已移除')
  }
}
