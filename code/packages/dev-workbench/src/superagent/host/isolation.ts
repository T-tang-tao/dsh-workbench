import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { cp, lstat, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { integrationWorkspaceRestored } from './git.ts'
import type { IsolationRecord } from './schema.ts'
import type { Store } from './store.ts'

export type IsolationIntent = IsolationRecord['intent']
export type IsolationMode = IsolationRecord['mode']

export interface IsolationRequest {
  ticketId: string
  assignmentId: string
  sessionId: string
  projectRoot: string
  intent: IsolationIntent
  port?: number
  cleanup?: IsolationRecord['cleanup']
  createWorktree?: boolean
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

/** Used for queue admission too; the real reservation still checks under the project lock. */
export function findProjectWriteLease(records: readonly IsolationRecord[], projectRoot: string): IsolationRecord | undefined {
  const key = resolve(projectRoot).toLowerCase()
  return records.find(item => item.status === 'leased' && item.intent !== 'read'
    && resolve(item.projectRoot).toLowerCase() === key)
}

function hashProject(projectRoot: string): string {
  return createHash('sha256').update(resolve(projectRoot).toLowerCase()).digest('hex').slice(0, 16)
}

/** Git worktree 命令固定启用 Windows 长路径，避免项目深路径与隔离根拼接超过 MAX_PATH。 */
export function worktreeGitArgs(action: 'add' | 'remove', worktreePath: string): string[] {
  return action === 'add'
    ? ['-c', 'core.longpaths=true', 'worktree', 'add', '--detach', worktreePath, 'HEAD']
    : ['-c', 'core.longpaths=true', 'worktree', 'remove', '--force', worktreePath]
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

export class ExecutionIsolationManager {
  private readonly root: string
  private readonly now: () => string
  private readonly createWorktreeHook?: IsolationManagerOptions['createWorktree']
  /** 按规范化 projectRoot 分键的进程内互斥；只覆盖租约创建，不覆盖 Agent 执行。 */
  private readonly projectLocks = new Map<string, Promise<void>>()
  private readonly portLocks = new Map<number, Promise<void>>()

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

  async acquire(request: IsolationRequest): Promise<IsolationRecord> {
    // 检查 → 创建租约目录 → 写 lease.json → 落库必须原子，否则两个并发写请求
    // 会同时通过“无冲突”检查，突破同项目写互斥。
    const port = request.port
    const acquireProject = () => this.withLock(this.projectLocks, resolve(request.projectRoot).toLowerCase(), () => this.acquireLocked(request))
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

  private async acquireLocked(request: IsolationRequest): Promise<IsolationRecord> {
    const ticketId = safeIsolationSegment(request.ticketId, '任务单编号')
    const assignmentId = safeIsolationSegment(request.assignmentId, 'Assignment ID')
    const sessionId = safeIsolationSegment(request.sessionId, 'Session ID')
    if (request.intent !== 'read' && !request.projectRoot.trim()) throw new Error('项目根目录为空，已拒绝写入隔离')
    const projectRoot = resolve(request.projectRoot)
    // lstat for writes: a directory-copy root must not be a symlink to the shared source.
    const projectStat = await (request.intent === 'read' ? stat : lstat)(projectRoot).catch(() => undefined)
    if (request.intent !== 'read' && !projectStat?.isDirectory()) {
      throw new Error('项目根目录不存在、不可访问或不是目录，已拒绝写入隔离')
    }
    const active = request.intent === 'read' ? undefined : findProjectWriteLease(this.store.isolations(), projectRoot)
    if (active) {
      const state = active.stop?.state
      if (state === 'stop-pending' || state === 'quarantined') {
        throw new Error(`执行写入冲突：项目隔离租约 ${active.isolationId} 正在停止（${state}），拒绝新的写入执行`)
      }
      throw new Error(`执行写入冲突：项目已有活动隔离租约 ${active.isolationId}`)
    }

    const isolationId = `iso-${ticketId}-${assignmentId}-${sessionId}`
    if (this.store.isolation(isolationId)?.status === 'leased') throw new Error(`隔离租约 ${isolationId} 已存在`)
    const projectBucket = join(this.root, hashProject(projectRoot))
    const leaseRoot = assertPathWithin(join(projectBucket, 'leases'), join(projectBucket, 'leases', isolationId), '隔离租约目录')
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
    const git = Boolean(projectStat?.isDirectory()) && await isGitRepository(projectRoot)
    if (git && request.createWorktree !== false && request.intent !== 'read') {
      const created = this.createWorktreeHook
        ? await this.createWorktreeHook(projectRoot, worktreePath)
        : (await runGit(projectRoot, worktreeGitArgs('add', worktreePath))).code === 0
      if (!created) {
        await rm(leaseRoot, { recursive: true, force: true })
        throw new Error('无法创建独立 Git 工作树，已拒绝共享写入工作树')
      }
      mode = 'worktree'
      executionRoot = worktreePath
      actualWorktree = worktreePath
      repoRoot = projectRoot
    } else if (request.intent !== 'read') {
      try {
        await copyDirectory(projectRoot, worktreePath)
      } catch (error) {
        await rm(leaseRoot, { recursive: true, force: true })
        throw error
      }
      mode = 'directory'
      executionRoot = worktreePath
    } else if (git) {
      mode = 'shared-readonly'
      repoRoot = projectRoot
    }

    if (request.port !== undefined) {
      const portRoot = join(projectBucket, 'ports')
      const portLock = assertPathWithin(portRoot, join(portRoot, String(request.port)), '端口租约')
      await mkdir(portRoot, { recursive: true })
      try {
        await mkdir(portLock)
      } catch (error) {
        await this.cleanupWorktree(projectRoot, actualWorktree, mode)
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
      await this.cleanupWorktree(projectRoot, actualWorktree, mode)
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
    if (!options.force && record.integrationHold) {
      const { branch, sourceCommit } = record.integrationHold
      if (!await integrationWorkspaceRestored(record.executionRoot, branch, sourceCommit).catch(() => false)) {
        throw new Error('集成工作区尚未恢复；保留隔离，等待人工核对')
      }
    }
    const projectBucket = join(this.root, hashProject(record.projectRoot))
    const leaseRoot = assertPathWithin(join(projectBucket, 'leases'), join(projectBucket, 'leases', isolationId), '隔离租约目录')
    await this.cleanupWorktree(record.projectRoot, record.worktreePath, record.mode)
    if (record.port !== undefined) {
      await rm(assertPathWithin(join(projectBucket, 'ports'), join(projectBucket, 'ports', String(record.port)), '端口租约'), { recursive: true, force: true })
    }
    if (!failed || record.cleanup === 'on-complete') await rm(leaseRoot, { recursive: true, force: true })
    return this.store.updateIsolation(isolationId, current => ({
      ...current,
      status: failed ? 'failed' : 'released',
      integrationHold: undefined,
      releasedAt: this.now(),
      releaseReason: reason.slice(0, 500),
    }))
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
    const records = new Map(this.store.isolations().map(item => [item.isolationId, item]))
    for (const bucket of buckets) {
      const leasesRoot = assertPathWithin(this.root, join(this.root, bucket, 'leases'), '隔离租约根目录')
      let entries
      try {
        entries = await readdir(leasesRoot, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const record = records.get(entry.name)
        if (record?.status === 'leased') continue
        const target = assertPathWithin(leasesRoot, join(leasesRoot, entry.name), '隔离租约目录')
        await rm(target, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  private async cleanupWorktree(projectRoot: string, worktreePath: string | undefined, mode: IsolationMode): Promise<void> {
    if (!worktreePath) return
    if (mode === 'worktree') await runGit(projectRoot, worktreeGitArgs('remove', worktreePath))
    else await rm(worktreePath, { recursive: true, force: true })
  }
}
