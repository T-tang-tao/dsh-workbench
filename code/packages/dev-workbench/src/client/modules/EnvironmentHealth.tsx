import React, { useState } from 'react'
import { AlertTriangle, Plus, RefreshCw, X } from 'lucide-react'
import type { EnvironmentCheckResult, EnvironmentHealth, EnvironmentOverride } from '../../shared/environments.js'
import type { ModuleProps } from '../ui.js'
import { Badge, Field, dialogKeys, useDialogFocus } from '../ui.js'

const STATUS_LABEL: Record<string, string> = { pass: '正常', fail: '异常', error: '检查失败', skipped: '已跳过' }
const CATEGORY_HINT: Record<string, string> = {
  unreachable: '目标不可达：确认服务已启动、地址与端口正确、网络与防火墙放行。',
  timeout: '请求超时：确认服务负载与超时配置。',
  auth_failed: '认证失败：确认账号、密码或令牌有效。',
  status_mismatch: '状态码不符合预期：确认检查地址与 expected_status。',
  threshold_exceeded: '用量超过阈值：清理磁盘/内存或调整阈值。',
  config_invalid: '配置不合法：打开高级配置修复对应字段。',
}

type Props = Pick<ModuleProps, 'store' | 'state' | 'navigate'>

function address(check: EnvironmentCheckResult): string {
  if (check.evidence?.request?.url) return check.evidence.request.url
  if (check.evidence?.database?.host) return `${check.evidence.database.host}:${check.evidence.database.port ?? ''}`
  if (check.evidence?.ssh?.host) return `${check.evidence.ssh.host}:${check.evidence.ssh.port ?? ''}`
  return '—'
}

function tone(check: EnvironmentCheckResult): string {
  if (check.status === 'pass') return 'pass'
  if (!check.required) return 'warn'
  return 'fail'
}

/** 环境健康总览与监控卡片；未检测过时明确显示「未检测」，不伪装成健康。 */
export function EnvironmentHealthPanel({ store, state }: Props) {
  const environments = state.environments?.projectId === state.filters.projectId ? state.environments.environments : state.project?.environments || []
  const env = environments.some(row => row.id === state.filters.env) ? state.filters.env : ''
  const health = env && state.environmentHealth && state.environmentHealth.env === env ? state.environmentHealth : undefined
  const loading = state.loading.includes('environment-health')
  const checks = health?.checks ?? []
  const passed = checks.filter(check => check.status === 'pass').length
  const failed = checks.filter(check => check.status !== 'pass' && check.required).length
  const warned = checks.filter(check => check.status !== 'pass' && !check.required).length
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<'http' | 'database' | 'ssh'>('http')
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [extra, setExtra] = useState('')
  const [required, setRequired] = useState(true)
  const [saving, setSaving] = useState(false)

  const addCheck = async () => {
    const projectId = state.filters.projectId
    const checkName = name.trim()
    const addressText = target.trim()
    if (!projectId || !env || !checkName || !addressText) return
    setSaving(true)
    try {
      const document = await store.environmentDocument(projectId, env)
      if (!document || document.error || !document.dataJson) { store.fail('环境配置有误，请先在高级配置中修复。'); return }
      const data = (JSON.parse(document.dataJson) || {}) as Record<string, unknown>
      const existing = Array.isArray(data.checks) ? data.checks as Record<string, unknown>[] : []
      const base = checkName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'check'
      let id = base
      for (let index = 2; existing.some(item => item && item.id === id); index += 1) id = `${base}-${index}`
      const item: Record<string, unknown> = { id, name: checkName, type: kind, required }
      if (kind === 'http') item.url = addressText
      if (kind === 'database') { item.driver = extra.trim() || 'mysql'; item.host = addressText }
      if (kind === 'ssh') { item.host = addressText; if (extra.trim()) item.account = extra.trim() }
      const saved = await store.environmentOperation({ projectId, expectedRevision: document.revision, operation: 'save', id: env, raw: JSON.stringify({ ...data, checks: [...existing, item] }, null, 2) + '\n' })
      if (saved) { setName(''); setTarget(''); setExtra(''); setAdding(false) }
    } finally { setSaving(false) }
  }

  return <section className="twb-card twb-env-health">
    <div className="twb-section-head"><div><h2>服务监控 <Badge tone={health ? (health.passed ? 'green' : 'red') : 'gray'}>{health ? (health.passed ? '正常' : '异常') : '未检测'}</Badge></h2><p className="twb-muted">{env ? `当前环境 ${env}` : '先在下方选择或新建环境。'}</p></div><div className="twb-inline-actions"><button disabled={!env || loading} onClick={() => { void store.loadEnvironmentHealth(true) }}><RefreshCw size={14} />{loading ? '检测中…' : '重新检测'}</button><button disabled={!env} onClick={() => setAdding(value => !value)}><Plus size={14} />添加监控项</button></div></div>
    {adding && <div className="twb-env-check-form"><Field title="名称"><input value={name} placeholder="用户服务" onChange={event => setName(event.target.value)} /></Field><Field title="类型"><select value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="http">HTTP 服务</option><option value="database">数据库</option><option value="ssh">服务器 SSH</option></select></Field><Field title={kind === 'http' ? '检查 URL' : '主机'}><input value={target} placeholder={kind === 'http' ? 'http://10.0.0.5:8080/health' : '10.0.0.10'} onChange={event => setTarget(event.target.value)} /></Field><Field title={kind === 'database' ? '驱动' : kind === 'ssh' ? '账号（可选）' : '说明'}><input value={extra} placeholder={kind === 'database' ? 'mysql / postgres / redis' : kind === 'ssh' ? 'root' : '留空使用默认 GET'} onChange={event => setExtra(event.target.value)} /></Field><label className="twb-inline-actions"><input type="checkbox" checked={required} onChange={event => setRequired(event.target.checked)} />必需（失败阻断执行）</label><button className="twb-primary" disabled={saving || !name.trim() || !target.trim()} onClick={() => { void addCheck() }}>{saving ? '保存中…' : '保存监控项'}</button></div>}
    {health && <div className="twb-env-health-overview"><div><strong>{passed}</strong><small>通过</small></div><div className={failed ? 'twb-tone-red' : ''}><strong>{failed}</strong><small>失败</small></div><div className={warned ? 'twb-tone-amber' : ''}><strong>{warned}</strong><small>可选告警</small></div><div><strong>{health.checkedAt.slice(11, 19)}</strong><small>上次检测</small></div><span className="twb-muted">{health.durationMs} ms · 结果{health.stale ? '已作废（环境被修改），请重新检测' : '对应当前环境版本'}</span></div>}
    {health && (!health.passed || health.stale || !!health.configErrors?.length) && <div className="twb-alert" role="alert"><strong>正式执行将被拦截</strong><p>{health.stale ? '检测期间环境文件被修改，本次结果已作废。' : '必需监控项未通过或环境配置有误；排查后重新检测。'}</p>{!!health.configErrors?.length && health.configErrors.map((error, index) => <p key={index}>{error}</p>)}</div>}
    {!health ? <div className="twb-env-health-empty"><AlertTriangle size={20} /><p>{env ? '当前环境尚未检测。状态未知不等于健康；点击「重新检测」获取结论。' : '选择环境后可以检测服务、数据库与服务器状态。'}</p></div> : checks.length ? <div className="twb-env-health-grid">{checks.map(check => <details key={check.id} className={`twb-env-health-card is-${tone(check)}`}><summary><div className="twb-env-health-title"><span className={`twb-health-dot is-${tone(check)}`} aria-hidden="true" /><strong>{check.name}</strong><Badge tone={check.type === 'http' ? 'blue' : check.type === 'database' ? 'amber' : 'gray'}>{check.type === 'http' ? 'HTTP' : check.type === 'database' ? '数据库' : 'SSH'}</Badge>{check.required ? <Badge tone="gray">必需</Badge> : <Badge tone="amber">可选</Badge>}</div><div className="twb-env-health-result"><span className={`twb-tone-${tone(check) === 'pass' ? 'green' : tone(check) === 'warn' ? 'amber' : 'red'}`}>{STATUS_LABEL[check.status] ?? check.status}{!check.required && check.status !== 'pass' ? '（失败只提示）' : ''}</span><small>{check.durationMs} ms</small></div><div className="twb-env-health-address"><code>{address(check)}</code></div><p className="twb-muted">{check.detail}</p></summary><div className="twb-env-health-detail"><p>{CATEGORY_HINT[check.category] || '查看检测证据确认原因。'}</p>{Object.keys(check.evidence ?? {}).length > 0 && <pre>{JSON.stringify(check.evidence, null, 2)}</pre>}</div></details>)}</div> : <p className="twb-muted">未配置监控项，执行前只会检查主接口。</p>}
  </section>
}

/** 执行门禁阻断弹窗：只在正式执行被拦截时出现。 */
export function EnvironmentGateDialog({ store, state, navigate }: Props) {
  const health = state.environmentBlock
  const gate = useDialogFocus<HTMLElement>(!!health)
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [open, setOpen] = useState(false)
  if (!health) return null
  const failed = health.checks.filter(check => check.required && check.status !== 'pass')
  const close = () => { setReason(''); setConfirmed(false); setOpen(false); store.clearEnvironmentBlock() }
  const override: EnvironmentOverride = { reason: reason.trim(), envRevision: health.envRevision, at: new Date().toISOString(), failed: failed.map(check => ({ id: check.id, status: check.status, category: check.category })) }
  return <div className="twb-env-backdrop" onClick={event => { if (event.target === event.currentTarget) close() }}>
    <section ref={gate} onKeyDown={dialogKeys(gate, close)} className="twb-env-gate" role="dialog" aria-modal="true" aria-labelledby="twb-env-gate-title">
      <div className="twb-section-head"><div><h2 id="twb-env-gate-title"><AlertTriangle size={18} />环境未通过，执行已阻断</h2><p className="twb-muted">环境 {health.env} · 检测于 {health.checkedAt} · {health.stale ? '结果已作废' : `${failed.length} 个必需项未通过`}</p></div><button data-dialog-initial-focus aria-label="关闭阻断提示" onClick={close}><X size={18} /></button></div>
      <div className="twb-env-gate-list">{failed.map(check => <div key={check.id}><strong>{check.name}</strong><span>{check.detail}</span><small>{CATEGORY_HINT[check.category] || ''}</small></div>)}{!!health.configErrors?.length && health.configErrors.map((error, index) => <div key={`config-${index}`}><strong>配置错误</strong><span>{error}</span></div>)}</div>
      {!open ? <div className="twb-inline-actions"><button onClick={() => { void store.loadEnvironmentHealth(true) }}><RefreshCw size={14} />重新检测</button><button onClick={() => { close(); navigate('environments') }}>去环境管理</button><button className="twb-danger" onClick={() => setOpen(true)}>人工放行继续</button></div> : <div className="twb-env-override-form"><p>放行只对本次执行有效；本次运行仍记为环境未验证，不计为有效通过。</p><Field title="放行原因（至少 5 个字符）"><textarea rows={3} value={reason} onChange={event => setReason(event.target.value)} placeholder="例如：已人工确认数据库主从延迟，先执行只读用例" /></Field><label className="twb-inline-actions"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />我已确认环境异常，并接受本次运行不计为有效通过</label><div className="twb-inline-actions"><button onClick={() => setOpen(false)}>返回</button><button className="twb-danger" disabled={reason.trim().length < 5 || !confirmed || state.loading.includes('start')} onClick={() => { close(); void store.start(override) }}>确认放行并继续</button></div></div>}
    </section>
  </div>
}
