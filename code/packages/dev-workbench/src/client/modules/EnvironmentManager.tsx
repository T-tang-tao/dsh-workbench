import { navigationTabTarget } from '../navigation.js'
import React, { useId, useEffect, useRef, useState } from 'react'
import { Check, Copy, Plus, Radio, RefreshCw, Save, Settings2, Trash2, X } from 'lucide-react'
import { environmentDraftCanSave, environmentHttpParts, environmentHttpPort, environmentScalarValue, updateEnvironmentSection, withEnvironmentHttpPart, withEnvironmentHttpPort, withEnvironmentProbeStatuses, type EnvironmentData, type EnvironmentDocument, type EnvironmentScalarType, type EnvironmentWrite } from '../../shared/environments.js'
import { terminal } from '../model.js'
import { errorText } from '../api.js'
import { Badge, Field, Loading, Status, type ModuleProps } from '../ui.js'
import { EnvironmentAccountsTable, EnvironmentVariablesTable } from './EnvironmentTables.js'

// Runtime may add a scope and category before the actionable field.
function checkDetail(message: string): string {
  return errorText(message).replace(/^\s*环境\s+(?=(?:configuration|credential)\s*:)/i, '').replace(/^\s*credential\s*:\s*(?=variable\.)/i, '')
}

export function environmentCheckTab(message: string): 'http' | null {
  return /^\s*(?:环境\s+)?configuration\s*:\s*http\.base_url\s*:/i.test(message) ? 'http' : null
}

export function checkText(message: string): string {
  const detail = checkDetail(message)
  const missing = detail.match(/^\s*variable\.([A-Za-z0-9_]+)\s*:\s*必需环境变量未设置\s*[:：]\s*([A-Za-z0-9_]+)\s*$/i)
  if (missing && missing[1] === missing[2]) return `必需环境变量 ${missing[1]} 未设置`
  if (/^\s*configuration\s*:\s*http\.base_url\s*:\s*缺少有效\s+http\.base_url\s*$/i.test(detail)) return 'HTTP 基础地址：缺少有效地址'
  return detail
    .replace(/^\s*variable\.([A-Za-z0-9_]+)\s*:\s*/i, (_match, name: string) => `环境变量 ${name}：`)
    .replace(/^\s*configuration\s*:\s*([\w.-]+)\s*:\s*/i, (_match, key: string) => `配置项 ${key}：`)
    .replace(/^\s*configuration\s*:\s*/i, '')
}

type Tab = 'variables' | 'accounts' | 'http' | 'db' | 'advanced'
interface FieldIssue { message: string; raw?: string }
interface Draft {
  document: EnvironmentDocument
  raw: string
  data: EnvironmentData | null
  dirty: boolean
  rawEdited: boolean
  tab: Tab
  validation?: Record<string, FieldIssue>
}
const hasUnsaved = (draft?: Draft): boolean => !!draft && (draft.dirty || Object.keys(draft.validation ?? {}).length > 0)
export function environmentWriteError(message: string): string {
  if (!/Environment YAML is invalid/i.test(message)) return message
  const location = message.match(/line (\d+), column (\d+)/i)
  return '环境 YAML 格式无效' + (location ? `（第 ${location[1]} 行，第 ${location[2]} 列）` : '') + '，请修正高级配置后重试。'
}
const object = (value: unknown): EnvironmentData => value && typeof value === 'object' && !Array.isArray(value) ? value as EnvironmentData : {}
const mapping = (value: unknown) => value === undefined || value !== null && typeof value === 'object' && !Array.isArray(value)
const simple = (value: unknown) => value === undefined || typeof value === 'string' || typeof value === 'number'
const text = (value: unknown): string => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
const initial = (document: EnvironmentDocument): Draft => ({ document, raw: document.raw, data: document.dataJson ? JSON.parse(document.dataJson) as EnvironmentData : null, dirty: false, rawEdited: false, tab: document.error ? 'advanced' : 'variables' })

export function EnvironmentManager({ store, state, onClose, embedded = false }: ModuleProps & { onClose?: () => void; embedded?: boolean }) {
  const projectId = state.filters.projectId
  const workspaceRoot = state.workspace?.workspaceRoot || ''
  const environments = state.environments?.projectId === projectId ? state.environments : undefined
  const rows = environments?.environments || state.project?.environments || []
  const preferred = environments?.defaultEnv || state.project?.defaultEnv || ''
  const chooseAvailable = (id: string) => rows.some(row => row.id === id) ? id
    : rows.some(row => row.id === preferred) ? preferred : rows[0]?.id || ''
  const [savedEnv, setSavedEnv] = useState('')
  const [selected, setSelected] = useState(() => chooseAvailable(state.filters.env))
  const [draft, setDraft] = useState<Draft | undefined>(() => selected
    ? store.editorDraft<Draft | undefined>(`environment:${workspaceRoot}:${selected}`, undefined)
    : undefined)
  const [newId, setNewId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [remove, setRemove] = useState(false)
  const draftRef = useRef(draft)
  const dialog = useRef<HTMLElement>(null)
  const generation = useRef(0)
  const mounted = useRef(true)
  const key = (id: string) => `environment:${workspaceRoot}:${id}`
  const task = [state.task, state.hostTask].find(value => value?.projectId === projectId && value.workspaceRoot === workspaceRoot && !terminal(value.status))
  const locked = busy || !!task
  const resolvedSelection = chooseAvailable(state.filters.env)
  const selectedAvailable = !!selected && selected === resolvedSelection && rows.some(row => row.id === selected)
  const current = selectedAvailable && draft?.document.id === selected && draft.document.projectId === projectId ? draft : undefined
  const data = current?.data
  const http = object(data?.http)
  const validation = current?.validation ?? {}
  const invalidFields = Object.fromEntries(Object.entries(validation).map(([id, issue]) => [id, issue.message]))
  const port = validation['url:port']?.raw ?? environmentHttpPort(text(http.base_url))
  const portInvalid = !!validation['url:port']
  const unsaved = hasUnsaved(current)
  const httpParts = environmentHttpParts(text(http.base_url))
  const probe = object(http.probe)
  const db = object(data?.db)
  const canForm = !!data && !current?.rawEdited
  const isDefault = selected === (environments?.defaultEnv || state.project?.defaultEnv)

  const remember = (next: Draft) => { draftRef.current = next; setDraft(next); store.saveEditorDraft(key(next.document.id), next) }
  const editValidation = (update: (issues: Record<string, FieldIssue>) => void) => {
    const latest = draftRef.current
    if (!latest || latest.document.id !== selected) return
    const validation = { ...latest.validation }
    update(validation)
    remember({ ...latest, validation })
  }
  const read = async (id: string, discard = false) => {
    const token = ++generation.current
    setError(''); setRemove(false); setReading(true)
    const cached = discard ? undefined : store.editorDraft<Draft | undefined>(key(id), undefined)
    draftRef.current = cached; setDraft(cached)
    if (hasUnsaved(cached) && !discard) { setReading(false); return }
    const document = await store.environmentDocument(projectId, id)
    if (token !== generation.current || !mounted.current) return
    setReading(false)
    if (document) remember(initial(document))
  }
  useEffect(() => {
    mounted.current = true
    void store.loadEnvironments()
    return () => { mounted.current = false; generation.current++ }
  }, [store, projectId, workspaceRoot])
  // A configured default ID is a preference, not evidence that the environment exists.
  useEffect(() => {
    if (resolvedSelection !== selected) {
      generation.current++
      draftRef.current = undefined; setDraft(undefined)
      setReading(false); setError(''); setRemove(false)
      setSelected(resolvedSelection)
    }
    if (state.filters.env !== resolvedSelection) store.updateFilters({ env: resolvedSelection })
  }, [resolvedSelection, selected, projectId, workspaceRoot, state.filters.env, store])
  useEffect(() => {
    if (selectedAvailable) void read(selected)
  }, [selected, selectedAvailable, projectId, workspaceRoot])
  useEffect(() => {
    if (embedded) return
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [embedded])
  useEffect(() => {
    if (embedded) return
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) { event.preventDefault(); onClose?.(); return }
      if (event.key !== 'Tab' || !dialog.current) return
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>('button,input,select,textarea,[tabindex]')).filter(item => !item.matches(':disabled') && item.tabIndex >= 0 && !item.hidden && item.getClientRects().length > 0)
      const first = items[0]; const last = items.at(-1)
      if (!first || !last) { event.preventDefault(); dialog.current.focus(); return }
      if (event.shiftKey && (document.activeElement === first || !dialog.current.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.current.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [busy, onClose, embedded])

  const changeData = (next: EnvironmentData) => {
    if (!current) return
    remember({ ...current, data: next, raw: JSON.stringify(next, null, 2) + '\n', dirty: true, rawEdited: false })
    setError('')
  }
  const validate = (id: string, action: () => void, raw?: string) => {
    try { action(); editValidation(issues => { delete issues[id] }); return true }
    catch (cause) { editValidation(issues => { issues[id] = { message: cause instanceof Error ? cause.message : String(cause), raw } }); return false }
  }
  const field = (section: string, name: string, value: string, numeric = false) => {
    if (!data) return
    changeData(updateEnvironmentSection(data, section, name, numeric && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value))
  }
  const changeBaseUrl = (next: string) => {
    // The full URL may change only one component; invalid drafts of other components
    // are not represented in data.base_url and must not silently disappear.
    const before = environmentHttpParts(text(http.base_url))
    const after = environmentHttpParts(next)
    field('http', 'base_url', next)
    if (before && after) editValidation(issues => {
      for (const part of ['protocol', 'host', 'port', 'path'] as const) {
        const id = 'url:' + part
        if (!issues[id] || before[part] === after[part]) continue
        try {
          if (part === 'port') withEnvironmentHttpPort(next, after.port)
          else withEnvironmentHttpPart(next, part, after[part])
          delete issues[id]
        } catch (cause) {
          issues[id] = { message: cause instanceof Error ? cause.message : String(cause), raw: after[part] }
        }
      }
    })
  }
  const operate = async (operation: EnvironmentWrite['operation'], id: string, extra: Partial<EnvironmentWrite> = {}) => {
    const expectedRevision = operation === 'save' ? current?.document.revision : environments?.revision
    if (!expectedRevision || locked) return
    setBusy(true); setError('')
    const updated = await store.environmentOperation({ projectId, operation, id, expectedRevision, ...extra })
    if (!mounted.current) return
    setBusy(false)
    if (!updated) {
      // 失败（如项目忙碌）由 store 写进页面级 state.error；搬到抽屉内提示并清掉页面级副本，避免同一文本渲染两条（系统测试 TP-07）。
      const failure = store.getSnapshot().error
      if (failure) { setError(environmentWriteError(failure)); store.clearError() }
      return
    }
    setRemove(false)
    if (operation === 'delete') {
      store.clearEditorDraft(key(id))
      const fallback = updated.environments.find(row => row.id === updated.defaultEnv)?.id || updated.environments[0]?.id || ''
      setSelected(fallback)
    } else if (operation === 'create' || operation === 'copy') {
      setNewId(''); setSelected(id); store.updateFilters({ env: id })
    } else {
      if (operation === 'save') { store.clearEditorDraft(key(id)); setSavedEnv(id) }
      await read(id, true)
    }
  }
  const select = (id: string) => { setSelected(id); store.updateFilters({ env: id }); setRemove(false) }
  const save = () => {
    if (!current || !environmentDraftCanSave(current, portInvalid, invalidFields)) return
    void operate('save', selected, { raw: current.raw })
  }

  // 禁用状态要看得出原因：条件散落在各个按钮上，用户只看到一个灰按钮会当成界面坏了。
  const busyReason = locked ? '正在提交上一个操作，请稍后。' : '正在读取环境，请稍后。'
  const createReason = locked || !environments ? busyReason : !newId.trim() ? '先填写环境名称，再新建。' : ''
  const copyReason = createReason || (!current ? '先选择一个环境。' : unsaved ? '先保存或放弃当前草稿，再复制。' : current.document.error ? '当前环境配置有误，先在“高级配置”中修复。' : '')
  // 无效值不会进入草稿，dirty 可能仍是 false：禁用原因要先报字段错误，再报没有修改，否则红框和「没有需要保存的修改」互相矛盾。
  const saveReason = locked || reading ? busyReason : portInvalid ? 'HTTP 端口格式不正确，先修正标红的输入。' : Object.keys(invalidFields).length ? '有字段格式不正确，先修正标红的输入。' : !unsaved ? '没有需要保存的修改。' : ''
  const tabs = [
    { id: 'variables', label: '参数' }, { id: 'accounts', label: '账号' }, { id: 'http', label: 'HTTP' },
    { id: 'db', label: '数据库' }, { id: 'advanced', label: '高级配置' },
  ] as const
  const tabGroup = useId()
  const panelId = tabGroup + '-panel'
  const body = <div className="twb-env-layout">
        <aside className="twb-env-list" aria-label="项目环境列表">
          {rows.map(row => <button key={row.id} className={`twb-env-list-item ${row.id === selected ? 'is-active' : ''}`} aria-pressed={row.id === selected} disabled={busy} onClick={() => select(row.id)}><strong>{row.id}</strong>{row.id === (environments?.defaultEnv || state.project?.defaultEnv) && <Badge tone="blue">默认</Badge>}{'error' in row && !!row.error && <Badge tone="red">需修复</Badge>}<small>{row.address || '未填写地址'}</small></button>)}
          <Field title="环境名称"><input value={newId} placeholder="如 staging" disabled={locked} onChange={event => setNewId(event.target.value)} /></Field>
          <p className="twb-muted">使用字母、数字、下划线或短横线，创建后不可重命名。</p>
          <div className="twb-inline-actions"><button title={createReason || undefined} disabled={locked || !newId.trim() || !environments} onClick={() => { void operate('create', newId.trim(), { raw: 'variables: {}\nhttp:\n  base_url: ""\n  timeout: 10\ndb: {}\n' }) }}><Plus size={14} />新建</button><button title={copyReason || undefined} disabled={locked || !newId.trim() || !current || unsaved || !!current.document.error || !environments} onClick={() => { void operate('copy', newId.trim(), { sourceId: selected }) }}><Copy size={14} />复制当前</button></div>
        </aside>
        <div className="twb-env-editor">
          <div className="twb-env-context" role="status">
            <strong>{task ? '运行中' : '当前执行环境'} · {task ? task.env || '未记录' : state.filters.env || '未选择'}</strong>
            <span>默认 · {environments?.defaultEnv || state.project?.defaultEnv || '未设置'}</span>
            <span>编辑中 · {selected || '未选择'}</span>
          </div>
          {savedEnv && savedEnv === selected && !unsaved && <p className="twb-notice" role="status">环境已保存，请重新检查配置和服务。</p>}
          {task && <p className="twb-env-error" role="status">当前项目正在执行任务，完成或停止后可修改环境。</p>}
          {/* 抽屉内的失败提示与页面级 alert 共用同一文本时只保留就近的一条（系统测试 TP-07）。 */}
        {(error || state.error) && <p className="twb-env-error" role="alert">{error || state.error}</p>}
          {reading && <Loading label="正在读取环境…" />}
          {current && <>
            <div className="twb-section-head"><div><h3>{selected} {unsaved && <Badge tone="amber">未保存草稿</Badge>}</h3><p className="twb-muted">修改后保存生效。</p></div><button disabled={locked || reading} onClick={() => { void read(selected, true) }}><RefreshCw size={14} />{unsaved ? '放弃草稿并重新读取' : '重新读取'}</button></div>
            {current.document.error && <p className="twb-env-error" role="alert">配置格式有误，请在“高级配置”中修复。</p>}
            {unsaved && environments && environments.revision !== current.document.revision && <p className="twb-env-error" role="status">配置已在其他窗口更新。当前草稿仍保留，重新读取后可合并修改。</p>}
            <div className="twb-inline-actions"><button disabled={!!unsaved || locked || state.loading.includes('check')} onClick={() => { setSavedEnv(''); store.updateFilters({ env: selected }); void store.check(false) }}><Settings2 size={14} />配置检查</button><button disabled={!!unsaved || locked || state.loading.includes('check')} onClick={() => { setSavedEnv(''); store.updateFilters({ env: selected }); void store.check(true) }}><Radio size={14} />检查服务</button><span className="twb-muted">配置检查通过不代表服务已经连通。</span></div>
            {state.check?.env === selected && <section className="twb-env-check" role="status"><h3>{state.check.title} · <Status value={state.check.result.status} /></h3><p className="twb-muted">{state.check.probe ? '已检查服务连通性' : '配置检查'} · {state.check.at}</p>{[...state.check.result.errors, ...state.check.result.warnings, ...state.check.result.notes].map((message, index) => <div className="twb-inline-actions" key={index}><span>{checkText(message)}</span>{environmentCheckTab(message) === 'http' && <button type="button" onClick={event => {
              const target = current.document.error || !canForm ? 'advanced' : 'http'
              remember({ ...current, tab: target })
              event.currentTarget.ownerDocument.getElementById(tabGroup + '-' + target)?.focus()
            }}>{canForm && !current.document.error ? '前往 HTTP 设置' : '打开高级配置'}</button>}</div>)}{state.check.result.status.toLowerCase() !== 'pass' && state.check.result.errors.length > 0 ? <p className="twb-hint">修改并保存后重新检查。如果缺少环境变量，请先设置该变量；如果是服务连通失败，请确认服务已启动。</p> : null}<details><summary>查看检查证据</summary><pre>{state.check.result.json}</pre></details></section>}
            <div className="twb-env-tabs" role="tablist" aria-label="环境编辑内容">
              {tabs.map(tab => <button type="button" key={tab.id} id={tabGroup + '-' + tab.id}
                role="tab" tabIndex={current.tab === tab.id ? 0 : -1} aria-selected={current.tab === tab.id}
                aria-controls={panelId} onClick={() => remember({ ...current, tab: tab.id })}
                onKeyDown={event => {
                  const next = navigationTabTarget(tabs, tab.id, event.key)
                  if (!next) return
                  event.preventDefault()
                  remember({ ...current, tab: next.id })
                  event.currentTarget.ownerDocument.getElementById(tabGroup + '-' + next.id)?.focus()
                }}>{tab.label}</button>)}
            </div>
            {current.rawEdited && current.tab !== 'advanced' && <p className="twb-env-error">高级配置已修改，保存成功后可继续使用表单。</p>}
            <div id={panelId} role="tabpanel" aria-labelledby={tabGroup + '-' + current.tab} tabIndex={0}>
            <fieldset disabled={locked || reading || (!canForm && current.tab !== 'advanced')} className="twb-env-fields">
              {current.tab === 'variables' && <>
                <p className="twb-muted">自定义测试参数；嵌套值用点路径展示，复杂值请在高级配置中编辑。</p>
                {!mapping(data?.variables) ? <p className="twb-env-error">变量配置格式不正确，请到高级配置中编辑。</p> : <EnvironmentVariablesTable values={(data?.variables || {}) as Record<string, unknown>} disabled={locked || reading || !canForm} onChange={next => { if (data) changeData({ ...data, variables: next }) }} />}
              </>}
              {current.tab === 'accounts' && <>
                <p className="twb-muted">环境账号供检查项和用例引用；密码默认掩码显示。</p>
                {!mapping(data?.accounts) ? <p className="twb-env-error">账号配置格式不正确，请到高级配置中编辑。</p> : <EnvironmentAccountsTable accounts={(data?.accounts || {}) as Record<string, unknown>} disabled={locked || reading || !canForm} onChange={next => { if (data) changeData({ ...data, accounts: next }) }} />}
              </>}
              {current.tab === 'http' && (!mapping(data?.http) ? <p className="twb-env-error">HTTP 配置格式不正确，请到高级配置中编辑。</p> : <>
                <div className="twb-form-grid">
                  <Field title="服务地址"><input value={text(http.base_url)} disabled={!simple(http.base_url)} placeholder="http://localhost:8080 或 ${BASE_URL}" onChange={event => changeBaseUrl(event.target.value)} /></Field>
                  <Field title="HTTP 协议"><select disabled={!httpParts} value={httpParts?.protocol || ''} onChange={event => validate('url:protocol', () => field('http', 'base_url', withEnvironmentHttpPart(text(http.base_url), 'protocol', event.target.value)))}><option value="" disabled>通过完整服务地址设置</option><option value="http">http</option><option value="https">https</option></select></Field>
                  <ValidatedInput title="HTTP 主机" issue={validation['url:host']} value={httpParts?.host || ''} disabled={!httpParts} placeholder="localhost、[::1] 或 ${HOST}" onChange={value => validate('url:host', () => field('http', 'base_url', withEnvironmentHttpPart(text(http.base_url), 'host', value)), value)} />
                  <Field title="HTTP 端口"><input value={port} disabled={!httpParts} placeholder="8080 或 ${PORT}" aria-invalid={portInvalid} onChange={event => validate('url:port', () => field('http', 'base_url', withEnvironmentHttpPort(text(http.base_url), event.target.value)), event.target.value)} /></Field>
                  <ValidatedInput title="基础路径" issue={validation['url:path']} value={httpParts?.path || ''} disabled={!httpParts} placeholder="/api/v1" onChange={value => validate('url:path', () => field('http', 'base_url', withEnvironmentHttpPart(text(http.base_url), 'path', value)), value)} />
                  <Field title="超时时间（秒）"><input value={text(http.timeout)} disabled={!simple(http.timeout)} placeholder="10 或 ${TIMEOUT}" onChange={event => field('http', 'timeout', event.target.value, true)} /></Field>
                </div>
                <p className="twb-muted">完整 URL 占位符请直接修改服务地址或对应变量。</p>
                <h4>请求头</h4>{!mapping(http.headers) ? <p className="twb-env-error">请求头配置格式不正确，请到高级配置中编辑。</p> : <KeyValueEditor label="请求头" values={object(http.headers)} disabled={!canForm || locked} issue={name => validation[`headers:${name}`]} validate={(name, action, raw) => validate(`headers:${name}`, action, raw)} onChange={next => { if (data) changeData(updateEnvironmentSection(data, 'http', 'headers', next)) }} />}
                <h4>服务检查</h4>{!mapping(http.probe) ? <p className="twb-env-error">服务检查配置格式不正确，请在高级配置中修复。</p> : <div className="twb-form-grid">
                  <Field title="检查路径"><input value={text(probe.path)} disabled={!simple(probe.path)} placeholder="/health" onChange={event => { if (data) changeData({ ...data, http: updateEnvironmentSection(http, 'probe', 'path', event.target.value) }) }} /></Field>
                  <Field title="检查方法"><select value={text(probe.method)} disabled={!simple(probe.method)} onChange={event => { if (data) changeData({ ...data, http: updateEnvironmentSection(http, 'probe', 'method', event.target.value) }) }}><option value="">默认 GET</option>{!!probe.method && !['GET', 'HEAD'].includes(text(probe.method)) && <option value={text(probe.method)}>{text(probe.method)}（自定义值）</option>}<option value="GET">GET</option><option value="HEAD">HEAD</option></select></Field>
                  <ValidatedInput title="预期状态码" issue={validation['probe:status']} value={Array.isArray(probe.expected_status) ? probe.expected_status.join(', ') : text(probe.expected_status)} disabled={!simple(probe.expected_status) && !(Array.isArray(probe.expected_status) && probe.expected_status.every(simple))} placeholder="200, 204" onChange={value => validate('probe:status', () => { if (data) changeData({ ...data, http: withEnvironmentProbeStatuses(http, value) }) }, value)} />
                  <Field title="检查超时（秒）"><input value={text(probe.timeout)} disabled={!simple(probe.timeout)} placeholder="3" onChange={event => { if (data) changeData({ ...data, http: updateEnvironmentSection(http, 'probe', 'timeout', /^\d+(?:\.\d+)?$/.test(event.target.value) ? Number(event.target.value) : event.target.value) }) }} /></Field>
                  <Field title="允许检查重定向"><select value={probe.allow_redirects === undefined ? '' : text(probe.allow_redirects)} disabled={probe.allow_redirects !== undefined && typeof probe.allow_redirects !== 'boolean'} onChange={event => { if (data) changeData({ ...data, http: updateEnvironmentSection(http, 'probe', 'allow_redirects', event.target.value === 'true') }) }}><option value="" disabled>默认 false</option><option value="false">false</option><option value="true">true</option>{probe.allow_redirects !== undefined && typeof probe.allow_redirects !== 'boolean' && <option value={text(probe.allow_redirects)}>{text(probe.allow_redirects)}（自定义值）</option>}</select></Field>
                </div>}
                <p className="twb-muted">点击“检查服务”后才会发起实际请求。</p>
              </>)}
              {current.tab === 'db' && (!mapping(data?.db) ? <p className="twb-env-error">数据库配置格式不正确，请到高级配置中编辑。</p> : <>
                <div className="twb-form-grid">
                  <Field title="数据库类型"><select value={text(db.type)} disabled={!simple(db.type)} onChange={event => field('db', 'type', event.target.value)}><option value="">未设置（运行时默认 SQLite）</option>{!!db.type && !['sqlite', 'mysql', 'postgres', 'dm'].includes(text(db.type)) && <option value={text(db.type)}>{text(db.type)}（自定义值）</option>}<option value="sqlite">SQLite</option><option value="mysql">MySQL</option><option value="postgres">PostgreSQL</option><option value="dm">达梦 DM</option></select></Field>
                  <Field title={db.type === 'sqlite' ? 'SQLite 文件路径' : '数据库名称 / SQLite 文件路径'}><input value={text(db.database)} disabled={!simple(db.database)} placeholder={db.type === 'sqlite' ? 'data/test.db 或 :memory:' : 'database 或 ${DB_NAME}'} onChange={event => field('db', 'database', event.target.value)} /></Field>
                  {db.type !== 'sqlite' && ([['host', '数据库主机', 'localhost 或 ${DB_HOST}'], ['port', '数据库端口', '3306 或 ${DB_PORT}'], ['user', '数据库用户', ''], ['password', '数据库密码', '']] as const).map(([name, title, placeholder]) => <Field key={name} title={title}><input type="text" autoComplete="off" value={text(db[name])} disabled={!simple(db[name])} placeholder={placeholder} onChange={event => field('db', name, event.target.value, name === 'port')} /></Field>)}
                  {db.type === 'dm' && <Field title="达梦 server（优先于 host）"><input value={text(db.server)} disabled={!simple(db.server)} placeholder="${DB_SERVER}" onChange={event => field('db', 'server', event.target.value)} /></Field>}
                </div>
                <p className="twb-muted">复杂值请在高级配置中编辑。</p>
              </>)}
              {current.tab === 'advanced' && <Field title="高级配置"><textarea rows={24} spellCheck={false} value={current.raw} onChange={event => { setError(''); remember({ ...current, raw: event.target.value, dirty: true, rawEdited: true, validation: {} }) }} /></Field>}
            </fieldset></div>
            {Object.values(invalidFields).map((message, index) => <p key={index} className="twb-env-error" role="alert">{message}</p>)}
            <div className="twb-editor-footer"><div className="twb-inline-actions"><button disabled={locked || unsaved || isDefault || !!current.document.error || !environments} onClick={() => { void operate('default', selected) }}><Check size={14} />{isDefault ? '默认环境' : '设为默认'}</button><button disabled={locked || isDefault || rows.length <= 1 || !environments} className="twb-danger" aria-expanded={remove} onClick={() => setRemove(!remove)}><Trash2 size={14} />删除环境</button></div><button className="twb-primary" title={saveReason || undefined} disabled={locked || reading || !environmentDraftCanSave(current, portInvalid, invalidFields)} onClick={save}><Save size={14} />保存环境</button></div>
            {!!saveReason && unsaved && <p className="twb-hint" role="status">{saveReason}</p>}
            {remove && <div className="twb-env-error"><p>删除环境 {selected}？未保存的草稿也会丢失。</p><div className="twb-inline-actions"><button disabled={locked} onClick={() => { void operate('delete', selected) }}>确认删除 {selected}</button><button onClick={() => setRemove(false)}>取消</button></div></div>}

          </>}
        </div>
      </div>
  return embedded
    ? <div className="twb-env-page"><section className="twb-env-page-body" aria-labelledby="twb-env-title"><div className="twb-section-head"><div><h2 id="twb-env-title"><Settings2 size={18} />环境管理</h2></div></div>{body}</section></div>
    : <div className="twb-env-backdrop" onClick={event => { if (event.target === event.currentTarget && !busy) onClose?.() }}><section ref={dialog} className="twb-env-drawer" role="dialog" aria-modal="true" aria-labelledby="twb-env-title" tabIndex={-1}><div className="twb-section-head"><div><h2 id="twb-env-title"><Settings2 size={18} />环境管理</h2></div><button aria-label="关闭环境管理" disabled={busy} onClick={onClose}><X size={18} /></button></div>{body}</section></div>
}

function ValidatedInput({ title, value, issue, disabled, placeholder, onChange }: { title: string; value: string; issue?: FieldIssue; disabled?: boolean; placeholder?: string; onChange: (value: string) => boolean }) {
  return <Field title={title}><input value={issue?.raw ?? value} disabled={disabled} placeholder={placeholder} aria-invalid={!!issue} onChange={event => onChange(event.target.value)} /></Field>
}

const scalarType = (value: unknown): EnvironmentScalarType | 'complex' => typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'complex'
function ScalarEditor({ label, value, issue, onChange, validate }: { label: string; value: unknown; issue?: FieldIssue; onChange: (value: unknown) => void; validate: (action: () => void, raw?: string) => boolean }) {
  const type = scalarType(value)
  const raw = issue?.raw ?? text(value)
  const change = (raw: string) => { if (type !== 'complex') validate(() => onChange(environmentScalarValue(type, raw)), raw) }
  return <>
    <Field title={`${label}类型`}><select value={type} disabled={type === 'complex'} onChange={event => { const next = event.target.value as EnvironmentScalarType; const converted = issue?.raw ?? (next === 'boolean' ? String(value === true || value === 'true') : next === 'number' && (!text(value).trim() || !Number.isFinite(Number(value))) ? '0' : text(value)); validate(() => onChange(environmentScalarValue(next, converted)), converted) }}><option value="string">字符串</option><option value="number">数字</option><option value="boolean">布尔值</option>{type === 'complex' && <option value="complex">复杂值（高级配置）</option>}</select></Field>
    <Field title={`${label}的值`}>{type === 'boolean' ? <select value={text(value)} onChange={event => change(event.target.value)}><option value="true">true</option><option value="false">false</option></select> : <input value={raw} disabled={type === 'complex'} aria-invalid={!!issue} onChange={event => change(event.target.value)} />}</Field>
  </>
}
function KeyValueEditor({ label, values, disabled, onChange, issue, validate }: { label: string; values: EnvironmentData; disabled: boolean; onChange: (next: EnvironmentData) => void; issue: (name: string) => FieldIssue | undefined; validate: (name: string, action: () => void, raw?: string) => boolean }) {
  const [error, setError] = useState('')
  return <>
    <div className="twb-env-variables">{Object.entries(values).map(([name, value]) => <div className="twb-env-variable" key={name}><Field title={`${label}名`}><input value={name} readOnly /></Field><ScalarEditor label={`${label} ${name} `} value={value} issue={issue(name)} validate={(action, raw) => validate(name, action, raw)} onChange={value => onChange({ ...values, [name]: value })} /><button aria-label={`删除${label} ${name}`} onClick={() => { const next = { ...values }; delete next[name]; validate(name, () => onChange(next)) }}><Trash2 size={14} /></button></div>)}</div>
    <VariableAdder label={label} disabled={disabled} onAdd={(name, value) => { if (Object.prototype.hasOwnProperty.call(values, name)) { setError(`${label}名已存在。`); return false }; onChange({ ...values, [name]: value }); setError(''); return true }} />
    {error && <p className="twb-env-error" role="alert">{error}</p>}
  </>
}
function VariableAdder({ label, disabled, onAdd }: { label: string; disabled: boolean; onAdd: (name: string, value: unknown) => boolean }) {
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [type, setType] = useState<EnvironmentScalarType>('string')
  const [error, setError] = useState('')
  const add = () => {
    try { if (onAdd(name.trim(), environmentScalarValue(type, value))) { setName(''); setValue(type === 'boolean' ? 'false' : ''); setError('') } }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  return <><div className="twb-env-variable"><Field title={`新增${label}名`}><input value={name} disabled={disabled} onChange={event => setName(event.target.value)} /></Field><Field title={`${label}类型`}><select disabled={disabled} value={type} onChange={event => { const next = event.target.value as EnvironmentScalarType; setType(next); if (next === 'boolean') setValue('false') }}><option value="string">字符串</option><option value="number">数字</option><option value="boolean">布尔值</option></select></Field><Field title={`新增${label}值`}>{type === 'boolean' ? <select disabled={disabled} value={value} onChange={event => setValue(event.target.value)}><option value="false">false</option><option value="true">true</option></select> : <input value={value} disabled={disabled} onChange={event => setValue(event.target.value)} />}</Field><button disabled={disabled || !name.trim()} onClick={add}><Plus size={14} />添加{label}</button></div>{error && <p className="twb-env-error" role="alert">{error}</p>}</>
}
