import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { RuntimePhase, RuntimeStatus } from '../../shared/runtime.ts'
import { RuntimeInstallError, RuntimeNotReadyError } from './errors.ts'
import { acquireRuntimeLock } from './lock.ts'
import { RUNTIME_PYTHON_VERSION, type RuntimeManifest } from './manifest.ts'
import { DefaultRuntimeProvisioner, type RuntimeProvisioner } from './provisioner.ts'
import { readRuntimeState, writeRuntimeState, type StoredRuntimeState } from './state.ts'

export interface RuntimeManagerOptions {
  root: string
  runtimeRoot: string
  /** 插件/Runtime 依赖版本；升级后会准备新的 venv 并原子切换。 */
  version: string
  platform?: NodeJS.Platform
  arch?: string
  provisioner?: RuntimeProvisioner
  manifest?: RuntimeManifest
  now?: () => Date
  lockWaitMs?: number
  installTimeoutMs?: number
}

const MAX_DIAGNOSTICS = 40

/** 管理 Workbench 自带的 Python Runtime：状态持久化、并发单飞、跨进程锁与失败重试的唯一入口。 */
export class RuntimeManager {
  private readonly root: string
  private readonly runtimeRoot: string
  private readonly version: string
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly provisioner: RuntimeProvisioner
  private readonly now: () => Date
  private readonly stateFile: string
  private readonly lockFile: string
  private readonly logsDir: string
  private readonly downloadsDir: string
  private readonly pythonDir: string
  private readonly venvDir: string
  private readonly lockWaitMs: number
  private readonly installTimeoutMs: number
  private current: RuntimeStatus
  private installation?: Promise<RuntimeStatus>
  private controller?: AbortController

  constructor(options: RuntimeManagerOptions) {
    this.root = options.root
    this.runtimeRoot = options.runtimeRoot
    this.version = safeVersion(options.version)
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.provisioner = options.provisioner ?? new DefaultRuntimeProvisioner({ runtimeRoot: options.runtimeRoot, manifest: options.manifest })
    this.now = options.now ?? (() => new Date())
    this.stateFile = join(this.root, 'state.json')
    this.lockFile = join(this.root, 'install.lock')
    this.logsDir = join(this.root, 'logs')
    this.downloadsDir = join(this.root, 'downloads')
    this.pythonDir = join(this.root, 'python', options.manifest?.pythonVersion ?? RUNTIME_PYTHON_VERSION)
    this.venvDir = join(this.root, 'venv', this.version)
    this.lockWaitMs = options.lockWaitMs ?? 60_000
    this.installTimeoutMs = options.installTimeoutMs ?? 30 * 60_000
    this.current = {
      state: 'checking',
      phase: 'check',
      version: this.version,
      platform: this.platform,
      arch: this.arch,
      retryable: false,
      diagnostics: [],
      managed: true,
    }
  }

  status(): RuntimeStatus {
    return { ...this.current, diagnostics: [...this.current.diagnostics] }
  }

  executable(): string {
    if (this.current.state !== 'ready' || !this.current.executable) throw new RuntimeNotReadyError(this.status())
    return this.current.executable
  }

  /** 并发调用共享同一个安装 Promise；失败后只接受显式 retry，避免请求风暴反复下载。 */
  ensureReady(signal?: AbortSignal): Promise<RuntimeStatus> {
    if (this.current.state === 'ready' && this.current.executable) return Promise.resolve(this.status())
    if (this.current.state === 'failed') return Promise.reject(new RuntimeNotReadyError(this.status()))
    if (!this.installation) {
      this.controller = new AbortController()
      this.installation = this.install(false).finally(() => { this.installation = undefined })
    }
    const running = this.installation
    if (!signal) return running
    if (signal.aborted) return Promise.reject(new RuntimeInstallError('RUNTIME_CANCELLED', 'Runtime 准备已取消'))
    return Promise.race([
      running,
      new Promise<RuntimeStatus>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new RuntimeInstallError('RUNTIME_CANCELLED', 'Runtime 准备已取消')), { once: true })
      }),
    ])
  }

  /** 显式重试：失败或升级失败后重新准备；旧环境可用时继续服务。 */
  retry(): Promise<RuntimeStatus> {
    if (this.installation) return this.installation
    this.controller = new AbortController()
    this.installation = this.install(true).finally(() => { this.installation = undefined })
    return this.installation
  }

  close(): void {
    this.controller?.abort(new RuntimeInstallError('RUNTIME_CANCELLED', 'Workbench 正在停止'))
  }

  private async install(force: boolean): Promise<RuntimeStatus> {
    let logPath = join(this.logsDir, `install-${this.timestamp()}.log`)
    const log = (line: string): void => {
      const text = `${this.now().toISOString()} ${line}`
      this.current = {
        ...this.current,
        logPath,
        diagnostics: [...this.current.diagnostics, text].slice(-MAX_DIAGNOSTICS),
      }
      try {
        mkdirSync(this.logsDir, { recursive: true })
        appendFileSync(logPath, `${text}\n`, 'utf8')
      } catch { /* 诊断日志失败不能阻断安装 */ }
    }
    try {
      await mkdir(this.root, { recursive: true })
      this.patch({ state: 'checking', phase: 'check', progress: undefined, error: undefined, errorCode: undefined, warning: undefined, retryable: false, diagnostics: [] })
      const stored = await readRuntimeState(this.stateFile)
      const previous = await this.reusable(stored, force, false)
      if (previous) return previous

      const timeout = new AbortController()
      const timer = setTimeout(() => timeout.abort(new Error('install timeout')), this.installTimeoutMs)
      timer.unref()
      const signal = anySignal([this.controller!.signal, timeout.signal])
      const release = await acquireRuntimeLock(this.lockFile, { signal, waitMs: this.lockWaitMs })
      try {
        const raced = await this.reusable(await readRuntimeState(this.stateFile), force, false)
        if (raced) return raced
        this.patch({ state: 'installing', phase: 'download', progress: 0, logPath, diagnostics: [...this.current.diagnostics] })
        log(`开始准备 Python Runtime，版本 ${this.version}（${this.platform}/${this.arch}）`)
        const result = await this.provisioner.prepare({
          version: this.version,
          pythonVersion: RUNTIME_PYTHON_VERSION,
          platform: this.platform,
          arch: this.arch,
          pythonDir: this.pythonDir,
          venvDir: this.venvDir,
          downloadsDir: this.downloadsDir,
          runtimeRoot: this.runtimeRoot,
          signal,
          onPhase: (phase, progress) => this.patch({ phase, ...(progress === undefined ? {} : { progress }) }),
          log,
        })
        const verified = await this.provisioner.verify({ executable: result.executable, runtimeRoot: this.runtimeRoot, signal })
        if (!verified.ok) throw new RuntimeInstallError('RUNTIME_HEALTH_FAILED', `Runtime 健康检查未通过：${verified.error || '未知错误'}`)
        const at = this.now().toISOString()
        const ready: RuntimeStatus = {
          state: 'ready',
          phase: 'idle',
          version: this.version,
          pythonVersion: result.pythonVersion,
          platform: this.platform,
          arch: this.arch,
          executable: result.executable,
          installedAt: at,
          lastCheckedAt: at,
          retryable: false,
          logPath,
          diagnostics: [...this.current.diagnostics],
          managed: true,
        }
        await writeRuntimeState(this.stateFile, ready)
        this.current = ready
        log(`Python Runtime 已就绪：${result.executable}`)
        return this.status()
      } finally {
        clearTimeout(timer)
        await release()
      }
    } catch (error) {
      const fallback = await this.reusable(await readRuntimeState(this.stateFile), false, true)
      const message = error instanceof Error ? error.message : String(error)
      const code = error instanceof RuntimeInstallError ? error.code : 'RUNTIME_INSTALL_FAILED'
      log(`Runtime 准备失败：${message}`)
      if (fallback) {
        const status: RuntimeStatus = { ...fallback, warning: `Runtime 升级失败，继续使用旧版本：${message}`, retryable: true, logPath, diagnostics: [...this.current.diagnostics] }
        await writeRuntimeState(this.stateFile, status).catch(() => undefined)
        this.current = status
        return this.status()
      }
      const failed: RuntimeStatus = {
        state: 'failed',
        phase: this.current.phase === 'check' ? 'check' : this.current.phase,
        version: this.version,
        platform: this.platform,
        arch: this.arch,
        error: message,
        errorCode: code,
        retryable: true,
        logPath,
        diagnostics: [...this.current.diagnostics],
        managed: true,
        lastCheckedAt: this.now().toISOString(),
      }
      await writeRuntimeState(this.stateFile, failed).catch(() => undefined)
      this.current = failed
      throw new RuntimeNotReadyError(this.status())
    }
  }

  /** 状态文件可复用且健康检查通过才算 ready；旧版本环境只作为升级失败时的回退。 */
  private async reusable(stored: StoredRuntimeState | undefined, force: boolean, allowOld: boolean): Promise<RuntimeStatus | undefined> {
    if (!stored || stored.state !== 'ready' || !stored.executable) return undefined
    if (!allowOld && stored.version !== this.version) return undefined
    if (force && stored.version === this.version && !allowOld) return undefined
    if (!existsSync(stored.executable)) return undefined
    const verified = await this.provisioner.verify({ executable: stored.executable, runtimeRoot: this.runtimeRoot })
    if (!verified.ok) return undefined
    const at = this.now().toISOString()
    const ready: RuntimeStatus = { ...stored, state: 'ready', phase: 'idle', lastCheckedAt: at, retryable: false, managed: true, diagnostics: stored.diagnostics ?? [] }
    this.current = ready
    return this.status()
  }

  private patch(patch: Partial<RuntimeStatus>): void {
    this.current = { ...this.current, ...patch, diagnostics: patch.diagnostics ?? this.current.diagnostics }
  }

  private timestamp(): string {
    return this.now().toISOString().replace(/[:.]/g, '-')
  }
}

function safeVersion(value: string): string {
  return value.trim().replace(/[^\w.-]+/g, '_') || '0.0.0'
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController()
  const abort = (signal: AbortSignal): void => controller.abort(signal.reason)
  for (const signal of signals) {
    if (signal.aborted) { abort(signal); break }
    signal.addEventListener('abort', () => abort(signal), { once: true })
  }
  return controller.signal
}
