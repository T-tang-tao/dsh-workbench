#!/usr/bin/env node
/**
 * 干净环境安装验收：
 * 1) 用临时 HOME/DSH_HOME 创建 Profile，安装插件包；
 * 2) 启动 DSH Web，确认入口可访问；
 * 3) 等待 Workbench 自动准备托管 Python Runtime 并变为 ready；
 * 4) 重装并可选验证旧包升级、回退和再次升级；
 * 5) 卸载插件，确认 Profile 仍可启动、用户 project/ 数据保留。
 *
 * 用法：node tools/install-smoke.mjs [--tgz <path>] [--previous <path>] [--skip-runtime] [--keep]
 */
import { defaultHostVersion, preparePackages, runInstallCycle, seedProtectedAssets } from './install-cycle.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DSH_VERSION = process.env.DSH_INSTALL_SMOKE_VERSION || defaultHostVersion
const PNPM_VERSION = '10.18.3'

const argv = process.argv.slice(2)
const option = (name, fallback) => {
  const index = argv.indexOf(name)
  if (index < 0) return fallback
  if (!argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error(name + ' 缺少参数')
  return argv[index + 1]
}
const flag = name => argv.includes(name)
const runtimeTimeout = Number(option('--runtime-timeout', '900000'))
const keep = flag('--keep')
const skipRuntime = flag('--skip-runtime')

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const work = join(repoRoot, 'tmp', 'install-smoke', stamp)
const home = join(work, 'home')
const dshHome = join(home, '.dsh')
const userData = join(home, '.dsh', 'dsh-workbench', 'project')
const runtimeState = join(home, '.dsh', 'dsh-workbench', 'runtime', 'state.json')
const dshInstall = join(work, 'dsh-cli')
const env = {
  ...process.env,
  DSH_HOME: dshHome,
  HOME: home,
  USERPROFILE: home,
  DSH_WORKBENCH_RUNTIME_ROOT: join(home, '.dsh', 'dsh-workbench', 'runtime'),
  CI: '1',
}

let step = 'bootstrap'
let activeWeb
const outputs = []
const log = (message) => {
  const line = `[install-smoke] ${message}`
  outputs.push(line)
  console.log(line)
}

function command(name) {
  if (process.platform !== 'win32') return name
  return name === 'npm' ? 'npm.cmd' : name === 'npx' ? 'npx.cmd' : name === 'pnpm' ? 'pnpm.cmd' : name
}

function run(name, args, options = {}) {
  return new Promise((resolveRun, reject) => {
    const executable = command(name)
    const child = spawn(executable, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env ?? env,
      windowsHide: true,
      shell: process.platform === 'win32' && /\.cmd$/i.test(executable),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, options.timeout ?? 300_000)
    timer.unref()
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-4 * 1024 * 1024) })
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4 * 1024 * 1024) })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => {
      clearTimeout(timer)
      if (timedOut) reject(new Error(`${name} ${args.join(' ')} 超时`))
      else resolveRun({ code, stdout, stderr })
    })
  })
}

function killTree(child) {
  if (!child || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else {
    try { process.kill(-child.pid, 'SIGTERM') } catch { try { child.kill('SIGTERM') } catch { /* ignore */ } }
    setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch { /* ignore */ } }, 2000).unref()
  }
}

async function stopWeb(child) {
  if (!child || child.exitCode !== null) return
  const exited = new Promise(resolveExit => child.once('exit', resolveExit))
  killTree(child)
  await Promise.race([exited, new Promise(resolveWait => setTimeout(resolveWait, 8000).unref())])
  if (child.exitCode === null && child.signalCode === null) throw new Error('临时 Web 进程未退出，停止切换插件')
  if (activeWeb === child) activeWeb = undefined
}

async function installTooling() {
  log(`安装 DSH CLI ${DSH_VERSION} 与 pnpm ${PNPM_VERSION}`)
  const result = await run('npm', ['install', '--prefix', dshInstall, '--no-audit', '--no-fund', `@deepseek-ai/dsh@${DSH_VERSION}`, `pnpm@${PNPM_VERSION}`], { timeout: 300_000, env: process.env })
  if (result.code !== 0) throw new Error(`DSH CLI 安装失败：${result.stderr.slice(-2000)}`)
  const dshBin = join(dshInstall, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  const pnpmBin = join(dshInstall, 'node_modules', '.bin', process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
  if (!existsSync(dshBin)) throw new Error(`DSH CLI 入口不存在：${dshBin}`)
  if (!existsSync(pnpmBin)) throw new Error(`pnpm 入口不存在：${pnpmBin}`)
  return { dshBin }
}

function prependPath(directory) {
  // Windows 环境对象里键名通常是 Path；必须复用原键名，否则会新增一个只有局部 bin 的 PATH。
  const key = Object.keys(env).find(item => item.toLowerCase() === 'path') || 'PATH'
  env[key] = `${directory}${process.platform === 'win32' ? ';' : ':'}${env[key] ?? ''}`
}

async function ensurePnpm() {
  // npm 把 pnpm 的 bin shim 放在临时安装目录的 .bin 下；直接前置 PATH，避免跨平台脚本转义问题。
  prependPath(join(dshInstall, 'node_modules', '.bin'))
  const probe = await run(command('pnpm'), ['--version'], { timeout: 120_000 })
  if (probe.code !== 0) throw new Error(`pnpm 不可用：${probe.stderr.slice(-1000)}`)
}

function dsh(bin, args, timeout = 300_000) {
  return run(process.execPath, [bin, ...args], { timeout })
}

async function dumpConfig(bin) {
  const result = await dsh(bin, ['--profile', 'smoke', '--dump-config'], 180_000)
  if (result.code !== 0) throw new Error(`读取 Profile 失败：${result.stderr.slice(-2000)}`)
  return result.stdout
}

async function installPlugin(bin, tgz) {
  const result = await dsh(bin, ['plugin', '--profile', 'smoke', 'add', tgz], 600_000)
  if (result.code !== 0) throw new Error(`安装插件失败：${result.stderr.slice(-4000)}`)
}

async function removePlugin(bin) {
  const result = await dsh(bin, ['plugin', '--profile', 'smoke', 'remove', 'dsh-dev-workbench'], 600_000)
  if (result.code !== 0) throw new Error(`卸载插件失败：${result.stderr.slice(-4000)}`)
}

async function startWeb(bin) {
  const child = spawn(process.execPath, [bin, '--profile', 'smoke', '--port', '0', '--no-open', '--host', '127.0.0.1'], {
    cwd: work,
    env,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  activeWeb = child
  let output = ''
  const onData = chunk => { output = (output + chunk.toString()).slice(-2 * 1024 * 1024) }
  child.stdout?.on('data', onData)
  child.stderr?.on('data', onData)
  const url = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => { clearInterval(poll); reject(new Error('DSH Web 启动超时')) }, 180_000)
    timer.unref()
    const poll = setInterval(() => {
      const match = output.match(/dsh web: (http:\/\/[^\s]+)/)
      if (match) { clearInterval(poll); clearTimeout(timer); resolveUrl(match[1]) }
      else if (child.exitCode !== null) { clearInterval(poll); clearTimeout(timer); reject(new Error(`DSH Web 提前退出：${output.slice(-2000)}`)) }
    }, 200)
  })
  // DSH 用 launch token 换 HttpOnly cookie 后 303 回首页；Node fetch 不带 cookie jar，需手动携带。
  const handshake = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'manual' })
  const cookie = handshake.headers.getSetCookie?.()[0]?.split(';')[0]
  if (handshake.status !== 303 || !cookie) throw new Error(`DSH Web 认证失败：HTTP ${handshake.status}`)
  const response = await fetch(new URL('./', url), { signal: AbortSignal.timeout(60_000), headers: { cookie } })
  const body = await response.text()
  if (!response.ok) throw new Error(`DSH Web 返回 HTTP ${response.status}`)
  if (body.length < 500) throw new Error(`DSH Web 页面内容异常：${body.length} 字节`)
  log(`DSH Web 可访问（HTTP ${response.status}，${body.length} 字节）`)
  return { child, url }
}

async function waitRuntime(timeout) {
  if (skipRuntime) return { skipped: true }
  const deadline = Date.now() + timeout
  let lastPhase = ''
  while (Date.now() < deadline) {
    if (existsSync(runtimeState)) {
      let state
      try { state = JSON.parse(await readFile(runtimeState, 'utf8')) } catch { state = undefined }
      if (state?.phase && state.phase !== lastPhase) {
        lastPhase = state.phase
        log(`Runtime ${state.state} / ${state.phase}${typeof state.progress === 'number' ? ` ${state.progress}%` : ''}`)
      }
      if (state?.state === 'ready' && state.executable && existsSync(state.executable)) {
        log(`Runtime ready：Python ${state.pythonVersion || '?'}，${state.executable}`)
        return state
      }
      if (state?.state === 'failed') {
        const logPath = state.logPath
        const tail = logPath && existsSync(logPath) ? (await readFile(logPath, 'utf8')).slice(-4000) : ''
        throw new Error(`Runtime 准备失败 [${state.errorCode || '?'}] ${state.error || ''}\n${tail}`)
      }
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 3000))
  }
  throw new Error(`等待 Runtime 就绪超时（${timeout}ms）`)
}

async function assertPluginInstalled(bin, expected) {
  const config = await dumpConfig(bin)
  const found = config.includes('dsh-dev-workbench')
  if (expected && !found) throw new Error('Profile 中未找到 dsh-dev-workbench')
  if (!expected && found) throw new Error('卸载后 Profile 仍包含 dsh-dev-workbench')
  return config
}

async function locatePackage() {
  const given = option('--tgz')
  if (given) return resolve(given)
  const artifacts = join(repoRoot, 'tmp', 'dev-workbench', 'artifacts')
  if (!existsSync(artifacts)) throw new Error('未找到插件包；先执行 pnpm pack:plugin 或传入 --tgz')
  const files = (await readdir(artifacts)).filter(name => name.endsWith('.tgz'))
  if (!files.length) throw new Error('未找到插件包；先执行 pnpm pack:plugin 或传入 --tgz')
  const entries = await Promise.all(files.map(async name => ({ name, mtime: (await stat(join(artifacts, name))).mtimeMs })))
  entries.sort((left, right) => right.mtime - left.mtime)
  return join(artifacts, entries[0].name)
}

async function main() {
  await mkdir(home, { recursive: true })
  await mkdir(userData, { recursive: true })
  const template = join(repoRoot, 'code', 'packages', 'dev-workbench', 'templates', 'projects', '_template')
  const checkData = await seedProtectedAssets(userData, {
    'DEV_WORKSPACE.yaml': 'schema_version: 2\nprojects:\n  sample:\n    path: sample\n    enabled: true\n',
    'sample/TEST_PROJECT.yaml': await readFile(join(template, 'TEST_PROJECT.yaml')),
    'sample/docs/功能模块/requirements.yaml': await readFile(join(template, 'docs', '功能模块', 'requirements.yaml')),
    'sample/docs/SMOKE.md': '# Protected example project\n',
    'sample/reports/SMOKE.json': '{"result":"historical-smoke-fixture"}\n',
  })
  const tgz = await locatePackage()
  const plan = preparePackages(tgz, option('--previous'), join(work, 'archives'), DSH_VERSION)
  log(`插件包：${tgz}`)
  const { dshBin: bin } = await installTooling()
  await ensurePnpm()

  step = 'create-profile'
  log('创建临时 Profile')
  const created = await dsh(bin, ['--profile', 'smoke', '--from-default-profile', 'web', '--dump-config'], 180_000)
  if (created.code !== 0) throw new Error('创建临时 Profile 失败')
  await assertPluginInstalled(bin, false)
  const results = await runInstallCycle(plan, {
    installedRoot: join(dshHome, 'profiles', 'smoke', 'node_modules', 'dsh-dev-workbench'),
    begin(name) { step = name; log(name) },
    async install(archive) {
      await installPlugin(bin, archive)
      await assertPluginInstalled(bin, true)
    },
    async remove() {
      await removePlugin(bin)
      await assertPluginInstalled(bin, false)
    },
    async bootAndStop(installed) {
      const web = await startWeb(bin)
      try { if (installed) await waitRuntime(runtimeTimeout) }
      finally { await stopWeb(web.child) }
    },
    checkData,
  })
  console.log(JSON.stringify({ ok: true, tgz, work, hostVersion: DSH_VERSION, results, runtimeSkipped: skipRuntime }, null, 2))
}

try {
  await main()
} catch (error) {
  console.error(`\n[install-smoke] FAILED at ${step}: ${error instanceof Error ? error.message : String(error)}\n`)
  console.error(outputs.join('\n'))
  process.exitCode = 1
} finally {
  await stopWeb(activeWeb)
  if (!keep && !process.exitCode) await rm(work, { recursive: true, force: true })
  else if (process.exitCode) console.error(`[install-smoke] 现场保留：${work}`)
}
