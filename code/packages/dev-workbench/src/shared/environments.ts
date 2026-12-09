export type EnvironmentData = Record<string, unknown>
export interface EnvironmentRow {
  id: string
  address: string
  isDefault: boolean
  error: string
  revision: string
}
export interface EnvironmentView {
  projectId: string
  defaultEnv: string
  revision: string
  environments: EnvironmentRow[]
}
export interface EnvironmentDocument {
  projectId: string
  id: string
  path: string
  raw: string
  dataJson: string
  error: string
  revision: string
  defaultEnv: string
}
export interface EnvironmentWrite {
  projectId: string
  workspaceRoot?: string
  expectedRevision: string
  operation: 'create' | 'save' | 'copy' | 'delete' | 'default'
  id: string
  sourceId?: string
  raw?: string
}
export type EnvironmentCheckStatus = 'pass' | 'fail' | 'error' | 'skipped'
export interface EnvironmentCheckEvidence {
  request?: { method?: string; url?: string; timeout?: number; expected_status?: number[] }
  response?: { status?: number }
  database?: { driver?: string; host?: string; port?: number }
  ssh?: { host?: string; port?: number }
  thresholds?: Record<string, number>
}
export interface EnvironmentCheckResult {
  id: string
  name: string
  type: 'http' | 'database' | 'ssh'
  required: boolean
  status: EnvironmentCheckStatus
  category: string
  detail: string
  durationMs: number
  evidence?: EnvironmentCheckEvidence
}
export interface EnvironmentHealth {
  projectId: string
  env: string
  envRevision: string
  checkedAt: string
  durationMs: number
  stale: boolean
  passed: boolean
  configErrors?: string[]
  checks: EnvironmentCheckResult[]
}
export interface EnvironmentOverride {
  reason: string
  envRevision: string
  at: string
  actor?: string
  failed?: { id: string; status: string; category: string }[]
}

export function updateEnvironmentSection(data: EnvironmentData, section: string, key: string, value: unknown): EnvironmentData {
  const existing = data[section]
  const fields = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing as EnvironmentData : {}
  return { ...data, [section]: { ...fields, [key]: value } }
}

function httpAuthority(value: string): { prefix: string; host: string; port: string; suffix: string } {
  const parts = /^(https?:\/\/)([^/?#]+)([\s\S]*)$/i.exec(value)
  if (!parts) throw new Error('请填写含协议与主机的完整 HTTP 地址；完整 URL 占位符请直接编辑服务地址。')
  const authority = parts[2]!
  const credentials = authority.lastIndexOf('@') + 1
  const hostname = authority.slice(credentials)
  let separator = -1
  if (hostname.startsWith('[')) {
    const end = hostname.indexOf(']')
    if (end < 0 || (hostname.length > end + 1 && hostname[end + 1] !== ':')) throw new Error('IPv6 主机地址需要完整的方括号。')
    if (hostname[end + 1] === ':') separator = credentials + end + 1
  } else {
    let braces = 0
    for (let index = credentials; index < authority.length; index++) {
      if (authority[index] === '{') braces++
      else if (authority[index] === '}') braces--
      else if (!braces && authority[index] === ':') {
        if (separator >= 0) throw new Error('IPv6 主机地址需要使用方括号。')
        separator = index
      }
    }
  }
  return { prefix: parts[1]!, host: separator < 0 ? authority : authority.slice(0, separator), port: separator < 0 ? '' : authority.slice(separator + 1), suffix: parts[3]! }
}

export function environmentHttpPort(value: string): string {
  try { return httpAuthority(value).port } catch { return '' }
}

export function withEnvironmentHttpPort(value: string, port: string): string {
  if (port && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(port) && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) throw new Error('HTTP 端口须为 1–65535，或 ${PORT} 占位符。')
  const parsed = httpAuthority(value)
  return `${parsed.prefix}${parsed.host}${port ? `:${port}` : ''}${parsed.suffix}`
}

export interface EnvironmentHttpParts { protocol: string; host: string; port: string; path: string }
export function environmentHttpParts(value: string): EnvironmentHttpParts | undefined {
  try {
    const parsed = httpAuthority(value)
    return { protocol: parsed.prefix.slice(0, -3).toLowerCase(), host: parsed.host.slice(parsed.host.lastIndexOf('@') + 1), port: parsed.port, path: parsed.suffix.split(/[?#]/, 1)[0]! }
  } catch { return undefined }
}
export function withEnvironmentHttpPart(value: string, part: 'protocol' | 'host' | 'path', input: string): string {
  const parsed = httpAuthority(value)
  const credentials = parsed.host.slice(0, parsed.host.lastIndexOf('@') + 1)
  const tail = parsed.suffix.slice(parsed.suffix.split(/[?#]/, 1)[0]!.length)
  if (part === 'protocol' && !/^(http|https)$/.test(input)) throw new Error('HTTP 协议须为 http 或 https。')
  if (part === 'host' && (!input || /[\s/?#@]/.test(input))) throw new Error('HTTP 主机仅填写主机名、IP 或 ${HOST}。')
  if (part === 'path' && input && !input.startsWith('/')) throw new Error('基础路径须以 / 开头，或留空。')
  const prefix = part === 'protocol' ? `${input}://` : parsed.prefix
  const host = part === 'host' ? `${credentials}${input}` : parsed.host
  const suffix = part === 'path' ? `${input}${tail}` : parsed.suffix
  const result = `${prefix}${host}${parsed.port ? `:${parsed.port}` : ''}${suffix}`
  httpAuthority(result)
  return result
}
export type EnvironmentScalarType = 'string' | 'number' | 'boolean'
export function environmentScalarValue(type: EnvironmentScalarType, raw: string): string | number | boolean {
  if (type === 'string') return raw
  if (type === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error('布尔值须为 true 或 false。')
    return raw === 'true'
  }
  if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error('请输入有效数字；占位符请使用字符串类型。')
  return Number(raw)
}
export function withEnvironmentProbeStatuses(http: EnvironmentData, raw: string): EnvironmentData {
  const entries = raw.split(/[,，\s]+/).filter(Boolean)
  if (!entries.length || entries.some(value => !/^\d{3}$/.test(value) || Number(value) < 100 || Number(value) > 599)) throw new Error('预期状态码须为 100–599，多个值用逗号分隔。')
  const statuses = entries.map(Number)
  return updateEnvironmentSection(http, 'probe', 'expected_status', statuses.length === 1 ? statuses[0] : statuses)
}
export function environmentDraftCanSave(draft: { dirty: boolean; rawEdited: boolean }, portInvalid: boolean, invalidFields: Record<string, string>): boolean {
  return draft.dirty && (draft.rawEdited || !portInvalid && Object.keys(invalidFields).length === 0)
}
