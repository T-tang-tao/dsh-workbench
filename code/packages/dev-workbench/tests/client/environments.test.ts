import { describe, expect, it } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { environmentHttpPort, withEnvironmentHttpPort, updateEnvironmentSection, environmentHttpParts, withEnvironmentHttpPart, environmentScalarValue, withEnvironmentProbeStatuses, environmentDraftCanSave } from '../../src/shared/environments.js'
import { EnvironmentManager, environmentWriteError } from '../../src/client/modules/EnvironmentManager.js'
import { EnvironmentHealthPanel } from '../../src/client/modules/EnvironmentHealth.js'
import { Environments } from '../../src/client/modules/Environments.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { EnvironmentHealth } from '../../src/shared/api.js'

describe('environment form values', () => {
  it('presents malformed YAML with actionable location without exposing raw content', () => {
    expect(environmentWriteError('Environment YAML is invalid: parser failure\n in "<unicode string>", line 1, column 8:\n    private: [')).toBe('环境 YAML 格式无效（第 1 行，第 8 列），请修正高级配置后重试。')
    expect(environmentWriteError('Environment revision conflict')).toBe('Environment revision conflict')
  })

  it('updates explicit HTTP ports while preserving IPv6, credentials and URL suffix', () => {
    const base = 'https://user:password@[::1]:8443/service?q=1#anchor'
    expect(environmentHttpPort(base)).toBe('8443')
    expect(withEnvironmentHttpPort(base, '9443')).toBe('https://user:password@[::1]:9443/service?q=1#anchor')
    expect(withEnvironmentHttpPort(base, '')).toBe('https://user:password@[::1]/service?q=1#anchor')
  })
  it('keeps literal placeholders and rejects separating a whole URL placeholder', () => {
    expect(withEnvironmentHttpPort('http://${HOST}:${PORT}/v1', '${NEXT_PORT}')).toBe('http://${HOST}:${NEXT_PORT}/v1')
    expect(withEnvironmentHttpPort('http://${HOST:-localhost}/v1', '8080')).toBe('http://${HOST:-localhost}:8080/v1')
    expect(() => withEnvironmentHttpPort('${BASE_URL}', '8080')).toThrow()
    expect(() => withEnvironmentHttpPort('http://localhost', '65536')).toThrow()
    expect(() => withEnvironmentHttpPort('http://localhost', '0')).toThrow()
  })
  it('structured section edits preserve every other section and unknown nested key', () => {
    const data = { http: { base_url: '${BASE_URL}', probe: { path: '/health' }, extra: 4 }, db: { password: 'visible' }, custom: [1, 2] }
    expect(updateEnvironmentSection(data, 'http', 'timeout', 20)).toEqual({ ...data, http: { ...data.http, timeout: 20 } })
    expect(data.http).not.toHaveProperty('timeout')
  })
  it('edits URL components without losing credentials, placeholders, query or fragment', () => {
    const base = 'https://u:p@${HOST:-localhost}:${PORT}/api/v1?q=1#anchor'
    expect(environmentHttpParts(base)).toEqual({ protocol: 'https', host: '${HOST:-localhost}', port: '${PORT}', path: '/api/v1' })
    expect(withEnvironmentHttpPart(base, 'host', '[::1]')).toBe('https://u:p@[::1]:${PORT}/api/v1?q=1#anchor')
    expect(withEnvironmentHttpPart(base, 'protocol', 'http')).toBe('http://u:p@${HOST:-localhost}:${PORT}/api/v1?q=1#anchor')
    expect(withEnvironmentHttpPart(base, 'path', '/v2')).toBe('https://u:p@${HOST:-localhost}:${PORT}/v2?q=1#anchor')
    expect(environmentHttpParts('${BASE_URL}')).toBeUndefined()
    expect(() => withEnvironmentHttpPart(base, 'host', 'bad/host')).toThrow()
  })
  it('keeps scalar types explicit and rejects invalid numeric or boolean values', () => {
    expect(environmentScalarValue('string', '001')).toBe('001')
    expect(environmentScalarValue('number', '-2.5')).toBe(-2.5)
    expect(environmentScalarValue('boolean', 'false')).toBe(false)
    expect(() => environmentScalarValue('number', '')).toThrow()
    expect(() => environmentScalarValue('number', 'Infinity')).toThrow()
    expect(() => environmentScalarValue('boolean', 'yes')).toThrow()
  })
  it('saves multiple expected probe statuses and retains custom probe options', () => {
    const http = { base_url: '${BASE_URL}', probe: { path: '/health', timeout: 3, custom: true } }
    expect(withEnvironmentProbeStatuses(http, '200, 204')).toEqual({ ...http, probe: { ...http.probe, expected_status: [200, 204] } })
    expect(() => withEnvironmentProbeStatuses(http, '99')).toThrow()
    expect(() => withEnvironmentProbeStatuses(http, '200,no')).toThrow()
  })
  it('allows a raw YAML repair after form errors while still blocking invalid structured edits', () => {
    const errors = { 'url:port': 'HTTP port is invalid', 'variables:count': 'Not a number' }
    expect(environmentDraftCanSave({ dirty: true, rawEdited: false }, true, errors)).toBe(false)
    expect(environmentDraftCanSave({ dirty: true, rawEdited: true }, true, errors)).toBe(true)
    expect(environmentDraftCanSave({ dirty: false, rawEdited: true }, false, {})).toBe(false)
  })
})

describe('environment page runtime', () => {
  it('renders through React runtime without relying on a React global', async () => {
    const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value })
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
      project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'api', defaultLevel: 'all', defaultReport: 'json' }),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    expect(() => renderToStaticMarkup(React.createElement(Environments, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {} }))).not.toThrow()
  })
})

describe('environment drawer', () => {
  async function fixture(tab: 'variables' | 'http' | 'db' | 'advanced', malformed = false) {
    const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value })
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
      project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'api', defaultLevel: 'all', defaultReport: 'json' }),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    const data = { variables: { region: 'test' }, accounts: { admin: { username: 'admin', password: 'secret-pass', note: '管理员' } }, http: { base_url: 'http://[::1]:8080', timeout: 10 }, db: { password: 'plain-test-value', port: 3306 }, unknown: { retained: true } }
    const raw = malformed ? 'http: [broken\n' : JSON.stringify(data, null, 2)
    const document = { projectId: 'demo', id: 'test', path: 'C:/workspace/demo/test_data/env-test.yaml', raw, dataJson: malformed ? '' : JSON.stringify(data), error: malformed ? 'Environment YAML is invalid' : '', revision: 'revision', defaultEnv: 'test' }
    store.saveEditorDraft('environment:C:/workspace:test', { document, raw, data: malformed ? null : data, dirty: true, rawEdited: malformed, tab })
    return renderToStaticMarkup(React.createElement(EnvironmentManager, { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {}, onClose: () => {} }))
  }
  it('keeps malformed raw YAML visible beside a repair instruction', async () => {
    const html = await fixture('advanced', true)
    expect(html).toContain('role="dialog"')
    expect(html).toContain('http: [broken')
    expect(html).toContain('配置格式有误，请在“高级配置”中修复')
    expect(html).toContain('保存环境')
  })
  it('labels the actual HTTP and DB ports and displays authorized plaintext values', async () => {
    const http = await fixture('http')
    for (const label of ['HTTP 端口', 'HTTP 协议', 'HTTP 主机', '基础路径', '请求头', '检查路径', '预期状态码']) expect(http).toContain(label)
    const html = await fixture('db')
    for (const label of ['数据库端口', '数据库密码', 'plain-test-value', '3306', 'SQLite', 'MySQL', 'PostgreSQL', '达梦', 'SQLite 文件路径']) expect(html).toContain(label)
    expect(html).not.toContain('type="password"')
  })
  it('offers explicit variable types and keeps complex values in advanced YAML', async () => {
    const html = await fixture('variables')
    for (const label of ['参数名', '值', '类型', '用例中引用', '{env.variables.region}']) expect(html).toContain(label)
  })
  it('renders the account table with masked passwords', async () => {
    const html = await fixture('accounts')
    for (const label of ['账号', '用户名', '密码', '用途', 'admin']) expect(html).toContain(label)
    expect(html).toContain('type="password"')
  })
  it('restores the selected environment draft and preserves complete advanced values', async () => {
    const html = await fixture('advanced')
    for (const value of ['unknown', 'retained', '未保存草稿', '默认环境', '放弃草稿并重新读取']) expect(html).toContain(value)
    expect(html).toContain('aria-label="关闭环境管理"')
  })
})

describe('environment health panel', () => {
  async function panel(health?: EnvironmentHealth) {
    const ok = <T,>(value: T) => Promise.resolve({ ok: true as const, value })
    const store = new WorkbenchStore({
      workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
      project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'api', defaultLevel: 'all', defaultReport: 'json' }),
      environmentHealth: () => ok(health as EnvironmentHealth),
    } as unknown as WorkbenchRemote)
    await store.loadWorkspace()
    if (health) await store.loadEnvironmentHealth(true)
    return renderToStaticMarkup(React.createElement(EnvironmentHealthPanel, { store, state: store.getSnapshot(), navigate: () => {} }))
  }
  it('never presents an unchecked environment as healthy', async () => {
    const html = await panel()
    expect(html).toContain('未检测')
    expect(html).toContain('状态未知不等于健康')
    expect(html).not.toContain('环境正常')
  })
  it('renders required failures with the gate banner and troubleshooting hint', async () => {
    const html = await panel({ projectId: 'demo', env: 'test', envRevision: 'rev-1', checkedAt: '2026-11-26T10:00:00+08:00', durationMs: 120, stale: false, passed: false, checks: [{ id: 'api', name: '用户服务', type: 'http', required: true, status: 'fail', category: 'unreachable', detail: 'ConnectionError: refused', durationMs: 100, evidence: { request: { method: 'GET', url: 'http://127.0.0.1:1/health' } } }] })
    for (const text of ['服务监控', '用户服务', '必需', '异常', '正式执行将被拦截', '目标不可达', 'http://127.0.0.1:1/health']) expect(html).toContain(text)
  })
  it('treats optional failures as warnings without blocking', async () => {
    const html = await panel({ projectId: 'demo', env: 'test', envRevision: 'rev-1', checkedAt: '2026-11-26T10:00:00+08:00', durationMs: 120, stale: false, passed: true, checks: [{ id: 'opt', name: '可选服务', type: 'http', required: false, status: 'fail', category: 'timeout', detail: 'timeout', durationMs: 100 }] })
    expect(html).toContain('可选告警')
    expect(html).toContain('失败只提示')
    expect(html).not.toContain('正式执行将被拦截')
  })
})
