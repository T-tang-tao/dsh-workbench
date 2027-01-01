import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, GitBranch, RefreshCw, Settings2, Terminal, X } from 'lucide-react'
import type { GitEnvLoginState, GitEnvProxyResult, GitEnvRepositoryList, GitEnvSnapshot } from '../../shared/api.js'
import { errorText, value } from '../api.js'
import { Badge, Card, Empty, Field, Loading, dialogKeys, formatTime, useDialogFocus, type ModuleProps } from '../ui.js'

const PROXY_KEY = 'http.https://github.com.proxy'
const INSTALL_COMMAND = 'winget install --id GitHub.cli'
const INSTALL_URL = 'https://cli.github.com/'

function defaultProxyValue(raw: string): string {
  const text = (raw || '').trim()
  if (!text) return 'http://127.0.0.1:7897'
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`
}

function toolTone(installed: boolean): 'green' | 'red' { return installed ? 'green' : 'red' }

function loginTone(status: string): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'logged-in') return 'green'
  if (status === 'waiting') return 'amber'
  if (status === 'failed') return 'red'
  return 'gray'
}

/** 状态行：系统代理、git 生效代理与来源。 */
function ProxyCard({ snapshot, onSet, onClear, onCopy, copied }: {
  snapshot: GitEnvSnapshot
  onSet: () => void
  onClear: () => void
  onCopy: (text: string) => void
  copied: boolean
}) {
  const system = snapshot.systemProxy
  const proxy = snapshot.gitProxy
  return <Card
    title="代理"
    icon={<Settings2 size={16} />}
    description="系统代理只被浏览器等 WinINET 程序读取；git 使用自己的配置或环境变量。"
    hint="系统代理开启但 git 没有代理来源时，克隆与拉取可能非常慢。页面只读检测，写入前需要二次确认。"
    actions={<>
      <button disabled={!snapshot.git.installed} onClick={onSet}>配置 github.com 代理</button>
      <button disabled={!snapshot.git.installed} onClick={onClear}>清除代理</button>
    </>}
  >
    <div className="twb-table-scroll twb-git-table twb-git-proxy-table"><table>
      <thead><tr><th>来源</th><th>状态</th><th>取值</th><th>说明</th></tr></thead>
      <tbody>
        <tr>
          <td><strong>Windows 系统代理</strong></td>
          <td>{system.supported
            ? <Badge tone={system.error ? 'amber' : system.enabled ? 'blue' : 'gray'}>{system.error ? '不可读' : system.enabled ? '已开启' : '未开启'}</Badge>
            : <Badge tone="amber">不可读</Badge>}</td>
          <td>{system.server ? <code>{system.server}</code> : <span className="twb-muted">—</span>}</td>
          <td>{system.error || (system.bypass ? `bypass：${system.bypass}` : '仅影响读取系统代理的程序')}</td>
        </tr>
        <tr>
          <td><strong>git 生效代理</strong></td>
          <td><Badge tone={proxy.effective ? 'green' : proxy.error ? 'red' : 'gray'}>{proxy.error ? '不可用' : proxy.effective ? '已配置' : '无'}</Badge></td>
          <td>{proxy.effective ? <code>{proxy.effective}</code> : <span className="twb-muted">无任何代理来源</span>}</td>
          <td>{proxy.error || (proxy.source ? `生效来源：${proxy.source}` : 'git 将直连远端')}</td>
        </tr>
      </tbody>
    </table></div>
    {proxy.sources.length > 0 && <div className="twb-inline-actions">
      {proxy.sources.map(item => <Badge key={`${item.key}:${item.origin}`} tone={item.selected ? 'green' : 'gray'}>
        {item.key} · {item.value}{item.selected ? ' · 生效' : ' · 被覆盖'}{item.origin ? `（${item.origin}）` : ''}
      </Badge>)}
    </div>}
    {snapshot.mismatch && <div className="twb-alert" role="alert">
      <strong>系统代理已开启，但 git 未使用系统代理</strong>
      <p>克隆和拉取会直连 GitHub，可能很慢或停在零字节。确认后可写入 github.com 作用域的代理配置。</p>
      {snapshot.proxyCommand && <div className="twb-inline-actions">
        <code>{snapshot.proxyCommand}</code>
        <button onClick={() => onCopy(snapshot.proxyCommand)}><Copy size={14} />{copied ? '已复制' : '复制命令'}</button>
      </div>}
    </div>}
    {!snapshot.mismatch && system.enabled && proxy.effective && <p className="twb-muted">系统代理与 git 代理同时存在；以「git 生效代理」为准，被覆盖来源仅作排查参考。</p>}
  </Card>
}

function LoginCard({ snapshot, login, onLogin, onCancel, onRetry }: {
  snapshot: GitEnvSnapshot
  login?: GitEnvLoginState
  onLogin: () => void
  onCancel: () => void
  onRetry: () => void
}) {
  const status = login?.status ?? (snapshot.login.loggedIn ? 'logged-in' : 'idle')
  return <Card
    title={<>GitHub 登录 <Badge tone={loginTone(status)}>{status === 'waiting' ? '等待授权' : status === 'logged-in' || snapshot.login.loggedIn ? '已登录' : status === 'failed' ? '未完成' : '未登录'}</Badge></>}
    icon={<GitBranch size={16} />}
    description="登录态沿用本机 gh 凭据；页面不接收、不回显、不落盘 token。"
    actions={snapshot.gh.installed && !snapshot.login.loggedIn && status !== 'waiting'
      ? <button className="twb-primary" onClick={onLogin}>登录 GitHub</button>
      : undefined}
  >
    {!snapshot.gh.installed && <div className="twb-asset-warnings">
      <strong>gh 未安装</strong>
      <p>请手动安装 GitHub CLI，安装后重新打开本页。工作台不会自动安装。</p>
      <div className="twb-inline-actions"><code>{INSTALL_COMMAND}</code><a href={INSTALL_URL} target="_blank" rel="noreferrer">下载页面</a></div>
    </div>}
    {login?.status === 'waiting' && <div className="twb-asset-warnings">
      <strong>等待浏览器授权</strong>
      <p>{login.message}</p>
      <div className="twb-inline-actions"><button onClick={onCancel}>取消登录</button></div>
    </div>}
    {login?.status === 'failed' && <div className="twb-alert" role="alert">
      <strong>登录未完成</strong>
      <p>{login.message}</p>
      <div className="twb-inline-actions"><button onClick={onRetry}>重试登录</button></div>
    </div>}
    {snapshot.login.loggedIn && <div className="twb-table-scroll twb-git-table"><table>
      <thead><tr><th>账号</th><th>host</th><th>protocol</th><th>scopes</th><th>token</th></tr></thead>
      <tbody>{snapshot.login.accounts.map(account => <tr key={`${account.host}:${account.account}`}>
        <td><strong>{account.account}</strong>{account.active ? <Badge tone="green">当前账号</Badge> : null}</td>
        <td>{account.host || '—'}</td>
        <td>{account.protocol || '—'}</td>
        <td>{account.scopes.length ? account.scopes.join('、') : <span className="twb-muted">未返回</span>}</td>
        <td><code>{account.tokenMasked || '****'}</code></td>
      </tr>)}</tbody>
    </table></div>}
    {!snapshot.gh.installed || snapshot.login.loggedIn ? null : snapshot.login.error
      ? <div className="twb-asset-warnings" role="alert"><strong>登录状态不可用</strong><p>{snapshot.login.error}</p></div>
      : <p className="twb-muted">还未登录 GitHub。点击「登录 GitHub」后会在浏览器完成授权。</p>}
  </Card>
}

export function RepositoriesCard({ snapshot, repositories, loading, onRefresh }: {
  snapshot: GitEnvSnapshot
  repositories?: GitEnvRepositoryList
  loading: boolean
  onRefresh: () => void
}) {
  if (!snapshot.login.loggedIn) return <Card title="账号项目" icon={<Terminal size={16} />} description="已登录后列出该账号可访问的 GitHub 项目。">
    <Empty title="未登录">登录 GitHub 后才会请求项目列表；未登录时不会发起列表请求。</Empty>
  </Card>
  return <Card
    title={<>账号项目 {repositories && !loading && !repositories.error && repositories.loggedIn ? <Badge tone="blue">{repositories.repositories.length}</Badge> : null}</>}
    icon={<Terminal size={16} />}
    description="只读取本机 gh 登录账号可访问的项目，按更新时间倒序。"
    actions={<button disabled={loading} onClick={onRefresh}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />{loading ? '读取中…' : '刷新项目'}</button>}
  >
    {!loading && repositories?.error && <div className="twb-alert" role="alert">
      <strong>项目列表读取失败</strong>
      <p>{repositories.error}</p>
      <div className="twb-inline-actions"><button onClick={onRefresh}>重试</button></div>
    </div>}
    {loading && <Loading label="正在读取账号项目…" />}
    {!loading && repositories && !repositories.error && !repositories.repositories.length && <Empty title="该账号没有可访问项目">当前登录账号没有可见的 GitHub 项目。</Empty>}
    {!loading && repositories && !repositories.error && repositories.repositories.length > 0 && <div className="twb-table-scroll twb-git-table"><table>
      <thead><tr><th>项目</th><th>owner</th><th>可见性</th><th>默认分支</th><th>更新时间</th></tr></thead>
      <tbody>{repositories.repositories.map(repository => <tr key={repository.nameWithOwner}>
        <td><strong>{repository.nameWithOwner}</strong></td>
        <td>{repository.owner}</td>
        <td><Badge tone={repository.isPrivate ? 'amber' : 'blue'}>{repository.isPrivate ? '私有' : '公开'}</Badge></td>
        <td>{repository.defaultBranch || <span className="twb-muted">未设置</span>}</td>
        <td>{formatTime(repository.updatedAt)}</td>
      </tr>)}</tbody>
    </table></div>}
  </Card>
}

function ProxyDialog({ mode, before, initial, busy, result, onClose, onSubmit }: {
  mode: 'set' | 'clear'
  before: string
  initial: string
  busy: boolean
  result?: GitEnvProxyResult
  onClose: () => void
  onSubmit: (value: string) => void
}) {
  const [text, setText] = useState(initial)
  const dialog = useDialogFocus<HTMLDivElement>()
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={dialog} className="twb-project-dialog" role="dialog" aria-modal="true" aria-label={mode === 'set' ? '配置 git 代理' : '清除 git 代理'} onKeyDown={dialogKeys(dialog, onClose)}>
      <div className="twb-project-heading"><div><h2><Settings2 size={18} />{mode === 'set' ? '配置 git 代理' : '清除 git 代理'}</h2><p>只修改本机 git 配置，不写仓库、不改系统代理。</p></div><button aria-label="关闭代理确认" onClick={onClose}><X size={17} /></button></div>
      <div className="twb-card-body">
        <Field title="配置键"><code>{PROXY_KEY}</code></Field>
        <Field title="作用域"><code>global（~/.gitconfig）</code></Field>
        <Field title="改动前"><code>{before || '（无）'}</code></Field>
        <Field title="改动后">{mode === 'set'
          ? <input aria-label="git 代理地址" value={text} placeholder="http://127.0.0.1:7897" onChange={event => setText(event.target.value)} />
          : <code>（清除该键）</code>}</Field>
        {result && <div className={result.ok ? 'twb-asset-warnings' : 'twb-alert'} role={result.ok ? undefined : 'alert'}>
          <strong>{result.ok ? '已写入并回读一致' : '代理配置未完成'}</strong>
          <p>{result.message}</p>
          {result.output && <pre>{result.output}</pre>}
        </div>}
      </div>
      <div className="twb-project-actions">
        <button onClick={onClose}>{result ? '关闭' : '取消'}</button>
        {!result && <button className="twb-primary" disabled={busy || (mode === 'set' && !text.trim())} onClick={() => onSubmit(text.trim())}>
          {busy ? '写入中…' : mode === 'set' ? '确认写入' : '确认清除'}
        </button>}
      </div>
    </div>
  </div>
}

/** 工作空间顶部导航 · Git 管理：本机 git/gh、代理差异、gh 登录与账号项目。 */
export function GitEnvironment({ store }: ModuleProps) {
  const api = store.api
  const [snapshot, setSnapshot] = useState<GitEnvSnapshot>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [login, setLogin] = useState<GitEnvLoginState>()
  const [repositories, setRepositories] = useState<GitEnvRepositoryList>()
  const [reposLoading, setReposLoading] = useState(false)
  const [dialog, setDialog] = useState<'set' | 'clear' | ''>('')
  const [dialogValue, setDialogValue] = useState('')
  const [writing, setWriting] = useState(false)
  const [writeResult, setWriteResult] = useState<GitEnvProxyResult>()
  const [copied, setCopied] = useState(false)
  const alive = useRef(true)

  const loadRepositories = useCallback(async () => {
    setReposLoading(true)
    try {
      const result = await value(api.gitEnvRepositories({ limit: 100 }))
      if (alive.current) setRepositories(result)
    } catch (failure) {
      if (alive.current) setRepositories({ loggedIn: true, repositories: [], error: errorText(failure) })
    } finally {
      if (alive.current) setReposLoading(false)
    }
  }, [api])

  const runCheck = useCallback(async (refresh: boolean) => {
    setLoading(true); setError('')
    try {
      const result = await value(api.gitEnvCheck(refresh))
      if (!alive.current) return
      setSnapshot(result)
      if (result.login.loggedIn) void loadRepositories()
      else setRepositories(undefined)
    } catch (failure) {
      if (alive.current) setError(errorText(failure))
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [api, loadRepositories])

  useEffect(() => {
    alive.current = true
    void runCheck(false)
    return () => { alive.current = false }
  }, [runCheck])

  // 登录授权在浏览器完成，页面只在等待期间轮询宿主；成功或失败后立即停止。
  useEffect(() => {
    if (login?.status !== 'waiting') return
    let cancelled = false
    let reading = false
    const timer = window.setInterval(() => {
      if (reading || document.visibilityState !== 'visible') return
      reading = true
      void value(api.gitEnvLogin('status')).then(state => {
        if (cancelled) return
        setLogin(state)
        if (state.status === 'logged-in') { window.clearInterval(timer); void runCheck(true) }
        if (state.status === 'idle' || state.status === 'failed') window.clearInterval(timer)
      }).catch(() => { /* 轮询失败不改变页面，下一轮继续 */ }).finally(() => { reading = false })
    }, 2500)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [login?.status, api, runCheck])

  const startLogin = async (): Promise<void> => {
    setError('')
    try { setLogin(await value(api.gitEnvLogin('start'))) } catch (failure) { store.fail(errorText(failure)) }
  }
  const cancelLogin = async (): Promise<void> => {
    try { setLogin(await value(api.gitEnvLogin('cancel'))) } catch (failure) { store.fail(errorText(failure)) }
  }
  const copyCommand = async (text: string): Promise<void> => {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 2000); store.notify('已复制代理命令。') }
    catch { store.fail('复制失败：请手动选择命令复制。') }
  }
  const openDialog = (mode: 'set' | 'clear'): void => {
    setWriteResult(undefined)
    setDialogValue(mode === 'set' ? defaultProxyValue(snapshot?.systemProxy.server || snapshot?.gitProxy.effective || '') : '')
    setDialog(mode)
  }
  const submitProxy = async (text: string): Promise<void> => {
    if (!dialog) return
    setWriting(true)
    try {
      const result = await value(api.gitEnvProxy({ action: dialog === 'clear' ? 'clear' : 'set', key: PROXY_KEY, scope: 'global', value: dialog === 'clear' ? '' : text }))
      setWriteResult(result)
      if (result.ok) { void runCheck(true) }
    } catch (failure) {
      setWriteResult({ ok: false, key: PROXY_KEY, scope: 'global', before: '', after: '', verified: false, errorCode: 'GIT_PROXY_FAILED', message: errorText(failure), output: '' })
    } finally { setWriting(false) }
  }

  if (loading && !snapshot) return <Loading label="正在检测本机 Git 与 GitHub 环境…" />
  if (!snapshot) return <Card title="Git 管理" icon={<Terminal size={16} />}>
    <div className="twb-alert" role="alert"><strong>检测未完成</strong><p>{error || '无法读取本机环境。'}</p></div>
    <div className="twb-inline-actions"><button onClick={() => { void runCheck(true) }}><RefreshCw size={14} />重新检测</button></div>
  </Card>

  const beforeValue = snapshot.gitProxy.sources.find(item => item.key === PROXY_KEY)?.value || ''

  return <>
    <div className="twb-git-health" aria-label="Git 诊断摘要">
      <div><strong>本机工具</strong><p>{!snapshot.git.installed ? '未检测到 Git，先检查安装和路径。' : !snapshot.gh.installed ? 'Git 可用，GitHub CLI 未安装。' : 'Git 和 GitHub CLI 均可用。'}</p></div>
      <div><strong>网络与代理</strong><p>{snapshot.gitProxy.error ? '读取失败，请检查 Git 代理设置。' : snapshot.gitProxy.effective ? '已配置代理，连通性需单独验证。' : '未配置代理，Git 将直连。'}</p><small>全局代理更改会影响其他仓库。</small></div>
      <div><strong>GitHub 账号</strong><p>{snapshot.login.loggedIn ? '已登录，可查看账号项目。' : '未登录，远程账号功能不可用。'}</p><small>登录不会修改 Git 代理。</small></div>
    </div>
    <Card
      title="环境总览"
      icon={<Terminal size={16} />}
      description="检查本机 git 与 GitHub CLI 是否可用；单项失败只影响该项。"
      hint="版本与路径来自本机命令，不读取项目配置。"
      actions={<button disabled={loading} onClick={() => { void runCheck(true) }}><RefreshCw size={14} className={loading ? 'twb-spin' : ''} />{loading ? '检测中…' : '重新检测'}</button>}
    >
      <div className="twb-table-scroll twb-git-table"><table>
        <thead><tr><th>工具</th><th>状态</th><th>版本</th><th>路径</th></tr></thead>
        <tbody>
          <tr>
            <td><strong>git</strong></td>
            <td><Badge tone={toolTone(snapshot.git.installed)}>{snapshot.git.installed ? '可用' : '不可用'}</Badge></td>
            <td>{snapshot.git.version || <span className="twb-muted">—</span>}</td>
            <td>{snapshot.git.path ? <code>{snapshot.git.path}</code> : <span className="twb-muted">{snapshot.git.error || '未找到'}</span>}</td>
          </tr>
          <tr>
            <td><strong>gh</strong></td>
            <td><Badge tone={toolTone(snapshot.gh.installed)}>{snapshot.gh.installed ? '可用' : '未安装'}</Badge></td>
            <td>{snapshot.gh.version || <span className="twb-muted">—</span>}</td>
            <td>{snapshot.gh.path ? <code>{snapshot.gh.path}</code> : <span className="twb-muted">{snapshot.gh.error || '未找到'}</span>}</td>
          </tr>
        </tbody>
      </table></div>
      {!snapshot.gh.installed && <div className="twb-asset-warnings">
        <strong>gh 未安装：需要手动安装</strong>
        <p>工作台不会自动安装。安装后重新打开本页，其余检测项仍可正常使用。</p>
        <div className="twb-inline-actions"><code>{INSTALL_COMMAND}</code><a href={INSTALL_URL} target="_blank" rel="noreferrer">GitHub CLI 下载页面</a></div>
      </div>}
      <p className="twb-muted">检查时间 {formatTime(snapshot.checkedAt)} · 耗时 {snapshot.durationMs} ms · 平台 {snapshot.platform}</p>
    </Card>

    <ProxyCard snapshot={snapshot} onSet={() => openDialog('set')} onClear={() => openDialog('clear')} onCopy={text => { void copyCommand(text) }} copied={copied} />
    <LoginCard snapshot={snapshot} login={login} onLogin={() => { void startLogin() }} onCancel={() => { void cancelLogin() }} onRetry={() => { void startLogin() }} />
    <RepositoriesCard snapshot={snapshot} repositories={repositories} loading={reposLoading} onRefresh={() => { void loadRepositories() }} />

    {error && <div className="twb-alert" role="alert"><strong>检测未完成</strong><span>{error}</span></div>}
    {dialog && <ProxyDialog
      mode={dialog}
      before={beforeValue}
      initial={dialogValue}
      busy={writing}
      result={writeResult}
      onClose={() => { setDialog(''); setWriteResult(undefined) }}
      onSubmit={text => { void submitProxy(text) }}
    />}
    {snapshot.mismatch && <p className="twb-muted">页面不会自动修改系统代理；写入只针对 git 的 github.com 作用域配置。</p>}
  </>;
}
