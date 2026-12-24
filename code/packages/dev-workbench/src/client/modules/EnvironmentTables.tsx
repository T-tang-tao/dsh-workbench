import React, { useId, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Field } from '../ui.js'

type ScalarType = 'string' | 'number' | 'boolean'

export function environmentAdditionError(values: Record<string, unknown>, name: string, kind: 'variable' | 'account', type: ScalarType = 'string', text = ''): { field: 'name' | 'value'; message: string } | undefined {
  const key = name.trim(), label = kind === 'variable' ? '参数名' : '账号标识'
  if (!key) return { field: 'name', message: `请输入${label}。` }
  if (kind === 'variable' && key.includes('.')) return { field: 'name', message: '参数名不能包含点号。嵌套参数请在高级配置中编辑。' }
  if (Object.prototype.hasOwnProperty.call(values, key)) return { field: 'name', message: `${label}已存在，请编辑现有记录或改用其他名称。` }
  if (kind === 'variable' && type === 'number' && (!text.trim() || !Number.isFinite(Number(text)))) return { field: 'value', message: '请输入有效的数字。' }
}


function scalar(value: unknown): { type: ScalarType; text: string } {
  if (typeof value === 'number') return { type: 'number', text: String(value) }
  if (typeof value === 'boolean') return { type: 'boolean', text: value ? 'true' : 'false' }
  return { type: 'string', text: typeof value === 'string' ? value : String(value ?? '') }
}

function cast(type: ScalarType, text: string): unknown {
  if (type === 'number') { const value = Number(text); return Number.isFinite(value) ? value : text }
  if (type === 'boolean') return text === 'true'
  return text
}

interface VariableRow { path: string; value: unknown; nested: boolean }

function flatten(values: Record<string, unknown>): VariableRow[] {
  const rows: VariableRow[] = []
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [sub, item] of Object.entries(value as Record<string, unknown>)) rows.push({ path: `${key}.${sub}`, value: item, nested: true })
    } else rows.push({ path: key, value, nested: false })
  }
  return rows
}

function writePath(values: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split('.')
  if (!rest.length) return { ...values, [head]: value }
  const child = (values[head] && typeof values[head] === 'object' && !Array.isArray(values[head]) ? values[head] : {}) as Record<string, unknown>
  return { ...values, [head]: { ...child, [rest.join('.')]: value } }
}

function removePath(values: Record<string, unknown>, path: string): Record<string, unknown> {
  const [head, ...rest] = path.split('.')
  if (!rest.length) { const next = { ...values }; delete next[head]; return next }
  const child = { ...((values[head] || {}) as Record<string, unknown>) }
  delete child[rest.join('.')]
  const next = { ...values }
  if (Object.keys(child).length) next[head] = child
  else delete next[head]
  return next
}

/** 自定义测试参数：固定四列，嵌套用点路径平铺，不展开成树。 */
export function EnvironmentVariablesTable({ values, disabled, onChange }: { values: Record<string, unknown>; disabled?: boolean; onChange: (next: Record<string, unknown>) => void }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [type, setType] = useState<ScalarType>('string')
  const errorId = useId()
  const validation = environmentAdditionError(values, name, 'variable', type, text)
  const feedback = name.trim() ? validation : undefined
  const rows = flatten(values)
  const add = () => {
    const key = name.trim()
    if (validation) return
    onChange({ ...values, [key]: cast(type, text) })
    setName(''); setText(''); setType('string')
  }
  return <div className="twb-env-tables">
    {rows.length ? <div className="twb-table-scroll"><table><thead><tr><th>参数名</th><th>值</th><th>类型</th><th>用例中引用</th><th /></tr></thead>
      <tbody>{rows.map(row => {
        const current = scalar(row.value)
        return <tr key={row.path}><td><code>{row.path}</code></td><td><input className="twb-mono" value={current.text} disabled={disabled || current.type === 'boolean'} onChange={event => onChange(writePath(values, row.path, cast(current.type, event.target.value)))} /></td><td>{current.type}</td><td><code>{`{env.variables.${row.path}}`}</code></td><td><button aria-label={`删除参数 ${row.path}`} disabled={disabled} onClick={() => onChange(removePath(values, row.path))}><Trash2 size={14} /></button></td></tr>
      })}</tbody></table></div> : <p className="twb-muted">还没有自定义测试参数。用例可通过 {`{env.variables.<参数名>}`} 引用。</p>}
    <div className="twb-env-table-add">
      <Field title="参数名"><input value={name} disabled={disabled} placeholder="tenant_id" aria-invalid={feedback?.field === 'name' || undefined} aria-describedby={feedback?.field === 'name' ? errorId : undefined} onChange={event => setName(event.target.value)} /></Field>
      <Field title="值"><input className="twb-mono" value={text} disabled={disabled || type === 'boolean'} placeholder="T-1001" aria-invalid={feedback?.field === 'value' || undefined} aria-describedby={feedback?.field === 'value' ? errorId : undefined} onChange={event => setText(event.target.value)} /></Field>
      <Field title="类型"><select value={type} disabled={disabled} onChange={event => setType(event.target.value as ScalarType)}><option value="string">文本</option><option value="number">数字</option><option value="boolean">布尔</option></select></Field>
      <button disabled={disabled || Boolean(validation)} onClick={add}><Plus size={14} />添加参数</button>
    </div>
    {feedback && <p id={errorId} role="alert" className="twb-danger">{feedback.message}</p>}
  </div>
}

interface AccountRow { key: string; username: string; password: string; note: string }

function accountsRows(accounts: Record<string, unknown>): AccountRow[] {
  return Object.entries(accounts).map(([key, value]) => {
    const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    return { key, username: typeof item.username === 'string' ? item.username : '', password: typeof item.password === 'string' ? item.password : '', note: typeof item.note === 'string' ? item.note : '' }
  })
}

/** 环境账号：密码默认掩码，点击显示。 */
export function EnvironmentAccountsTable({ accounts, disabled, onChange }: { accounts: Record<string, unknown>; disabled?: boolean; onChange: (next: Record<string, unknown>) => void }) {
  const [shown, setShown] = useState<string[]>([])
  const [name, setName] = useState('')
  const errorId = useId()
  const validation = environmentAdditionError(accounts, name, 'account')
  const feedback = name.trim() ? validation : undefined
  const rows = accountsRows(accounts)
  const write = (key: string, field: keyof Omit<AccountRow, 'key'>, value: string) => {
    const current = accounts[key] && typeof accounts[key] === 'object' ? accounts[key] as Record<string, unknown> : {}
    onChange({ ...accounts, [key]: { ...current, [field]: value } })
  }
  const add = () => {
    const key = name.trim()
    if (validation) return
    onChange({ ...accounts, [key]: { username: '', password: '', note: '' } })
    setName('')
  }
  return <div className="twb-env-tables">
    {rows.length ? <div className="twb-table-scroll"><table><thead><tr><th>账号</th><th>用户名</th><th>密码</th><th>用途</th><th /></tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}><td><code>{row.key}</code></td><td><input value={row.username} disabled={disabled} onChange={event => write(row.key, 'username', event.target.value)} /></td><td><div className="twb-inline-actions"><input className="twb-mono" type={shown.includes(row.key) ? 'text' : 'password'} value={row.password} disabled={disabled} autoComplete="off" onChange={event => write(row.key, 'password', event.target.value)} /><button aria-label={`${shown.includes(row.key) ? '隐藏' : '显示'} ${row.key} 密码`} disabled={disabled} onClick={() => setShown(current => current.includes(row.key) ? current.filter(item => item !== row.key) : [...current, row.key])}>{shown.includes(row.key) ? '隐藏' : '显示'}</button></div></td><td><input value={row.note} disabled={disabled} placeholder="后台管理员" onChange={event => write(row.key, 'note', event.target.value)} /></td><td><button aria-label={`删除账号 ${row.key}`} disabled={disabled} onClick={() => { const next = { ...accounts }; delete next[row.key]; onChange(next) }}><Trash2 size={14} /></button></td></tr>)}</tbody></table></div> : <p className="twb-muted">还没有环境账号。检查项可通过 account 引用这里的账号，用例可通过 {`{env.accounts.<账号>.username}`} 取值。</p>}
    <div className="twb-env-table-add">
      <Field title="账号标识"><input value={name} disabled={disabled} placeholder="admin" aria-invalid={Boolean(feedback) || undefined} aria-describedby={feedback ? errorId : undefined} onChange={event => setName(event.target.value)} /></Field>
      <button disabled={disabled || Boolean(validation)} onClick={add}><Plus size={14} />添加账号</button>
    </div>
    {feedback && <p id={errorId} role="alert" className="twb-danger">{feedback.message}</p>}
  </div>
}
