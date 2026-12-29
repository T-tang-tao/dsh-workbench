import { describe, expect, it } from 'vitest'
import {
  GitEnvironmentService, buildProxyCommand, maskToken, normalizeProxyServer, parseGhAuthJson, parseGhAuthText,
  parseGitEnvRepositories, parseProxyEnabled, parseProxyOverride, parseProxyServer, proxyMismatch,
  resolveGitProxy, validateProxyValue,
} from '../../src/host/git-environment.ts'
import type { CommandResult, GitEnvOperationRecord, GitEnvProxy, GitEnvRunner, GitEnvSystemProxy, LoginHandle } from '../../src/host/git-environment.ts'

const ok = (stdout = ''): CommandResult => ({ code: 0, stdout, stderr: '' })
const fail = (stderr = '', code = 1): CommandResult => ({ code, stdout: '', stderr })

function runner(map: Array<[match: string, result: CommandResult]>): GitEnvRunner {
  return async (command, args) => {
    const key = `${command} ${args.join(' ')}`
    for (const [match, result] of map) if (key.includes(match)) return result
    return fail('ENOENT')
  }
}

const systemProxy = (enabled: boolean, supported = true): GitEnvSystemProxy => ({ supported, enabled, server: '', bypass: '', error: '' })
const gitProxy = (effective: string): GitEnvProxy => ({ effective, source: effective ? 'http.proxy' : '', sources: [], noProxy: '', error: '' })

const noLogin = (): LoginHandle => ({ onExit() {}, kill() {} })

describe('git environment parsing', () => {
  it('parses Windows registry proxy values', () => {
    expect(parseProxyEnabled('    ProxyEnable    REG_DWORD    0x1')).toBe(true)
    expect(parseProxyEnabled('    ProxyEnable    REG_DWORD    0x0')).toBe(false)
    expect(parseProxyServer('    ProxyServer    REG_SZ    127.0.0.1:7897')).toBe('127.0.0.1:7897')
    expect(parseProxyServer('    ProxyServer    REG_SZ    http=127.0.0.1:1;https=127.0.0.1:2')).toBe('127.0.0.1:2')
    expect(parseProxyOverride('    ProxyOverride    REG_SZ    <local>;*.corp.example')).toBe('<local>;*.corp.example')
    expect(parseProxyOverride('    ProxyOverride    REG_SZ    (值未设置)')).toBe('')
  })

  it('normalizes proxy server for git config', () => {
    expect(normalizeProxyServer('127.0.0.1:7897')).toBe('http://127.0.0.1:7897')
    expect(normalizeProxyServer('socks5://127.0.0.1:7897')).toBe('socks5://127.0.0.1:7897')
    expect(normalizeProxyServer('http=1.1.1.1:1;https=2.2.2.2:2')).toBe('http://2.2.2.2:2')
  })

  it('applies git proxy precedence and marks overridden sources', () => {
    const resolved = resolveGitProxy({
      urlScoped: { value: 'http://127.0.0.1:7897', origin: 'file:C:/Users/me/.gitconfig' },
      global: { value: 'http://10.0.0.1:8080', origin: 'file:C:/ProgramData/Git/config' },
      envHttps: 'http://env:1',
      envAll: 'http://all:2',
    })
    expect(resolved.effective).toBe('http://127.0.0.1:7897')
    expect(resolved.source).toBe('http.https://github.com.proxy')
    expect(resolved.sources.map(item => [item.key, item.selected])).toEqual([
      ['http.https://github.com.proxy', true],
      ['http.proxy', false],
      ['HTTPS_PROXY', false],
      ['ALL_PROXY', false],
    ])
    expect(resolveGitProxy({ envAll: 'http://all:2' }).source).toBe('ALL_PROXY')
    expect(resolveGitProxy({}).effective).toBe('')
  })

  it('masks tokens and proxy credentials', () => {
    expect(maskToken('Token: gho_abcdef123456')).toBe('Token: gho****')
    expect(maskToken('http://user:secret@127.0.0.1:7897')).toBe('http://user:****@127.0.0.1:7897')
  })

  it('builds a copyable github.com scoped command', () => {
    expect(buildProxyCommand('http.https://github.com.proxy', 'http://127.0.0.1:7897'))
      .toBe('git config --global http.https://github.com.proxy http://127.0.0.1:7897')
    expect(buildProxyCommand('http.proxy', '')).toBe('')
  })

  it('validates proxy values without accepting command-like text', () => {
    expect(validateProxyValue('http://127.0.0.1:7897')).toBe(true)
    expect(validateProxyValue('socks5h://127.0.0.1:1080')).toBe(true)
    expect(validateProxyValue('127.0.0.1:7897')).toBe(false)
    expect(validateProxyValue('http://127.0.0.1:7897; rm -rf /')).toBe(false)
  })

  it('flags mismatch only when the system proxy is readable, enabled and git has no source', () => {
    expect(proxyMismatch(systemProxy(true), gitProxy(''))).toBe(true)
    expect(proxyMismatch(systemProxy(false), gitProxy(''))).toBe(false)
    expect(proxyMismatch(systemProxy(true), gitProxy('http://127.0.0.1:7897'))).toBe(false)
    expect(proxyMismatch(systemProxy(true, false), gitProxy(''))).toBe(false)
  })
})

describe('gh auth parsing', () => {
  it('reads hosts json and keeps only a masked token', () => {
    const parsed = parseGhAuthJson(JSON.stringify({
      hosts: {
        'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'T-tang-tao', protocol: 'https', scopes: 'gist, read:org', tokenSource: 'keyring' }],
      },
    }))
    expect(parsed.loggedIn).toBe(true)
    expect(parsed.accounts[0]).toMatchObject({ host: 'github.com', account: 'T-tang-tao', protocol: 'https', tokenMasked: '****', active: true })
    expect(parsed.accounts[0]!.scopes).toEqual(['gist', 'read:org'])
  })

  it('falls back to the text output and masks the printed token', () => {
    const parsed = parseGhAuthText([
      'github.com',
      '  ✓ Logged in to github.com account T-tang-tao (keyring)',
      '  - Active account: true',
      '  - Git operations protocol: https',
      '  - Token: gho_abcdef123456',
      "  - Token scopes: 'gist', 'read:org'",
    ].join('\n'))
    expect(parsed.loggedIn).toBe(true)
    expect(parsed.accounts[0]).toMatchObject({ account: 'T-tang-tao', protocol: 'https', tokenMasked: 'gho****', active: true })
    expect(parsed.accounts[0]!.scopes).toEqual(['gist', 'read:org'])
  })

  it('treats the not-logged-in message as a normal state, not an error', () => {
    const parsed = parseGhAuthText('You are not logged into any GitHub hosts. Run gh auth login to authenticate.')
    expect(parsed.loggedIn).toBe(false)
    expect(parsed.error).toBe('')
  })

  it('rejects malformed json loudly', () => {
    expect(() => parseGhAuthJson('not-json')).toThrow('无法解析')
  })
})

describe('gh repository parsing', () => {
  it('reads name, owner, visibility and default branch, sorted by updatedAt desc', () => {
    const repositories = parseGitEnvRepositories(JSON.stringify([
      { nameWithOwner: 'acme/b', isPrivate: true, defaultBranchRef: { name: 'main' }, updatedAt: '2026-01-01T00:00:00Z' },
      { nameWithOwner: 'acme/a', isPrivate: false, defaultBranchRef: null, updatedAt: '2026-02-01T00:00:00Z' },
    ]))
    expect(repositories.map(item => item.nameWithOwner)).toEqual(['acme/a', 'acme/b'])
    expect(repositories[0]).toMatchObject({ owner: 'acme', isPrivate: false, defaultBranch: '' })
    expect(repositories[1]).toMatchObject({ owner: 'acme', isPrivate: true, defaultBranch: 'main' })
  })

  it('does not silently turn bad json into an empty list', () => {
    expect(() => parseGitEnvRepositories('not-json')).toThrow('无法解析')
  })
})

describe('git environment service', () => {
  it('isolates a missing gh without blanking the git result', async () => {
    const service = new GitEnvironmentService(runner([
      ['git --version', ok('git version 2.45.2.windows.1')],
      ['git config', fail('')],
      ['gh --version', fail('gh: not recognized')],
      ['gh auth', fail('gh: not recognized')],
    ]), noLogin, () => {})
    const snapshot = await service.check(true)
    expect(snapshot.git.installed).toBe(true)
    expect(snapshot.git.version).toContain('2.45.2')
    expect(snapshot.gh.installed).toBe(false)
    expect(snapshot.login.installed).toBe(false)
    expect(snapshot.mismatch).toBe(false)
  })

  it('does not request repositories when gh is not logged in', async () => {
    const calls: string[] = []
    const run: GitEnvRunner = async (command, args) => {
      calls.push(`${command} ${args.join(' ')}`)
      if (command === 'gh' && args.includes('status')) return fail('You are not logged into any GitHub hosts. Run gh auth login')
      return fail('ENOENT')
    }
    const result = await new GitEnvironmentService(run, noLogin, () => {}).repositories()
    expect(result.loggedIn).toBe(false)
    expect(result.error).toBe('未登录')
    expect(calls.some(call => call.includes('repo list'))).toBe(false)
  })

  it('lists repositories once logged in', async () => {
    const auth = JSON.stringify({ hosts: { 'github.com': [{ active: true, login: 'acme', protocol: 'https', scopes: [] }] } })
    const listed = JSON.stringify([{ nameWithOwner: 'acme/app', isPrivate: false, defaultBranchRef: { name: 'main' }, updatedAt: '2026-01-01T00:00:00Z' }])
    const service = new GitEnvironmentService(runner([
      ['gh auth status --json hosts', ok(auth)],
      ['gh repo list', ok(listed)],
    ]), noLogin, () => {})
    const result = await service.repositories()
    expect(result.loggedIn).toBe(true)
    expect(result.error).toBe('')
    expect(result.repositories[0]).toMatchObject({ nameWithOwner: 'acme/app', owner: 'acme', defaultBranch: 'main' })
  })

  it('retries exactly one identical read-only list on GraphQL EOF', async () => {
    const calls: { args: string[]; timeoutMs?: number }[] = []
    const auth = JSON.stringify({ hosts: { 'github.com': [{ active: true, login: 'acme' }] } })
    const listed = JSON.stringify([{ nameWithOwner: 'acme/app', isPrivate: false, defaultBranchRef: { name: 'main' }, updatedAt: '2026-01-01T00:00:00Z' }])
    const run: GitEnvRunner = async (_command, args, timeoutMs) => {
      if (args[0] === 'auth') return ok(auth)
      calls.push({ args, timeoutMs })
      return calls.length === 1 ? fail('Post "https://api.github.com/graphql": EOF') : ok(listed)
    }
    const result = await new GitEnvironmentService(run, noLogin, () => {}).repositories(12)
    expect(result.error).toBe('')
    expect(result.repositories[0]?.nameWithOwner).toBe('acme/app')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.args).toEqual(calls[0]?.args)
    expect(calls[1]?.timeoutMs).toBe(10_000)
  })

  it.each([
    ['Post "https://api.github.com/graphql": EOF',2],
    ['HTTP 401: unauthorized',1],
    ['HTTP 403: forbidden',1],
    ['Post "https://api.github.com/graphql": certificate error',1],
    ['Post "https://example.com/graphql": EOF',1],
  ] as const)('preserves real errors and keeps retry bounded: %s',async (message,attempts) => {
    let count = 0
    const auth = JSON.stringify({ hosts: { 'github.com': [{ active: true, login: 'acme' }] } })
    const run: GitEnvRunner = async (_command,args) => args[0]==='auth' ? ok(auth) : (++count,fail(message))
    const result = await new GitEnvironmentService(run,noLogin,()=>{}).repositories()
    expect(count).toBe(attempts)
    expect(result.loggedIn).toBe(true)
    expect(result.error).toContain(message)
    expect(result.repositories).toEqual([])
  })

  it('writes a proxy, reads it back and records the operation', async () => {
    let stored = ''
    const records: GitEnvOperationRecord[] = []
    const run: GitEnvRunner = async (command, args) => {
      if (command !== 'git') return fail('ENOENT')
      if (args.includes('--get')) return stored ? ok(stored) : fail('', 1)
      if (args.includes('--unset-all')) { stored = ''; return ok() }
      stored = args[args.length - 1]!
      return ok()
    }
    const service = new GitEnvironmentService(run, noLogin, record => records.push(record))
    const result = await service.proxy({ action: 'set', key: 'http.https://github.com.proxy', scope: 'global', value: 'http://127.0.0.1:7897' })
    expect(result).toMatchObject({ ok: true, verified: true, before: '', after: 'http://127.0.0.1:7897', errorCode: '' })
    expect(stored).toBe('http://127.0.0.1:7897')
    expect(records[0]).toMatchObject({ action: 'git-proxy-set', result: 'verified' })
  })

  it('clears a proxy and verifies the empty value', async () => {
    let stored = 'http://127.0.0.1:7897'
    const run: GitEnvRunner = async (command, args) => {
      if (command !== 'git') return fail('ENOENT')
      if (args.includes('--get')) return stored ? ok(stored) : fail('', 1)
      if (args.includes('--unset-all')) { stored = ''; return ok() }
      stored = args[args.length - 1]!
      return ok()
    }
    const service = new GitEnvironmentService(run, noLogin, () => {})
    const result = await service.proxy({ action: 'clear', key: 'http.https://github.com.proxy', scope: 'global', value: '' })
    expect(result).toMatchObject({ ok: true, verified: true, before: 'http://127.0.0.1:7897', after: '' })
    expect(stored).toBe('')
  })

  it('reports a locked config file instead of failing silently', async () => {
    const run: GitEnvRunner = async (command, args) => {
      if (command !== 'git') return fail('ENOENT')
      if (args.includes('--get')) return fail('', 1)
      return fail('error: could not lock config file C:/Users/me/.gitconfig.lock: File exists')
    }
    const result = await new GitEnvironmentService(run, noLogin, () => {}).proxy({ action: 'set', key: 'http.https://github.com.proxy', scope: 'global', value: 'http://127.0.0.1:7897' })
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('GIT_PROXY_WRITE_FAILED')
    expect(result.message).toContain('占用')
  })

  it('rejects an invalid value before touching git', async () => {
    const calls: string[] = []
    const run: GitEnvRunner = async (command, args) => { calls.push(`${command} ${args.join(' ')}`); return ok() }
    const result = await new GitEnvironmentService(run, noLogin, () => {}).proxy({ action: 'set', key: 'http.https://github.com.proxy', scope: 'global', value: 'not a url' })
    expect(result.errorCode).toBe('GIT_PROXY_INVALID')
    expect(calls).toEqual([])
  })

  it('reports a read-back mismatch', async () => {
    let reads = 0
    const run: GitEnvRunner = async (command, args) => {
      if (command !== 'git') return fail('ENOENT')
      if (args.includes('--get')) { reads += 1; return reads === 1 ? fail('', 1) : ok('http://127.0.0.1:1') }
      return ok()
    }
    const result = await new GitEnvironmentService(run, noLogin, () => {}).proxy({ action: 'set', key: 'http.https://github.com.proxy', scope: 'global', value: 'http://127.0.0.1:7897' })
    expect(result).toMatchObject({ ok: false, verified: false, errorCode: 'GIT_PROXY_VERIFY_FAILED', after: 'http://127.0.0.1:1' })
  })

  it('waits for browser authorization and becomes logged in on success', async () => {
    let exit: ((code: number, output: string) => void) | undefined
    const handle: LoginHandle = { onExit(callback) { exit = callback }, kill() { exit?.(1, '') } }
    const service = new GitEnvironmentService(runner([['gh --version', ok('gh version 2.62.0')]]), () => handle, () => {})
    expect((await service.login('start')).status).toBe('waiting')
    exit?.(0, 'Logged in as T-tang-tao')
    expect((await service.login('status')).status).toBe('logged-in')
  })

  it('cancels a pending login and reports idle', async () => {
    let killed = false
    const handle: LoginHandle = { onExit() {}, kill() { killed = true } }
    const service = new GitEnvironmentService(runner([['gh --version', ok('gh version 2.62.0')]]), () => handle, () => {})
    await service.login('start')
    expect((await service.login('cancel')).status).toBe('idle')
    expect(killed).toBe(true)
  })

  it('refuses to start login when gh is missing', async () => {
    const service = new GitEnvironmentService(runner([['gh --version', fail('gh: not recognized')]]), noLogin, () => {})
    const state = await service.login('start')
    expect(state.status).toBe('failed')
    expect(state.message).toContain('安装')
  })
})
