#!/usr/bin/env node
/**
 * dev 分支更新后，把最新代码打包并安装到 test Profile（端口 3094）。
 *
 * 默认流程：检查分支/工作区 → pnpm verify → pnpm pack:plugin → check-package
 *           → 停旧 3094 → dsh plugin remove/add → 启动新实例 → 核对安装 hash。
 *
 * 设计约束：
 * - 只在 dev 分支触发；work 分支、PR 分支不自动安装。
 * - 同一时间只允许一个同步进程；lock 放在 tmp/dev-sync/lock。
 * - 安装前备份 profile/package.json 与当前本地 tgz，失败时保留备份路径。
 * - 不发布 GitHub Release；GitHub 侧由 .github/workflows/plugin-release.yml 负责。
 *
 * 用法（在 code/ 下）：
 *   pnpm dev:sync             # 完整 verify + 打包 + 安装 + 重启
 *   pnpm dev:sync --skip-verify
 *   node tools/sync-test-profile.mjs --force --allow-dirty --allow-branch
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { materializeImmutableArchive, compareInstalledArchive } from './package-integrity.mjs'

const repoRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)))
const codeRoot = path.join(repoRoot, 'code')
const taskDir = path.join(repoRoot, 'tmp', 'dev-sync')
const logDir = path.join(taskDir, 'logs')
const artifactDir = path.join(taskDir, 'artifacts')
const backupDir = path.join(taskDir, 'backup')
const lockFile = path.join(taskDir, 'lock')
const stateFile = path.join(taskDir, 'state.json')
const TASK_ID = 'dev-sync'
const PROFILE = 'test'
const PORT = 3094

const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const skipVerify = flag('skip-verify')
const force = flag('force')
const allowDirty = flag('allow-dirty')
const allowBranch = flag('allow-branch')
const dryRun = flag('dry-run')
const fromHook = flag('from-hook')
const skipIfSame = !force
const bindHost = bindHostFrom(option('host', ''))

function bindHostFrom(value) {
  const host = String(value || '').trim()
  if (!host) return ''
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) fail(`--host 只接受具体 IPv4 地址：${host}`)
  if (host.startsWith('127.') || host === '0.0.0.0') fail(`--host 不接受回环或通配地址：${host}`)
  return host
}

function log(message) {
  const line = `[dev-sync] ${message}`
  console.log(line)
  try {
    fs.mkdirSync(logDir, { recursive: true })
    fs.appendFileSync(path.join(logDir, 'sync.log'), `${new Date().toISOString()} ${line}\n`)
  } catch { /* 日志失败不阻断主流程 */ }
}

function fail(message) {
  log(`FAIL ${message}`)
  const error = new Error(message)
  error.isSyncFailure = true
  throw error
}

function run(command, args, options = {}) {
  log(`$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: options.env ?? buildEnv(),
    stdio: options.stdio ?? 'inherit',
    encoding: 'utf8',
    shell: options.shell ?? false,
  })
  if (result.error) fail(`${command}: ${result.error.message}`)
  if (result.status !== 0) fail(`${command} 退出码 ${result.status}`)
  return result
}

function runPnpm(args, options = {}) {
  const pnpm = resolvePnpm()
  log(`$ pnpm ${args.join(' ')}`)
  const result = spawnSync(pnpm.command, [...pnpm.baseArgs, ...args], {
    cwd: options.cwd ?? codeRoot,
    env: options.env ?? buildEnv(),
    stdio: options.stdio ?? 'inherit',
    encoding: 'utf8',
    shell: pnpm.shell ?? false,
  })
  if (result.error) fail(`pnpm: ${result.error.message}`)
  if (result.status !== 0) fail(`pnpm ${args.join(' ')} 退出码 ${result.status}`)
  return result
}

function runDsh(args, options = {}) {
  const dsh = resolveDsh()
  log(`$ dsh ${args.join(' ')}`)
  const env = { ...buildEnv(), ...dsh.env, ...(options.env ?? {}) }
  const dshShim = ensureDshPnpmShim()
  if (dshShim) env.PATH = [dshShim, ...(env.PATH ?? '').split(path.delimiter)].join(path.delimiter)
  const result = spawnSync(dsh.command, [...dsh.baseArgs, ...args], {
    cwd: options.cwd ?? repoRoot,
    env,
    stdio: options.stdio ?? 'inherit',
    encoding: 'utf8',
    shell: false,
  })
  if (result.error) fail(`dsh: ${result.error.message}`)
  if (result.status !== 0) fail(`dsh ${args.join(' ')} 退出码 ${result.status}`)
  return result
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function exists(file) {
  try { return fs.existsSync(file) } catch { return false }
}

function findDshRuntimeFile(relativeParts) {
  const base = path.join(os.homedir(), '.dsh', 'dsh-runtimes')
  if (!exists(base)) return ''
  for (const name of fs.readdirSync(base)) {
    const candidate = path.join(base, name, ...relativeParts)
    if (exists(candidate)) return candidate
  }
  return ''
}

function resolvePnpm() {
  const env = { ...process.env }
  const direct = process.env.PNPM_BIN
  if (direct && exists(direct)) {
    if (/\.(cjs|mjs)$/.test(direct)) return { command: process.execPath, baseArgs: [direct], shell: false }
    return { command: direct, baseArgs: [], shell: false }
  }
  const execpath = process.env.npm_execpath
  if (execpath && /\.(cjs|mjs)$/.test(execpath) && exists(execpath)) {
    return { command: process.execPath, baseArgs: [execpath], shell: false }
  }
  const runtimePnpm = findDshRuntimeFile(['dependencies', 'pnpm', 'bin', 'pnpm.cjs'])
  if (runtimePnpm) return { command: process.execPath, baseArgs: [runtimePnpm], shell: false }
  const probe = spawnSync('pnpm', ['--version'], { env, encoding: 'utf8', shell: true })
  if (!probe.error && probe.status === 0) return { command: 'pnpm', baseArgs: [], shell: true }
  fail('找不到 pnpm。设置 PNPM_BIN，或先在 PATH 中加入 pnpm。')
}

function findPythonDir() {
  const configured = process.env.DSH_PYTHON
  if (configured && exists(configured)) return path.dirname(configured)
  const runtimePython = findDshRuntimeFile(['dependencies', 'python', 'python.exe'])
  if (runtimePython) return path.dirname(runtimePython)
  return ''
}

function resolveDsh() {
  const cli = process.env.DSH_CLI
  if (cli) {
    if (/\.(js|mjs|cjs)$/.test(cli)) {
      const electron = process.env.DSH_ELECTRON || 'H:/app/deepseek/DeepSeek Harness.exe'
      if (!exists(electron)) fail(`找不到 DSH Electron：${electron}；设置 DSH_ELECTRON 或 DSH_CLI。`)
      return { command: electron, baseArgs: [cli], env: { ELECTRON_RUN_AS_NODE: '1' } }
    }
    if (exists(cli)) return { command: cli, baseArgs: [], env: {} }
  }
  const electron = process.env.DSH_ELECTRON || 'H:/app/deepseek/DeepSeek Harness.exe'
  const bin = 'H:/app/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js'
  if (exists(electron)) {
    // bin.js 位于 app.asar 内，fs.existsSync 看不到；Electron 自己能从 asar 里解析。
    return { command: electron, baseArgs: [bin], env: { ELECTRON_RUN_AS_NODE: '1' } }
  }
  const probe = spawnSync('where', ['dsh'], { encoding: 'utf8', shell: true })
  if (!probe.error && probe.status === 0) {
    const first = String(probe.stdout || '').split(/\r?\n/).find(Boolean)
    if (first) return { command: first.trim(), baseArgs: [], env: {} }
  }
  fail('找不到 dsh。设置 DSH_CLI 为 dsh 可执行文件或 DSH 的 bin.js，并设置 DSH_ELECTRON。')
}

function ensurePnpmShim() {
  const pnpm = resolvePnpm()
  const cjs = pnpm.baseArgs[0] ?? ''
  if (!pnpm.command || !/\.(cjs|mjs)$/.test(cjs)) return ''
  let shimCjs = cjs
  // Windows cmd 对含中文/空格的 pnpm.cjs 路径可能解析失败；复制到 ASCII 任务目录再引用。
  if (!/^[\x00-\x7f]+$/.test(cjs)) {
    const sourceRoot = path.dirname(path.dirname(cjs))
    const targetRoot = path.join(taskDir, 'tools', 'pnpm')
    fs.mkdirSync(path.dirname(targetRoot), { recursive: true })
    if (!exists(path.join(targetRoot, 'bin', path.basename(cjs)))) {
      fs.cpSync(sourceRoot, targetRoot, { recursive: true })
    }
    shimCjs = path.join(targetRoot, 'bin', path.basename(cjs))
  }
  const shimDir = path.join(taskDir, 'bin')
  fs.mkdirSync(shimDir, { recursive: true })
  fs.writeFileSync(path.join(shimDir, 'pnpm.cmd'), `@echo off\r\nnode "${shimCjs}" %*\r\n`, 'utf8')
  fs.writeFileSync(path.join(shimDir, 'pnpm'), `#!/bin/sh\nexec node "${shimCjs}" "$@"\n`, 'utf8')
  fs.chmodSync(path.join(shimDir, 'pnpm'), 0o755)
  return shimDir
}

function ensureDshPnpmShim() {
  const cjs = findDshRuntimeFile(['dependencies', 'pnpm', 'bin', 'pnpm.cjs'])
  if (!cjs) return ''
  let shimCjs = cjs
  if (!/^[\x00-\x7f]+$/.test(cjs)) {
    const sourceRoot = path.dirname(path.dirname(cjs))
    const targetRoot = path.join(taskDir, 'tools', 'pnpm-dsh')
    fs.mkdirSync(path.dirname(targetRoot), { recursive: true })
    if (!exists(path.join(targetRoot, 'bin', path.basename(cjs)))) fs.cpSync(sourceRoot, targetRoot, { recursive: true })
    shimCjs = path.join(targetRoot, 'bin', path.basename(cjs))
  }
  const shimDir = path.join(taskDir, 'bin-dsh')
  fs.mkdirSync(shimDir, { recursive: true })
  fs.writeFileSync(path.join(shimDir, 'pnpm.cmd'), `@echo off\r\nnode "${shimCjs}" %*\r\n`, 'utf8')
  fs.writeFileSync(path.join(shimDir, 'pnpm'), `#!/bin/sh\nexec node "${shimCjs}" "$@"\n`, 'utf8')
  fs.chmodSync(path.join(shimDir, 'pnpm'), 0o755)
  return shimDir
}

function buildEnv() {
  const parts = [path.dirname(process.execPath)]
  const pythonDir = findPythonDir()
  if (pythonDir) parts.push(pythonDir)
  const shimDir = ensurePnpmShimSafe()
  if (shimDir) parts.push(shimDir)
  return { ...process.env, PATH: [...parts, process.env.PATH ?? ''].join(path.delimiter) }
}

let cachedShim = undefined
function ensurePnpmShimSafe() {
  if (cachedShim !== undefined) return cachedShim
  try { cachedShim = ensurePnpmShim() } catch { cachedShim = '' }
  return cachedShim
}

function git(args) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', shell: false })
  if (result.error || result.status !== 0) return ''
  return String(result.stdout || '').trim()
}

function acquireLock() {
  fs.mkdirSync(taskDir, { recursive: true })
  if (exists(lockFile)) {
    let previous = null
    try { previous = JSON.parse(fs.readFileSync(lockFile, 'utf8')) } catch { /* ignore */ }
    const ageMs = previous?.startedAt ? Date.now() - Date.parse(previous.startedAt) : Infinity
    let alive = false
    if (previous?.pid) {
      try { process.kill(previous.pid, 0); alive = true } catch { alive = false }
    }
    if (alive && ageMs < 60 * 60 * 1000) {
      log(`已有同步进程在运行（pid=${previous.pid}），退出。`)
      process.exit(0)
    }
    fs.rmSync(lockFile, { force: true })
  }
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2), 'utf8')
}

function releaseLock() {
  try { fs.rmSync(lockFile, { force: true }) } catch { /* ignore */ }
}

function assertBranch() {
  const branch = git(['symbolic-ref', '--short', 'HEAD'])
  if (!branch) fail('当前不在分支上，无法同步 test Profile。')
  if (branch !== 'dev' && !allowBranch) fail(`当前分支是 ${branch}，只有 dev 分支才自动同步；确需同步请加 --allow-branch。`)
  return branch
}

function assertClean() {
  const status = git(['status', '--porcelain'])
  if (status && !allowDirty) fail('工作区有未提交改动，拒绝把非 dev 提交内容装进 test Profile；确需同步请加 --allow-dirty。')
}

function installedProfile() {
  return path.join(os.homedir(), '.dsh', 'profiles', PROFILE)
}

function installedPackageRoot() {
  return path.join(installedProfile(), 'node_modules', 'dsh-dev-workbench')
}

function portListenerPid() {
  const result = spawnSync('netstat', ['-ano'], { encoding: 'utf8', shell: false })
  if (!result.error && result.status === 0) {
    const pids = []
    for (const line of String(result.stdout || '').split(/\r?\n/)) {
      if (!line.includes(`:${PORT}`) || !line.includes('LISTENING')) continue
      const pid = line.trim().split(/\s+/).pop()
      if (pid && /^\d+$/.test(pid) && !pids.includes(pid)) pids.push(pid)
    }
    if (pids.length) return pids
  }
  const script = [
    `$c = Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue`,
    'if ($c) { $c | Select-Object -ExpandProperty OwningProcess -Unique }',
  ].join('\n')
  const fallback = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', shell: false })
  if (fallback.error || fallback.status !== 0) return []
  return String(fallback.stdout || '').split(/\r?\n/).map(row => row.trim()).filter(row => /^\d+$/.test(row))
}

function processCommandLine(pid) {
  const script = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', shell: false })
  return String(result.stdout || '').trim()
}

function stopTestInstance() {
  const pids = portListenerPid()
  if (pids.length === 0) {
    log(`端口 ${PORT} 没有监听进程，跳过停止。`)
    return
  }
  for (const pid of pids) {
    const commandLine = processCommandLine(pid)
    if (!commandLine.includes(`--profile ${PROFILE}`)) {
      fail(`端口 ${PORT} 被非 test Profile 进程占用（pid=${pid}），不停止。`)
    }
    log(`停止 test Profile 实例 pid=${pid}`)
    if (dryRun) continue
    const kill = spawnSync('taskkill.exe', ['/PID', pid, '/T', '/F'], { encoding: 'utf8', shell: false })
    if (kill.error || kill.status !== 0) fail(`停止 pid=${pid} 失败：${kill.stderr || kill.stdout || ''}`)
  }
  // 等待端口释放
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline && portListenerPid().length > 0) {
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{}, 300)'], { stdio: 'ignore' })
  }
  if (portListenerPid().length > 0) fail(`端口 ${PORT} 在停止后仍被占用。`)
}

function waitForUrl(logFile, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exists(logFile)) {
      const text = fs.readFileSync(logFile, 'utf8')
      const match = text.match(/dsh web:\s+(http:\/\/[^\s]+\?token=[A-Za-z0-9_-]+)/)
      if (match) return match[1]
    }
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{}, 500)'], { stdio: 'ignore' })
  }
  return ''
}

function tokenOf(url) {
  const match = String(url || '').match(/token=([A-Za-z0-9_-]+)/)
  return match ? match[1] : ''
}

async function waitForHttp(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: 'manual' })
      if (response.ok || response.status === 303 || response.status === 302) return true
    } catch { /* retry */ }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  return false
}

function startTestInstance() {
  const dsh = resolveDsh()
  const logFile = path.join(logDir, 'test-server.log')
  const args = [...dsh.baseArgs, '--profile', PROFILE]
  if (bindHost) args.push('--host', bindHost, '--public-url', `http://${bindHost}:${PORT}`, '--trusted-host', `${bindHost}:${PORT}`)
  args.push('--port', String(PORT), '--no-open')
  fs.mkdirSync(logDir, { recursive: true })
  fs.writeFileSync(logFile, '', 'utf8')
  log(`启动 test Profile：${dsh.command} ${args.join(' ')}`)
  if (dryRun) return { logFile, url: '' }
  const fd = fs.openSync(logFile, 'a')
  const child = spawn(dsh.command, args, {
    cwd: repoRoot,
    env: { ...buildEnv(), ...dsh.env },
    detached: true,
    stdio: ['ignore', fd, fd],
  })
  child.unref()
  fs.closeSync(fd)
  const printed = waitForUrl(logFile)
  if (!printed) fail(`test Profile 启动后 90 秒内没有打印访问地址；查看 ${logFile}`)
  const token = tokenOf(printed)
  const url = bindHost && token ? `http://${bindHost}:${PORT}/?token=${token}` : printed
  return { logFile, url }
}

function backupProfile() {
  fs.mkdirSync(backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const profileDir = installedProfile()
  const packageJson = path.join(profileDir, 'package.json')
  if (exists(packageJson)) {
    const target = path.join(backupDir, `package-${stamp}.json`)
    fs.copyFileSync(packageJson, target)
    log(`已备份 profile 包清单：${target}`)
  }
  try {
    const profilePackage = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
    const spec = String(profilePackage.dependencies?.['dsh-dev-workbench'] ?? '')
    const file = spec.startsWith('file:') ? path.resolve(profileDir, spec.slice('file:'.length)) : ''
    if (file && exists(file)) {
      const target = path.join(backupDir, `dsh-dev-workbench-${stamp}.tgz`)
      fs.copyFileSync(file, target)
      log(`已备份当前本地包：${target}`)
    }
  } catch { /* package.json 不存在时只备份实际存在的部分 */ }
}

async function main() {
  acquireLock()
  try {
    if (dryRun) log('dry-run：只打印将执行的步骤，不写 Profile。')
    const branch = assertBranch()
    assertClean()
    if (!skipVerify) runPnpm(['verify'])
    else log('按 --skip-verify 跳过 verify。')
    // Preserve a previously installed mutable archive before pack overwrites its conventional path.
    backupProfile()
    fs.mkdirSync(artifactDir, { recursive: true })
    runPnpm(['pack:plugin'], { env: { ...buildEnv(), DSH_TASK_ID: TASK_ID } })
    run(process.execPath, ['tools/check-package.mjs'], { cwd: codeRoot, env: { ...buildEnv(), DSH_TASK_ID: TASK_ID } })
    const packedArchive = path.join(artifactDir, 'dsh-dev-workbench.tgz')
    if (!exists(packedArchive)) fail(`打包后找不到 ${packedArchive}`)
    const { packagePath, packageHash } = materializeImmutableArchive(packedArchive, artifactDir)
    const installedRoot = installedPackageRoot()
    log(`新包：${packagePath} SHA256 ${packageHash}`)
    if (skipIfSame && exists(installedRoot)) {
      const listeners = portListenerPid()
      if (listeners.length > 0 && listeners.every(pid => processCommandLine(pid).includes(`--profile ${PROFILE}`))) {
        const currentIntegrity = compareInstalledArchive(packagePath, installedRoot)
        if (currentIntegrity.mismatches.length === 0) {
          log(`当前构建全部 ${currentIntegrity.fileCount} 个已打包文件一致，test Profile 已运行，跳过安装。`)
          return
        }
        log(`已安装内容有 ${currentIntegrity.mismatches.length} 处不一致，必须更新。`)
      }
    }
    if (dryRun) {
      log('dry-run：已完成打包与检查，跳过停止/安装/启动。')
      return
    }
    stopTestInstance()
    runDsh(['plugin', '--profile', PROFILE, 'remove', 'dsh-dev-workbench'], { env: { ...buildEnv() } })
    runDsh(['plugin', '--profile', PROFILE, 'add', packagePath], { env: { ...buildEnv() } })
    const installedIntegrity = compareInstalledArchive(packagePath, installedRoot)
    if (installedIntegrity.mismatches.length > 0) fail(`安装后 ${installedIntegrity.mismatches.length}/${installedIntegrity.fileCount} 个文件不一致：${installedIntegrity.mismatches.slice(0, 10).join(', ')}`)
    const installedHash = sha256(path.join(installedRoot, 'lib', 'host.js'))
    log(`安装后 ${installedIntegrity.fileCount} 个文件 SHA256 与当前不可变候选包一致。`)
    const { logFile, url } = startTestInstance()
    const health = await waitForHttp(url)
    if (!health) fail(`新实例启动但 HTTP 探测失败：${url}`)
    const state = {
      branch,
      commit: git(['rev-parse', 'HEAD']),
      packagePath,
      packageHash,
      installedHostHash: installedHash,
      installedFileCount: installedIntegrity.fileCount,
      profile: PROFILE,
      port: PORT,
      host: bindHost || '127.0.0.1',
      url,
      logFile,
      syncedAt: new Date().toISOString(),
    }
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8')
    log(`完成：${url}`)
    log(`状态：${stateFile}`)
  } finally {
    releaseLock()
  }
}


main().catch(error => {
  if (error?.isSyncFailure) {
    log(`同步失败：${error.message}`)
    log('旧 Profile 备份仍在 tmp/dev-sync/backup/；修复后重跑 pnpm dev:sync。')
  } else {
    log(`未预期错误：${error?.stack ?? error}`)
  }
  if (fromHook) process.exit(0)
  process.exit(1)
})
