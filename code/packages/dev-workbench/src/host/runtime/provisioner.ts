import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import type { RuntimePhase } from '../../shared/runtime.ts'
import { downloadFile, fetchText, sha256File } from './download.ts'
import { RuntimeInstallError } from './errors.ts'
import { resolveRuntimeAsset, type RuntimeManifest } from './manifest.ts'
import { runProcess } from './process.ts'

export interface ProvisionInput {
  version: string
  pythonVersion: string
  platform: NodeJS.Platform
  arch: string
  pythonDir: string
  venvDir: string
  downloadsDir: string
  runtimeRoot: string
  signal: AbortSignal
  onPhase: (phase: RuntimePhase, progress?: number) => void
  log: (line: string) => void
}

export interface ProvisionResult {
  executable: string
  pythonVersion: string
  dependencyDigest: string
}

export interface VerifyResult {
  ok: boolean
  pythonVersion?: string
  dependencyDigest?: string
  error?: string
}

export interface RuntimeProvisioner {
  prepare: (input: ProvisionInput) => Promise<ProvisionResult>
  verify: (input: { executable: string; runtimeRoot: string; signal?: AbortSignal }) => Promise<VerifyResult>
}

export interface DefaultProvisionerOptions {
  runtimeRoot: string
  manifest?: RuntimeManifest
  fetchImpl?: typeof fetch
}

/** 真实安装流程：下载 → 校验 → 解压 → venv → 依赖 → 健康检查。全部使用受管子进程。 */
export class DefaultRuntimeProvisioner implements RuntimeProvisioner {
  private readonly manifest?: RuntimeManifest
  private readonly fetchImpl?: typeof fetch

  constructor(options: DefaultProvisionerOptions) {
    this.manifest = options.manifest
    this.fetchImpl = options.fetchImpl
  }

  async prepare(input: ProvisionInput): Promise<ProvisionResult> {
    await mkdir(input.downloadsDir, { recursive: true })
    const asset = resolveRuntimeAsset(input.platform, input.arch, this.manifest)
    input.log(`Runtime 目标：${asset.name}`)
    const archive = process.env.DSH_WORKBENCH_PYTHON_ARCHIVE || join(input.downloadsDir, asset.name)
    input.onPhase('download', 0)
    if (!existsSync(archive)) {
      input.log(`下载 ${asset.url}`)
      await downloadFile(asset.url, archive, {
        signal: input.signal,
        fetchImpl: this.fetchImpl,
        onProgress: (received, total) => input.onPhase('download', total ? Math.min(99, Math.round(received / total * 100)) : undefined),
      })
    } else {
      input.log(`使用本地归档：${archive}`)
    }
    input.onPhase('verify')
    const expected = await this.expectedDigest(asset.url, archive, input)
    const actual = await sha256File(archive)
    if (expected && expected.toLowerCase() !== actual.toLowerCase()) {
      await rm(archive, { force: true })
      throw new RuntimeInstallError('RUNTIME_CHECKSUM_MISMATCH', 'Python Runtime 归档校验失败：SHA256 不匹配。', { expected, actual })
    }
    input.log(`归档 SHA256 ${actual}${expected ? '（已校验）' : '（本地归档未提供校验值）'}`)

    input.onPhase('extract')
    await this.installPython(archive, input, asset.baseInterpreter)

    input.onPhase('venv')
    const baseInterpreter = join(input.pythonDir, asset.baseInterpreter)
    await rm(input.venvDir, { recursive: true, force: true })
    await mkdir(dirname(input.venvDir), { recursive: true })
    const venv = await runProcess(baseInterpreter, ['-m', 'venv', input.venvDir], {
      signal: input.signal,
      timeoutMs: 5 * 60_000,
      onLog: input.log,
      env: { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1' },
    })
    if (venv.code !== 0) throw new RuntimeInstallError('RUNTIME_VENV_FAILED', `创建隔离虚拟环境失败（退出码 ${venv.code}）。`, { stderr: venv.stderr.slice(-4000) })

    const executable = join(input.venvDir, asset.venvInterpreter)
    input.onPhase('dependencies')
    const requirements = join(input.runtimeRoot, 'requirements.txt')
    input.log(`安装依赖：${requirements}`)
    const pip = await runProcess(executable, ['-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '--retries', '3', '--timeout', '60', '-r', requirements], {
      signal: input.signal,
      timeoutMs: 15 * 60_000,
      onLog: input.log,
    })
    if (pip.code !== 0) {
      await rm(input.venvDir, { recursive: true, force: true })
      throw new RuntimeInstallError('RUNTIME_DEPENDENCIES_FAILED', `Python 依赖安装失败（退出码 ${pip.code}）。`, { stderr: pip.stderr.slice(-4000) })
    }
    input.log(pip.stdout.trim().split(/\r?\n/).slice(-5).join('\n'))

    input.onPhase('health')
    const health = await this.health(executable, input.runtimeRoot, input.signal)
    if (!health.ok) {
      await rm(input.venvDir, { recursive: true, force: true })
      throw new RuntimeInstallError('RUNTIME_HEALTH_FAILED', `Runtime 健康检查未通过：${health.error || '依赖缺失'}`, { health })
    }
    const dependencyDigest = await this.freezeDigest(executable, input.runtimeRoot, input.signal)
    input.log(`Runtime 就绪：Python ${health.pythonVersion || input.pythonVersion}，依赖摘要 ${dependencyDigest.slice(0, 12)}`)
    return { executable, pythonVersion: health.pythonVersion || input.pythonVersion, dependencyDigest }
  }

  async verify(input: { executable: string; runtimeRoot: string; signal?: AbortSignal }): Promise<VerifyResult> {
    try {
      const info = await stat(input.executable)
      if (!info.isFile()) return { ok: false, error: '解释器路径不是文件' }
    } catch {
      return { ok: false, error: '解释器不存在' }
    }
    const health = await this.health(input.executable, input.runtimeRoot, input.signal)
    if (!health.ok) return { ok: false, error: health.error || '健康检查未通过' }
    return { ok: true, pythonVersion: health.pythonVersion, dependencyDigest: await this.freezeDigest(input.executable, input.runtimeRoot, input.signal) }
  }

  private async expectedDigest(url: string, archive: string, input: ProvisionInput): Promise<string | undefined> {
    const configured = this.manifest?.sha256 || process.env.DSH_WORKBENCH_PYTHON_SHA256
    if (configured) return configured.trim()
    if (process.env.DSH_WORKBENCH_PYTHON_ARCHIVE) return undefined
    input.log(`获取校验值 ${url}.sha256`)
    const text = await fetchText(`${url}.sha256`, { signal: input.signal, fetchImpl: this.fetchImpl })
    const value = text.trim().split(/\s+/)[0] || ''
    if (!/^[a-f0-9]{64}$/i.test(value)) throw new RuntimeInstallError('RUNTIME_CHECKSUM_MISSING', 'Python Runtime 校验文件格式无效。', { value })
    return value
  }

  private async installPython(archive: string, input: ProvisionInput, baseInterpreter: string): Promise<void> {
    const listing = await runProcess(tarCommand(), ['-tf', archive], { signal: input.signal, timeoutMs: 2 * 60_000, maxStdout: 32 * 1024 * 1024 })
    if (listing.code !== 0) throw new RuntimeInstallError('RUNTIME_EXTRACT_FAILED', `无法读取 Python Runtime 归档（退出码 ${listing.code}）。`, { stderr: listing.stderr.slice(-4000) })
    const entries = listing.stdout.split(/\r?\n/).filter(Boolean)
    if (entries.length > 300_000) throw new RuntimeInstallError('RUNTIME_EXTRACT_FAILED', 'Python Runtime 归档条目过多，拒绝解压。')
    for (const entry of entries) {
      const normalized = entry.replaceAll('\\', '/')
      if (isAbsolute(normalized) || /^[a-z]:/i.test(normalized) || normalized.split('/').includes('..')) {
        throw new RuntimeInstallError('RUNTIME_EXTRACT_FAILED', `Python Runtime 归档包含不安全路径：${entry}`)
      }
    }
    const staging = `${input.pythonDir}.tmp-${process.pid}-${Date.now()}`
    await rm(staging, { recursive: true, force: true })
    await mkdir(staging, { recursive: true })
    try {
      const extracted = await runProcess(tarCommand(), ['-xf', archive, '-C', staging], { signal: input.signal, timeoutMs: 5 * 60_000, onLog: input.log })
      if (extracted.code !== 0) throw new RuntimeInstallError('RUNTIME_EXTRACT_FAILED', `解压 Python Runtime 失败（退出码 ${extracted.code}）。`, { stderr: extracted.stderr.slice(-4000) })
      const extractedRoot = join(staging, 'python')
      if (!existsSync(join(extractedRoot, baseInterpreter))) {
        throw new RuntimeInstallError('RUNTIME_EXTRACT_FAILED', `Python Runtime 归档结构不符合预期：缺少 ${baseInterpreter}`)
      }
      await rm(input.pythonDir, { recursive: true, force: true })
      await mkdir(dirname(input.pythonDir), { recursive: true })
      await rename(extractedRoot, input.pythonDir)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }

  private async health(executable: string, runtimeRoot: string, signal?: AbortSignal): Promise<{ ok: boolean; pythonVersion?: string; error?: string }> {
    const cli = join(runtimeRoot, 'cli.py')
    if (existsSync(cli)) {
      const result = await runProcess(executable, [cli, 'health', '--workspace', runtimeRoot, '--json'], { signal, timeoutMs: 60_000 })
      if (result.code === 0) {
        try {
          const parsed = JSON.parse(result.stdout.trim()) as { ok?: boolean; pythonVersion?: string; missing?: string[] }
          return parsed.ok === true ? { ok: true, pythonVersion: parsed.pythonVersion } : { ok: false, error: parsed.missing?.join('、') || '健康检查返回失败' }
        } catch {
          return { ok: false, error: '健康检查输出不是合法 JSON' }
        }
      }
    }
    // 兼容没有 health 命令的旧 Runtime：至少验证基础依赖可导入。
    const fallback = await runProcess(executable, ['-c', 'import pytest, requests, yaml, jsonschema, openpyxl, pytest_html, allure_pytest; print("ok")'], { signal, timeoutMs: 60_000 })
    return fallback.code === 0 ? { ok: true } : { ok: false, error: fallback.stderr.slice(-2000) || `退出码 ${fallback.code}` }
  }

  private async freezeDigest(executable: string, runtimeRoot: string, signal?: AbortSignal): Promise<string> {
    const result = await runProcess(executable, ['-m', 'pip', 'freeze', '--all'], { signal, timeoutMs: 60_000 })
    const lines = result.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean).sort()
    return createHash('sha256').update(lines.join('\n')).digest('hex')
  }
}

function tarCommand(): string {
  return process.platform === 'win32' ? 'tar.exe' : 'tar'
}
