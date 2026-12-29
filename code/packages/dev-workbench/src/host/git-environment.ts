/**
 * 本机 Git / GitHub CLI 环境检测与代理配置。
 *
 * 页面只读本机事实，不代装 gh、不管理代理软件、不接收或回显凭据：
 * - git、gh 的版本与路径；单项失败只影响该项；
 * - Windows 系统代理（注册表）与 git 实际生效的代理来源（按 git 优先级）；
 * - gh 登录态：账号、host、protocol、scopes，token 只保留掩码；
 * - 已登录时列出账号可访问的 GitHub 项目；未登录不发起列表请求；
 * - 代理写入前读旧值、写入后回读校验，失败返回结构化错误；
 * - 登录与代理写入追加本地操作记录（凭据不入记录）。
 */
import { execFile, spawn } from 'node:child_process'
import { isGithubGraphqlEof } from './github-repos.ts'
import type { GitEnvAccount, GitEnvLogin, GitEnvLoginState, GitEnvProxy, GitEnvProxyRequest, GitEnvProxyResult, GitEnvProxySource, GitEnvRepository, GitEnvRepositoryList, GitEnvSnapshot, GitEnvSystemProxy, GitEnvToolInfo } from '../shared/api.ts'

export interface CommandResult {
  code: number
  stdout: string
  stderr: string
}

export type GitEnvRunner = (command: string, args: string[], timeoutMs?: number) => Promise<CommandResult>

export interface LoginHandle {
  onExit(callback: (code: number, output: string) => void): void
  kill(): void
}

export type GitEnvLoginSpawner = () => LoginHandle

export interface GitEnvOperationRecord {
  at: string
  action: string
  key: string
  scope: string
  before: string
  after: string
  result: string
  message: string
}

export type GitEnvRecorder = (record: GitEnvOperationRecord) => void

export const DEFAULT_PROXY_KEY = 'http.https://github.com.proxy'
export const PROXY_KEYS = ['http.https://github.com.proxy', 'http.proxy'] as const
export const ITEM_TIMEOUT_MS = 5_000
export const CHECK_BUDGET_MS = 15_000
export const CACHE_MS = 60_000
export const LOGIN_TIMEOUT_MS = 5 * 60_000

const INSTALL_HINT = 'GitHub CLI 未安装或不在 PATH：请手动安装（winget install --id GitHub.cli），安装后重开工作台。'

function now(): string { return new Date().toISOString() }

function summary(text: string, limit = 400): string {
  const clean = String(text || '').replace(/\r/g, '').trim()
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean
}

/** 凭据只保留掩码：gh token 与 URL 里的 user:password 都不原样出现。 */
export function maskToken(text: string): string {
  return String(text || '')
    .replace(/\b(gh[opsu]_[A-Za-z0-9]{6,})\b/g, match => `${match.slice(0, 3)}****`)
    .replace(/(\/\/[^/\s:@]+):[^@\s]+@/g, '$1:****@')
}

function firstLine(text: string): string {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).find(Boolean) || ''
}

function hasCommandMissing(text: string): boolean {
  return /ENOENT|not recognized|not found|找不到|无法识别/i.test(text)
}

function proxyUrlOf(raw: string): string {
  const text = String(raw || '').trim()
  if (!text) return ''
  // ProxyServer 允许 http=host:port;https=host:port;ftp=host:port 的写法。
  if (!text.includes('=')) return text
  const entries = text.split(';').map(item => item.trim()).filter(Boolean)
  const pick = (scheme: string): string => {
    const entry = entries.find(item => item.toLowerCase().startsWith(`${scheme}=`))
    return entry ? entry.slice(entry.indexOf('=') + 1).trim() : ''
  }
  return pick('https') || pick('http') || entries[0]?.slice(entries[0].indexOf('=') + 1).trim() || ''
}

export function parseProxyEnabled(stdout: string): boolean {
  const match = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/i.exec(stdout)
  return !!match && Number.parseInt(match[1]!, 16) !== 0
}

export function parseProxyServer(stdout: string): string {
  const match = /ProxyServer\s+REG_(?:SZ|EXPAND_SZ)\s+([^\r\n]+)/i.exec(stdout)
  return match ? proxyUrlOf(match[1]!.trim()) : ''
}

export function parseProxyOverride(stdout: string): string {
  const match = /ProxyOverride\s+REG_(?:SZ|EXPAND_SZ)\s+([^\r\n]*)/i.exec(stdout)
  const value = match ? match[1]!.trim() : ''
  return value.startsWith('(') ? '' : value
}

/** 让系统代理地址可直接用于 git 配置；已有协议原样返回。 */
export function normalizeProxyServer(raw: string): string {
  const value = proxyUrlOf(raw)
  if (!value) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value
  return `http://${value}`
}

export function buildProxyCommand(key: string, value: string): string {
  if (!value) return ''
  return `git config --global ${key} ${value}`
}

/** 只有系统代理可读且已开启、git 又没有任何来源时才算不一致。 */
export function proxyMismatch(systemProxy: GitEnvSystemProxy, gitProxy: GitEnvProxy): boolean {
  return systemProxy.supported && systemProxy.enabled && !gitProxy.effective
}

export function validateProxyValue(value: string): boolean {
  const text = String(value || '').trim()
  if (!text) return false
  if (/[\s"';`]/.test(text)) return false
  return /^(?:https?|socks5h?):\/\/[^\s/]+(?::\d+)?\/?$/i.test(text)
}

/**
 * 按 git 实际优先级取生效代理：http.<url>.proxy > http.proxy > HTTPS_PROXY > ALL_PROXY。
 * 被覆盖的来源仍保留，页面单独标注。
 */
export function resolveGitProxy(input: {
  urlScoped?: { value: string; origin?: string }
  global?: { value: string; origin?: string }
  envHttps?: string
  envAll?: string
  noProxy?: string
}): GitEnvProxy {
  const candidates: GitEnvProxySource[] = [
    { key: 'http.https://github.com.proxy', value: maskToken(input.urlScoped?.value || ''), origin: input.urlScoped?.origin || '', selected: false },
    { key: 'http.proxy', value: maskToken(input.global?.value || ''), origin: input.global?.origin || '', selected: false },
    { key: 'HTTPS_PROXY', value: maskToken(input.envHttps || ''), origin: 'environment', selected: false },
    { key: 'ALL_PROXY', value: maskToken(input.envAll || ''), origin: 'environment', selected: false },
  ].filter(item => !!item.value)
  const effective = candidates.find(item => !!item.value)
  if (effective) effective.selected = true
  return {
    effective: effective?.value || '',
    source: effective?.key || '',
    sources: candidates,
    noProxy: input.noProxy || '',
    error: '',
  }
}

function scopesOf(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(item => String(item).trim()).filter(Boolean)
  if (typeof raw !== 'string') return []
  return raw.split(/[,\s]+/).map(item => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
}

/** gh auth status --json hosts 的解析；兼容 scopes 为字符串或数组。 */
export function parseGhAuthJson(stdout: string): GitEnvLogin {
  let parsed: unknown
  try { parsed = JSON.parse(stdout || '{}') } catch { throw new Error('gh 登录状态无法解析') }
  const hosts = (parsed as { hosts?: Record<string, unknown> }).hosts
  const accounts: GitEnvAccount[] = []
  if (hosts && typeof hosts === 'object') {
    for (const [host, value] of Object.entries(hosts)) {
      for (const item of Array.isArray(value) ? value : []) {
        if (!item || typeof item !== 'object') continue
        const row = item as Record<string, unknown>
        if (typeof row.state === 'string' && row.state !== 'success') continue
        const login = String(row.login || row.account || '').trim()
        if (!login) continue
        accounts.push({
          host: String(row.host || host),
          account: login,
          protocol: String(row.protocol || ''),
          scopes: scopesOf(row.scopes),
          tokenMasked: '****',
          active: row.active === true,
        })
      }
    }
  }
  return { installed: true, loggedIn: accounts.length > 0, accounts, error: '' }
}

/** gh 旧版本的文本输出；任何形似 token 的片段只保留掩码。 */
export function parseGhAuthText(stdout: string): GitEnvLogin {
  const lines = String(stdout || '').split(/\r?\n/)
  const accounts: GitEnvAccount[] = []
  let current: GitEnvAccount | undefined
  for (const raw of lines) {
    const line = raw.trim().replace(/^[✓✔x×*]\s*/i, '')
    const logged = /Logged in to (\S+) account (\S+)/i.exec(line)
    if (logged) {
      current = { host: logged[1]!, account: logged[2]!, protocol: '', scopes: [], tokenMasked: '****', active: false }
      accounts.push(current)
      continue
    }
    if (!current) continue
    const active = /Active account:\s*(true|false)/i.exec(line)
    if (active) { current.active = active[1]!.toLowerCase() === 'true'; continue }
    const protocol = /Git operations protocol:\s*(\S+)/i.exec(line)
    if (protocol) { current.protocol = protocol[1]!; continue }
    const scopes = /Token scopes:\s*(.+)$/i.exec(line)
    if (scopes) { current.scopes = scopesOf(scopes[1]); continue }
    const token = /Token:\s*(\S+)/i.exec(line)
    if (token) current.tokenMasked = maskToken(token[1]!)
  }
  if (!accounts.length && /not logged in/i.test(stdout)) {
    return { installed: true, loggedIn: false, accounts: [], error: '' }
  }
  return { installed: true, loggedIn: accounts.length > 0, accounts, error: accounts.length ? '' : summary(stdout, 200) }
}

/** gh repo list --json nameWithOwner,isPrivate,defaultBranchRef,updatedAt 的解析。 */
export function parseGitEnvRepositories(stdout: string): GitEnvRepository[] {
  let parsed: unknown
  try { parsed = JSON.parse(stdout || '[]') } catch { throw new Error('gh 返回的仓库列表无法解析，请确认 gh 版本支持 --json 输出') }
  if (!Array.isArray(parsed)) throw new Error('gh 返回的仓库列表不是数组')
  const repositories: GitEnvRepository[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const name = String(row.nameWithOwner || '').trim()
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name)) continue
    const ref = row.defaultBranchRef as { name?: unknown } | null | undefined
    repositories.push({
      nameWithOwner: name,
      owner: name.split('/')[0]!,
      isPrivate: row.isPrivate === true,
      defaultBranch: String(ref?.name || ''),
      updatedAt: String(row.updatedAt || ''),
    })
  }
  return repositories.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

/** 单项命令超时不阻塞整页：超时即返回该单项的降级值。 */
function budget<T>(task: Promise<T>, fallback: T, ms = CHECK_BUDGET_MS): Promise<T> {
  return new Promise<T>(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms)
    timer.unref?.()
    task.then(value => { clearTimeout(timer); resolve(value) }).catch(() => { clearTimeout(timer); resolve(fallback) })
  })
}

function defaultRunner(command: string, args: string[], timeoutMs = ITEM_TIMEOUT_MS): Promise<CommandResult> {
  return new Promise(resolve => {
    execFile(command, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      const raw = error as (Error & { code?: number | string }) | null
      resolve({
        code: raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      })
    })
  })
}

function killTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).on('error', () => {}) } catch { /* 进程已退出 */ }
    return
  }
  try { process.kill(pid, 'SIGKILL') } catch { /* 进程已退出 */ }
}

function defaultLoginSpawner(): LoginHandle {
  // 交互式 gh auth login 需要在宿主进程存活期间等待浏览器授权。
  const child = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], { windowsHide: true })
  const chunks: string[] = []
  const collect = (chunk: Buffer): void => { if (chunks.join('').length < 8_192) chunks.push(chunk.toString('utf8')) }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  return {
    onExit(callback) {
      child.once('error', () => callback(1, chunks.join('')))
      child.once('exit', code => callback(code ?? 1, chunks.join('')))
    },
    kill() { killTree(child.pid) },
  }
}

interface LoginProcess {
  handle: LoginHandle
  state: GitEnvLoginState
  timer: ReturnType<typeof setTimeout>
}

const EMPTY_TOOL: GitEnvToolInfo = { installed: false, version: '', path: '', error: '' }

export class GitEnvironmentService {
  private cached?: GitEnvSnapshot
  private cachedAt = 0
  private loginProcess?: LoginProcess
  private lastLogin: GitEnvLoginState = { status: 'idle', message: '', startedAt: '' }

  constructor(
    private readonly run: GitEnvRunner = defaultRunner,
    private readonly spawnLogin: GitEnvLoginSpawner = defaultLoginSpawner,
    private readonly record: GitEnvRecorder = () => {},
  ) {}

  dispose(): void {
    this.cancelLogin('工作台停止，登录等待已取消')
    this.cached = undefined
    this.cachedAt = 0
  }

  async check(refresh = false): Promise<GitEnvSnapshot> {
    const startedAt = Date.now()
    if (!refresh && this.cached && startedAt - this.cachedAt < CACHE_MS) return this.cached
    const toolFallback = { ...EMPTY_TOOL, error: '检测超时' }
    const [git, gh, systemProxy, gitProxy, auth] = await Promise.all([
      budget(this.toolInfo('git', ['--version']), toolFallback),
      budget(this.toolInfo('gh', ['--version']), toolFallback),
      budget(this.systemProxy(), { supported: true, enabled: false, server: '', bypass: '', error: '检测超时' }),
      budget(this.gitProxy(), { effective: '', source: '', sources: [], noProxy: '', error: '检测超时' }),
      budget(this.authStatus(), { installed: true, loggedIn: false, accounts: [], error: '检测超时' }),
    ])
    const login: GitEnvLogin = gh.installed
      ? auth
      : { installed: false, loggedIn: false, accounts: [], error: gh.error || INSTALL_HINT }
    const mismatch = proxyMismatch(systemProxy, gitProxy)
    const proxyCommand = mismatch ? buildProxyCommand(DEFAULT_PROXY_KEY, normalizeProxyServer(systemProxy.server)) : ''
    const snapshot: GitEnvSnapshot = {
      checkedAt: now(),
      durationMs: Date.now() - startedAt,
      platform: process.platform,
      git,
      gh,
      systemProxy,
      gitProxy,
      login,
      mismatch,
      proxyCommand,
    }
    this.cached = snapshot
    this.cachedAt = startedAt
    return snapshot
  }

  async login(action: 'start' | 'status' | 'cancel'): Promise<GitEnvLoginState> {
    if (action === 'cancel') {
      this.cancelLogin('已取消登录等待')
      return this.lastLogin
    }
    if (action === 'status') {
      return this.loginProcess?.state ?? this.lastLogin
    }
    if (this.loginProcess?.state.status === 'waiting') return this.loginProcess.state
    const tool = await this.toolInfo('gh', ['--version'])
    if (!tool.installed) {
      const state: GitEnvLoginState = { status: 'failed', message: tool.error || INSTALL_HINT, startedAt: now() }
      this.lastLogin = state
      this.record({ at: state.startedAt, action: 'gh-login', key: '', scope: '', before: '', after: '', result: state.status, message: state.message })
      return state
    }
    let handle: LoginHandle
    try { handle = this.spawnLogin() } catch (error) {
      const state: GitEnvLoginState = { status: 'failed', message: `无法启动 gh 登录：${maskToken(summary((error as Error).message, 200))}`, startedAt: now() }
      this.lastLogin = state
      this.record({ at: state.startedAt, action: 'gh-login', key: '', scope: '', before: '', after: '', result: state.status, message: state.message })
      return state
    }
    const state: GitEnvLoginState = { status: 'waiting', message: '等待浏览器授权：完成授权后本页会自动刷新', startedAt: now() }
    const timer = setTimeout(() => { this.cancelLogin('登录等待超过 5 分钟，请重试') }, LOGIN_TIMEOUT_MS)
    timer.unref?.()
    const entry: LoginProcess = { handle, state, timer }
    this.loginProcess = entry
    handle.onExit((code, output) => {
      if (this.loginProcess !== entry) return
      clearTimeout(timer)
      this.loginProcess = undefined
      const detail = maskToken(summary(output, 300))
      const next: GitEnvLoginState = code === 0
        ? { status: 'logged-in', message: '授权完成，已登录 GitHub', startedAt: state.startedAt }
        : { status: 'failed', message: detail ? `登录未完成：${detail}` : '登录未完成：授权被取消或被拒绝', startedAt: state.startedAt }
      this.lastLogin = next
      this.record({ at: now(), action: 'gh-login', key: '', scope: '', before: '', after: '', result: next.status, message: next.message })
    })
    this.record({ at: state.startedAt, action: 'gh-login', key: '', scope: '', before: '', after: '', result: 'waiting', message: state.message })
    return state
  }

  async repositories(limit = 100): Promise<GitEnvRepositoryList> {
    const auth = await this.authStatus()
    if (!auth.loggedIn) {
      return { loggedIn: false, repositories: [], error: auth.error || '未登录' }
    }
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit) || 100))
    const args = ['repo', 'list', '--limit', String(bounded), '--json', 'nameWithOwner,isPrivate,defaultBranchRef,updatedAt']
    let listed = await this.run('gh', args, 30_000)
    // Retry only the observed transient EOF, once, using the same configuration.
    if (listed.code !== 0 && isGithubGraphqlEof(listed.stderr)) listed = await this.run('gh', args, 10_000)
    if (listed.code !== 0) {
      return { loggedIn: true, repositories: [], error: this.commandError('gh', listed) }
    }
    try {
      return { loggedIn: true, repositories: parseGitEnvRepositories(listed.stdout), error: '' }
    } catch (error) {
      return { loggedIn: true, repositories: [], error: maskToken((error as Error).message) }
    }
  }

  async proxy(request: GitEnvProxyRequest): Promise<GitEnvProxyResult> {
    const key = request.key || DEFAULT_PROXY_KEY
    const scope = request.scope === 'system' ? 'system' : 'global'
    const action = request.action === 'clear' ? 'clear' : 'set'
    const fail = (errorCode: string, message: string): GitEnvProxyResult => ({ ok: false, key, scope, before: '', after: '', verified: false, errorCode, message, output: '' })
    if (!PROXY_KEYS.includes(key as (typeof PROXY_KEYS)[number])) return fail('GIT_PROXY_INVALID', '只支持 http.https://github.com.proxy 或 http.proxy 两个配置键')
    if (scope === 'system') return fail('GIT_PROXY_INVALID', '首版只支持 global 作用域；system 需要管理员权限，请手动执行页面给出的命令')
    const value = action === 'clear' ? '' : String(request.value || '').trim()
    if (action === 'set' && !validateProxyValue(value)) return fail('GIT_PROXY_INVALID', '代理地址格式不正确：只支持 http/https/socks5 地址，例如 http://127.0.0.1:7897')
    const flag = '--global'
    const read = async (): Promise<string> => {
      const result = await this.run('git', ['config', flag, '--get', key], ITEM_TIMEOUT_MS)
      return result.code === 0 ? maskToken(result.stdout.trim()) : ''
    }
    const before = await read()
    if (action === 'clear' && !before) {
      const message = '当前没有该配置键，无需清除'
      this.record({ at: now(), action: 'git-proxy-clear', key, scope, before: '', after: '', result: 'noop', message })
      return { ok: true, key, scope, before: '', after: '', verified: true, errorCode: '', message, output: '' }
    }
    const written = action === 'set'
      ? await this.run('git', ['config', flag, key, value], 10_000)
      : await this.run('git', ['config', flag, '--unset-all', key], 10_000)
    const after = await read()
    const output = maskToken(summary(written.stderr || written.stdout))
    if (written.code !== 0) {
      const locked = /\.lock|could not lock|unable to lock/i.test(written.stderr)
      const message = locked
        ? 'git 配置被文件锁占用：请稍后重试，不要同时运行其它 git 写操作'
        : `git 配置写入失败：${output || `退出码 ${written.code}`}`
      this.record({ at: now(), action: action === 'set' ? 'git-proxy-set' : 'git-proxy-clear', key, scope, before, after, result: 'failed', message })
      return { ok: false, key, scope, before, after, verified: false, errorCode: 'GIT_PROXY_WRITE_FAILED', message, output }
    }
    const verified = action === 'clear' ? after === '' : after === value
    const message = verified
      ? (action === 'clear' ? '已清除该配置键，并回读确认' : '已写入并回读确认')
      : `写入后回读不一致：当前值为 ${after || '（空）'}`
    this.record({ at: now(), action: action === 'set' ? 'git-proxy-set' : 'git-proxy-clear', key, scope, before, after, result: verified ? 'verified' : 'mismatch', message })
    return {
      ok: verified,
      key,
      scope,
      before,
      after,
      verified,
      errorCode: verified ? '' : 'GIT_PROXY_VERIFY_FAILED',
      message,
      output,
    }
  }

  private cancelLogin(message: string): void {
    const entry = this.loginProcess
    this.lastLogin = { status: 'idle', message, startedAt: entry?.state.startedAt || now() }
    if (!entry) return
    this.loginProcess = undefined
    clearTimeout(entry.timer)
    entry.handle.kill()
    this.record({ at: now(), action: 'gh-login', key: '', scope: '', before: '', after: '', result: 'idle', message })
  }

  private commandError(command: string, result: CommandResult): string {
    const detail = maskToken(summary(result.stderr || result.stdout, 300))
    if (hasCommandMissing(detail)) return command === 'gh' ? INSTALL_HINT : `${command} 未安装或不在 PATH`
    if (command === 'gh' && /auth|login|logged|401|403/i.test(detail)) return `gh 未登录或无权限：${detail}`
    return `${command} 执行失败：${detail || `退出码 ${result.code}`}`
  }

  private async toolInfo(command: string, versionArgs: string[]): Promise<GitEnvToolInfo> {
    const version = await this.run(command, versionArgs, ITEM_TIMEOUT_MS)
    const installed = version.code === 0 && !!version.stdout.trim()
    if (!installed) {
      return { installed: false, version: '', path: '', error: this.commandError(command, version) }
    }
    const locate = await this.run(process.platform === 'win32' ? 'where' : 'which', [command], ITEM_TIMEOUT_MS)
    const path = locate.code === 0 ? firstLine(locate.stdout) : ''
    return { installed: true, version: firstLine(version.stdout), path, error: '' }
  }

  private async systemProxy(): Promise<GitEnvSystemProxy> {
    if (process.platform !== 'win32') {
      return { supported: false, enabled: false, server: '', bypass: '', error: '仅 Windows 支持读取系统代理；请用 git config 或 HTTPS_PROXY 核对' }
    }
    const base = ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v']
    const [enabled, server, bypass] = await Promise.all([
      this.run('reg', [...base, 'ProxyEnable'], ITEM_TIMEOUT_MS),
      this.run('reg', [...base, 'ProxyServer'], ITEM_TIMEOUT_MS),
      this.run('reg', [...base, 'ProxyOverride'], ITEM_TIMEOUT_MS),
    ])
    if (enabled.code !== 0) {
      return { supported: true, enabled: false, server: '', bypass: '', error: `系统代理不可读：${maskToken(summary(enabled.stderr || enabled.stdout, 200)) || `退出码 ${enabled.code}`}` }
    }
    const on = parseProxyEnabled(enabled.stdout)
    const address = server.code === 0 ? parseProxyServer(server.stdout) : ''
    return {
      supported: true,
      enabled: on,
      server: address,
      bypass: bypass.code === 0 ? parseProxyOverride(bypass.stdout) : '',
      error: on && !address ? '系统代理已开启但代理地址不可读' : '',
    }
  }

  private async readConfigOrigin(key: string): Promise<{ value: string; origin: string } | undefined> {
    const result = await this.run('git', ['config', '--show-origin', '--get', key], ITEM_TIMEOUT_MS)
    if (result.code !== 0 || !result.stdout.trim()) return undefined
    const line = result.stdout.split(/\r?\n/).map(item => item.trim()).find(Boolean) || ''
    const separator = line.indexOf('\t')
    if (separator < 0) return { value: line, origin: '' }
    return { value: line.slice(separator + 1).trim(), origin: line.slice(0, separator).trim() }
  }

  private async gitProxy(): Promise<GitEnvProxy> {
    try {
      const [urlScoped, global] = await Promise.all([
        this.readConfigOrigin('http.https://github.com.proxy'),
        this.readConfigOrigin('http.proxy'),
      ])
      return resolveGitProxy({
        urlScoped,
        global,
        envHttps: process.env.HTTPS_PROXY || process.env.https_proxy || '',
        envAll: process.env.ALL_PROXY || process.env.all_proxy || '',
        noProxy: process.env.NO_PROXY || process.env.no_proxy || '',
      })
    } catch (error) {
      return { effective: '', source: '', sources: [], noProxy: '', error: maskToken(summary((error as Error).message, 200)) }
    }
  }

  private async authStatus(): Promise<GitEnvLogin> {
    const json = await this.run('gh', ['auth', 'status', '--json', 'hosts'], 8_000)
    if (json.code === 0 && json.stdout.trim()) {
      try { return parseGhAuthJson(json.stdout) } catch { /* 旧版本或输出异常时回退文本 */ }
    }
    const text = await this.run('gh', ['auth', 'status'], 8_000)
    const combined = `${text.stdout}\n${text.stderr}`.trim()
    if (/not logged in/i.test(combined)) return { installed: true, loggedIn: false, accounts: [], error: '' }
    const parsed = parseGhAuthText(combined)
    if (parsed.accounts.length) return parsed
    if (hasCommandMissing(combined)) return { installed: false, loggedIn: false, accounts: [], error: this.commandError('gh', text) }
    return { installed: true, loggedIn: false, accounts: [], error: parsed.error || this.commandError('gh', text) }
  }
}
