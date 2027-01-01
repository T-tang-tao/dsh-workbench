import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Bot, Check, FileUp, Plus, Save, Search, Trash2, X } from 'lucide-react'
import type { ApiCase, ApiDefinition, BusinessScenario, ScenarioStep } from '../../shared/api.js'
import { Badge, Method, Priority, distinct, Empty, Field, Filters, Hint, IdListField, Loading, type ModuleProps } from '../ui.js'
import { matchesModule, matchesQuery } from '../projections.js'

type Editor = ({ kind: 'api'; asset: ApiDefinition } | { kind: 'api-case'; asset: ApiCase } | { kind: 'scenario'; asset: BusinessScenario }) & { existingId?: string }
const assertionPlaceholder = '[{"layer":"L1","expr":"http_status","op":"eq","value":200}]'
const stepAssertionPlaceholder = '[{"expr":"body.ok","op":"eq","value":true}]'
const apiDefault = (): ApiDefinition => ({ id: '', name: '', module: '', method: 'GET', path: '', requestSchemaJson: '{}', responseSchemaJson: '{}', source: 'manual', deprecated: false })
const caseDefault = (): ApiCase => ({ caseId: '', title: '', module: '', apiId: '', priority: 'P1', requirementIds: [], functionalCaseIds: [], inputJson: '{}', assertionsJson: '[]', reviewed: false, enabled: true })
const scenarioDefault = (): BusinessScenario => ({ caseId: '', title: '', module: '', priority: 'P1', requirementIds: [], functionalCaseIds: [], steps: [], cleanupSteps: [], variablesJson: '{}', reviewed: false, enabled: true })
const stepDefault = (sequence: number): ScenarioStep => ({ id: `step-${sequence}`, apiId: '', inputJson: '{}', extractsJson: '{}', assertionsJson: '[]' })
/** 新建接口时编号不能与现有接口重复：重复编号会让台账静默覆盖旧定义。返回空串表示可用。 */
export function apiIdConflict(apis: readonly ApiDefinition[], editor: Editor): string {
  if (editor.kind !== 'api' || editor.existingId) return ''
  const id = editor.asset.id.trim()
  return id && apis.some(api => api.id === id) ? `接口编号 ${id} 已存在；请改用其他编号，或从列表里编辑已有接口。` : ''
}

/** 编辑面板在资产卡上方：面板打开后按最近距离滚进可见区并聚焦首个可编辑字段，否则点击「新建接口」看起来没有任何反应。 */
export function revealEditorPanel(panel: HTMLElement | null, reduceMotion = false): void {
  if (!panel) return
  panel.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' })
  panel.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')?.focus({ preventScroll: true })
}

export function Automation(props: ModuleProps) {
  const { store, state, onAgent, navigate } = props
  const tab = state.automationTab === 'scenario' ? 'business' : 'api'
  const active = tab === 'business' ? 'scenario' : 'api'
  const partitions = [{ id: 'api', label: '接口测试' }, { id: 'scenario', label: '业务测试' }] as const
  const [editor, setEditor] = useState<Editor | undefined>(() => store.editorDraft<Editor | undefined>('automation-editor', undefined))
  const [replacement, setReplacement] = useState<{ editor?: Editor }>()
  const saving = useRef(false)
  const keepDraft = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (replacement) keepDraft.current?.focus() }, [replacement])
  const [importing, setImporting] = useState(false)
  const [fileError, setFileError] = useState('')
  const [reading, setReading] = useState(false)
  const readToken = useRef(0)
  useEffect(() => () => { readToken.current++ }, [state.filters.projectId])
  const pickFile = async (file: File) => {
    const token = ++readToken.current
    setReading(true)
    setFileError('')
    try {
      const text = await file.text()
      if (token !== readToken.current) return
      setContent(text)
      store.saveEditorDraft('openapi-content', text)
      store.clearOpenApiPreview()
    } catch {
      if (token === readToken.current) setFileError('文件读取失败，请重选或粘贴接口定义。')
    } finally {
      if (token === readToken.current) setReading(false)
    }
  }
  const [chosenApi, setChosenApi] = useState('')
  useEffect(() => { setChosenApi('') }, [state.filters.projectId])
  // 编号冲突要显示在编号输入框旁：只弹全局提示的话，用户不知道是哪个字段让保存没生效。
  const [idError, setIdError] = useState('')
  const [content, setContent] = useState(() => store.editorDraft('openapi-content', ''))
  useEffect(() => { void store.loadAutomation() }, [store, state.filters.projectId])
  const data = state.automation; const filter = store.viewFilter(`automation-${tab}`)
  // 接口定义表独立的搜索/模块筛选；启用状态筛选按分区独立保存（TS-04）。
  const [apiQuery, setApiQuery] = useState('')
  const [apiModule, setApiModule] = useState('')
  const [enabledFilters, setEnabledFilters] = useState<Record<string, string>>({})
  const enabledFilter = enabledFilters[tab] || ''
  const references = useMemo(() => {
    const cases = new Map<string,number>()
    const scenarios = new Map<string,number>()
    if (tab === 'api' && data) {
      for (const item of data.apiCases) cases.set(item.apiId, (cases.get(item.apiId) ?? 0) + 1)
      for (const item of data.scenarios) {
        // 同一场景的多次调用和清理步骤只计一次。
        const ids = new Set([...item.steps, ...item.cleanupSteps].map(step => step.apiId))
        for (const id of ids) scenarios.set(id, (scenarios.get(id) ?? 0) + 1)
      }
    }
    return { cases, scenarios }
  }, [data,tab])
  const apiRows = useMemo(() => (data?.apis || []).filter(api => matchesQuery([api.name, api.id, api.path, api.module], apiQuery) && (!apiModule || matchesModule(api.module, apiModule))), [data,apiQuery,apiModule])
  const savedAsset = editor?.kind === 'api' ? data?.apis.find(asset => asset.id === editor.existingId) : editor?.kind === 'api-case' ? data?.apiCases.find(asset => asset.caseId === editor.existingId) : editor ? data?.scenarios.find(asset => asset.caseId === editor.existingId) : undefined
  const editorSaved = !!savedAsset && JSON.stringify(savedAsset) === JSON.stringify(editor?.asset)
  const editorPanel = useRef<HTMLElement>(null)
  // 编辑面板固定在资产卡上方：只在用户主动新建/编辑时滚进可见区，输入框的 onChange 仍走 edit，不会每次按键都跳。
  const [revealTick, setRevealTick] = useState(0)
  const edit = (next?: Editor) => { setIdError(''); setEditor(next); next ? store.saveEditorDraft('automation-editor', next) : store.clearEditorDraft('automation-editor') }
  const activateEditor = (next?: Editor) => {
    setReplacement(undefined)
    if (next) setRevealTick(value => value + 1)
    edit(next)
  }
  const requestEditor = (next?: Editor) => {
    if (saving.current || state.loading.includes('save-automation')) return
    if (next?.existingId && next.kind === editor?.kind && next.existingId === editor?.existingId) {
      setRevealTick(value => value + 1)
      return
    }
    if (editor && !editorSaved) {
      setReplacement({ editor: next })
      setRevealTick(value => value + 1)
    } else {
      activateEditor(next)
    }
  }
  const open = (next: Editor) => requestEditor(next)
  useEffect(() => {
    if (!revealTick) return
    const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    revealEditorPanel(editorPanel.current, reduce)
  }, [revealTick])
  const related = tab === 'api' && apiRows.find(api => api.id === chosenApi)
  const rows = useMemo(() => (tab === 'api' ? data?.apiCases || [] : data?.scenarios || []).filter(item => (!related || ('apiId' in item && item.apiId === related.id)) && matchesQuery([item.caseId, item.title, item.module], filter.query) && (!filter.module || matchesModule(item.module, filter.module)) && (!filter.status || (filter.status === 'reviewed' ? item.reviewed : !item.reviewed)) && (!enabledFilter || (enabledFilter === 'enabled' ? item.enabled : !item.enabled))), [tab,data,related,filter,enabledFilter])
  const readyIds = useMemo(() => rows.filter(item => item.enabled && item.reviewed).map(item => item.caseId), [rows])
  const save = async () => {
    if (!editor || replacement || saving.current) return
    // 编号冲突在写盘前拦下：静默覆盖已有接口定义比报错更糟（F611）。
    const conflict = apiIdConflict(data?.apis || [], editor)
    if (conflict) { setIdError(conflict); return }
    saving.current = true
    try {
      const fields = editor.kind === 'api' ? ['requestSchemaJson', 'responseSchemaJson'] : editor.kind === 'api-case' ? ['inputJson', 'assertionsJson'] : ['variablesJson']
      for (const field of fields) JSON.parse((editor.asset as unknown as Record<string, string>)[field])
      if (editor.kind === 'scenario') for (const step of [...editor.asset.steps, ...editor.asset.cleanupSteps]) for (const field of ['inputJson', 'extractsJson', 'assertionsJson'] as const) JSON.parse(step[field])
      const saved = await store.saveAutomation(editor.kind, editor.asset)
      if (!saved) return
      // store 的成功回执固定是「自动化用例已保存。」，接口定义与业务场景按资产类型覆写。
      if (editor.kind !== 'api-case') store.notify(editor.kind === 'api' ? '接口定义已保存。' : '业务场景已保存。')
      edit(undefined)
    } catch (error) { store.fail(`JSON 配置无效：${error instanceof Error ? error.message : String(error)}`) } finally {
      saving.current = false
    }
  }
  return <div className="twb-module">
    <div className="twb-module-tabs" role="tablist" aria-label="接口与业务测试分区">{partitions.map((partition, index) => <button id={`twb-automation-tab-${partition.id}`} key={partition.id} role="tab" tabIndex={active === partition.id ? 0 : -1} aria-selected={active === partition.id} aria-controls="twb-automation-content" onKeyDown={event => { const next = event.key === 'ArrowRight' ? (index + 1) % partitions.length : event.key === 'ArrowLeft' ? (index + partitions.length - 1) % partitions.length : event.key === 'Home' ? 0 : event.key === 'End' ? partitions.length - 1 : -1; if (next >= 0) { event.preventDefault(); store.setAutomationTab(partitions[next].id); document.getElementById(`twb-automation-tab-${partitions[next].id}`)?.focus() } }} onClick={() => store.setAutomationTab(partition.id)}>{partition.label}</button>)}</div>
    {data && !editor && !importing && <aside className="twb-test-plan" aria-label="专项准备">
      <div><strong>{!data.apis.length ? '先接入接口定义' : !data.apiCases.length ? '准备接口用例' : !data.scenarios.length ? '串联业务场景' : '核对测试范围'}</strong>
        <p className="twb-muted">{data.apis.length} 个接口 · {data.apiCases.length} 条接口用例 · {data.scenarios.length} 个场景</p></div>
      <div className="twb-inline-actions">
      {!data.apis.length ? <button className="twb-primary" onClick={() => { store.setAutomationTab('api'); setImporting(true); store.clearOpenApiPreview() }}><FileUp size={14}/>选择接口资料</button>
        : <button className={readyIds.length ? undefined : 'twb-primary'} onClick={() => onAgent({
          objective: related ? `为接口 ${related.id} 核对并补齐测试方案` : '核对本项目的接口与业务场景，起草缺失的测试方案',
          caseIds: rows.map(item => item.caseId),
          expected: ['读取当前项目已有接口定义、用例与场景，说明覆盖缺口并复用已有编号', '提出正常和异常断言、测试数据、跨步骤变量及清理方案，缺少依据时列出待确认项', '只提供草案与预期结果，等待人工确认，不执行请求或修改评审状态'],
        })}><Bot size={14}/>让 Agent 补齐方案</button>}
      {readyIds.length > 0 && <button type="button" className="twb-primary" disabled={state.loading.includes('collect')}
        onClick={() => { void store.selectCaseIds(readyIds).then(accepted => { if (accepted) navigate('execution') }) }}>
        准备执行已评审{tab === 'api' ? '用例' : '场景'} ({readyIds.length})
      </button>}
      </div>
    </aside>}
    <div id="twb-automation-content" role="tabpanel" aria-labelledby={`twb-automation-tab-${active}`}>
      {editor && <section className="twb-editor-panel" ref={editorPanel} aria-label="编辑中的资产">
        <div className="twb-editor-toolbar">
          <div className="twb-editor-heading"><strong>{editor.kind === 'api' ? '接口定义' : editor.kind === 'api-case' ? '单接口用例' : '业务场景编排'}</strong><code>{('caseId' in editor.asset ? editor.asset.caseId : editor.asset.id) || '新建资产'}</code></div>
          <div className="twb-inline-actions">
            <button disabled={!editorSaved} title={editorSaved ? undefined : '保存后可交给 Agent 评审。'} onClick={() => onAgent({ objective: `评审${editor.kind === 'api' ? '接口定义' : '自动化用例'} ${'caseId' in editor.asset ? editor.asset.caseId : editor.asset.id}`, caseIds: 'caseId' in editor.asset ? [editor.asset.caseId] : [], expected: ['先读取已保存的接口与用例，保留编号和需求关联', '检查请求、步骤、数据提取、断言和清理流程，提出具体修改', '完成用例更新后报告证据，正式测试由工程师手动启动'] })}><Bot size={14} />准备 Agent 评审</button>
            <button className="twb-primary" disabled={!!replacement || state.loading.includes('save-automation')} onClick={() => { void save() }}><Save size={14} />保存</button>
            <button title="关闭编辑" aria-label="关闭编辑" disabled={state.loading.includes('save-automation')} onClick={() => requestEditor()}><X size={15} /></button>
          </div>
        </div>
        {replacement && <div className="twb-inline-actions twb-editor-discard" role="group" aria-label="未保存草稿">
          <span role="status">当前资产有未保存的草稿。</span>
          <button type="button" ref={keepDraft} onClick={() => setReplacement(undefined)}>保留草稿</button>
          <button type="button" className="twb-danger" onClick={() => activateEditor(replacement.editor)}>
            {replacement.editor ? '放弃并切换资产' : '放弃并关闭'}
          </button>
        </div>}
        <fieldset className="twb-editor-fields" disabled={!!replacement || state.loading.includes('save-automation')}>
          <AutomationEditor editor={editor} apis={data?.apis || []} onChange={edit} idError={idError} onClearIdError={() => setIdError('')} />
        </fieldset>
      </section>}
      {tab === 'api' && <section className="twb-asset-section"><div className="twb-section-head"><div><h2>接口定义<Hint text="管理接口定义，供单接口用例与业务场景引用。" /></h2></div><div className="twb-inline-actions"><button aria-expanded={importing} disabled={state.loading.includes('import-openapi')} onClick={() => { readToken.current++; setReading(false); setFileError(''); setImporting(!importing); store.clearOpenApiPreview() }}><FileUp size={14} />导入 OpenAPI</button><button onClick={() => open({ kind: 'api', asset: apiDefault() })}><Plus size={14} />新建接口</button></div></div>
        <div className="twb-asset-filters"><label className="twb-search"><Search size={15} /><input aria-label="搜索接口定义" value={apiQuery} placeholder="按名称、编号或路径搜索接口" onChange={event => setApiQuery(event.target.value)} /></label><select aria-label="按模块筛选接口定义" value={apiModule} onChange={event => setApiModule(event.target.value)}><option value="">全部模块</option>{distinct((data?.apis || []).map(api => api.module)).map(module => <option key={module} value={module}>{module}</option>)}</select></div>
        {importing && <div className="twb-editor"><label>选择 OpenAPI 文件 <input type="file" accept=".json,.yaml,.yml" disabled={state.loading.includes('import-openapi')} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void pickFile(file) }} /></label>
          {fileError && <p role="alert">{fileError}</p>}
          <Field title="OpenAPI JSON / YAML"><textarea rows={7} disabled={state.loading.includes('import-openapi')} value={content} onChange={event => { readToken.current++; setReading(false); setFileError(''); setContent(event.target.value); store.saveEditorDraft('openapi-content', event.target.value); store.clearOpenApiPreview() }} placeholder="粘贴 OpenAPI 3.x 定义" /></Field><div className="twb-inline-actions"><button disabled={reading || !content.trim() || state.loading.includes('import-openapi')} onClick={() => { void store.importOpenApi(content, false) }}><FileUp size={14} />预览变更</button>{state.openApiPreview && <button className="twb-primary" disabled={reading || state.openApiPreview.applied || !!state.openApiPreview.conflicts.length || !!state.openApiPreview.errors.length || state.loading.includes('import-openapi')} onClick={() => { void store.importOpenApi(content, true) }}><Check size={14} />确认应用</button>}</div>{state.openApiPreview && <div className="twb-import-preview" role="status"><p>冲突 {state.openApiPreview.conflicts.length} · 错误 {state.openApiPreview.errors.length} · 新增 {state.openApiPreview.added.length} · 更新 {state.openApiPreview.changed.length} · 移除 {state.openApiPreview.removed.length}</p>{(['added', 'changed', 'removed'] as const).map(kind => !!state.openApiPreview?.[kind].length && <p key={kind}>{({ added: '新增', changed: '更新', removed: '移除' })[kind]}：{state.openApiPreview[kind].join('、')}</p>)}{[...state.openApiPreview.errors, ...state.openApiPreview.conflicts].map((message, index) => <p className="twb-tone-amber" key={index}>{message}</p>)}</div>}</div>}
        {data?.apis.length ? (apiRows.length ? <div className="twb-table-scroll"><table><thead><tr><th>接口</th><th>请求</th><th>功能模块</th><th>引用</th><th /></tr></thead><tbody>{apiRows.map(api => <tr key={api.id} className={related && related.id === api.id ? 'twb-selected' : undefined}><td><strong>{api.name || api.id}</strong><code>{api.id}</code>{api.deprecated && <small><Badge>已停用</Badge></small>}</td><td><Method value={api.method} /><code>{api.path}</code></td><td>{api.module || '未分组'}</td><td><button type="button" aria-pressed={chosenApi === api.id} aria-label={'查看关联用例：' + (api.name || api.id)}
          onClick={() => setChosenApi(chosenApi === api.id ? '' : api.id)}>{references.cases.get(api.id) ?? 0} 个用例</button> · {references.scenarios.get(api.id) ?? 0} 场景</td><td><button className="twb-link" onClick={() => open({ kind: 'api', asset: { ...api }, existingId: api.id })}>编辑</button></td></tr>)}</tbody></table></div> : <Empty title="没有匹配的接口"><p>换个关键词或模块试试。</p></Empty>) : <Empty title="尚无接口定义"><p>新建接口或导入项目 OpenAPI 定义。</p></Empty>}
      </section>}
      <section className="twb-asset-section"><div className="twb-section-head"><div><h2>{tab === 'api' ? '单接口用例' : '业务场景'}<Hint text={tab === 'api' ? '为一个接口配置请求、断言与需求关联。' : '按顺序选择接口，配置响应变量和后续请求。'} /></h2></div><button className="twb-primary" onClick={() => open(tab === 'api' ? { kind: 'api-case', asset: { ...caseDefault(), apiId: related ? related.id : '' } } : { kind: 'scenario', asset: scenarioDefault() })}><Plus size={14} />{tab === 'api' ? '新建用例' : '新建场景'}</button></div>
        <Filters filter={filter} onChange={patch => store.setViewFilter(`automation-${tab}`, patch)} modules={distinct(rows.map(item => item.module))} statuses={[{ value: 'reviewed', label: '已评审' }, { value: 'pending-review', label: '待评审' }]} statusLabel="评审状态" extra={<select aria-label="按启用状态筛选" value={enabledFilter} onChange={event => setEnabledFilters(prev => ({ ...prev, [tab]: event.target.value }))}><option value="">全部启用状态</option><option value="enabled">已启用</option><option value="disabled">已停用</option></select>} />
        {related && <div className="twb-inline-actions"><strong>当前接口 · {related.name || related.id}</strong>
          <button onClick={() => setChosenApi('')}>查看全部接口用例</button></div>}
        {!data && state.loading.includes('automation') ? <Loading /> : !rows.length ? <Empty title={related ? '该接口下没有匹配用例' : tab === 'api' ? '尚无单接口用例' : '尚无业务场景'} /> : <div className="twb-table-scroll"><table><thead><tr><th>用例</th><th>功能模块 / 等级</th><th>{tab === 'api' ? '引用接口' : '步骤'}</th><th>状态</th><th>操作</th></tr></thead><tbody>{rows.map(item => <tr key={item.caseId}><td><strong>{item.title || item.caseId}</strong><code>{item.caseId}</code></td><td>{item.module || '未分组'}<small><Priority value={item.priority} /></small></td><td>{'apiId' in item ? <Badge tone="blue">{item.apiId}</Badge> : <Badge tone="purple">{item.steps.length} 个步骤 · 业务场景</Badge>}</td><td><span className={`twb-badge ${item.reviewed ? 'twb-tone-blue' : 'twb-tone-amber'}`}>{item.reviewed ? '已评审' : '待评审'}</span><small><Badge tone={item.enabled ? 'blue' : 'gray'}>{item.enabled ? '已启用' : '已停用'}</Badge></small></td><td><div className="twb-inline-actions"><button className="twb-link" onClick={() => open('apiId' in item ? { kind: 'api-case', asset: { ...item }, existingId: item.caseId } : { kind: 'scenario', asset: { ...item, steps: item.steps.map(step => ({ ...step })), cleanupSteps: item.cleanupSteps.map(step => ({ ...step })) }, existingId: item.caseId })}>编辑</button><button className="twb-link" disabled={!item.enabled || state.loading.includes('collect')} onClick={() => { void store.selectCaseIds([item.caseId]).then(accepted => { if (accepted) navigate('execution') }) }}>准备执行</button></div></td></tr>)}</tbody></table></div>}
      </section>
    </div>
    {!!data?.errors.length && <div className="twb-alert" role="alert"><strong>自动化用例检查问题</strong>{data.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!data?.warnings.length && <details className="twb-asset-warnings"><summary>数据提示 ({data.warnings.length})</summary>{data.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

export function AutomationEditor({ editor, apis, onChange, idError, onClearIdError }: { editor: Editor; apis: ApiDefinition[]; onChange: (next: Editor) => void; idError: string; onClearIdError: () => void }) {
  const asset = editor.asset
  const update = (patch: Record<string, unknown>) => onChange({ ...editor, asset: { ...asset, ...patch } } as Editor)
  // 分区页签参照 Postman / MeterSphere：请求行固定在上方，字段按「基本信息 / 请求 / 响应」分组，不再把所有 JSON 一次性铺满整页。
  const tabs = editor.kind === 'api'
    ? [{ id: 'basic', label: '基本信息' }, { id: 'request', label: '请求定义' }, { id: 'response', label: '响应定义' }]
    : editor.kind === 'api-case'
      ? [{ id: 'basic', label: '基本信息' }, { id: 'input', label: '请求覆盖' }, { id: 'assertions', label: '断言' }]
      : [{ id: 'basic', label: '基本信息' }, { id: 'variables', label: '初始变量' }, { id: 'steps', label: '业务步骤' }, { id: 'cleanup', label: '清理步骤' }]
  const [section, setSection] = useState(tabs[0].id)
  // 切换到另一份资产时回到第一个页签，避免上一份资产的页签停在下半页。
  useEffect(() => { setSection(tabs[0].id) }, [editor.kind, editor.existingId])
  const activeSection = tabs.some(tab => tab.id === section) ? section : tabs[0].id
  const selectTab = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length]
    setSection(next.id)
    document.getElementById(`twb-editor-tab-${next.id}`)?.focus()
  }
  return <div className="twb-editor twb-editor-structured">
    {editor.kind === 'api' ? <div className="twb-request-line">
      <select aria-label="请求方法" value={editor.asset.method} onChange={event => update({ method: event.target.value })}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(method => <option key={method}>{method}</option>)}</select>
      <input aria-label="接口路径" value={editor.asset.path} onChange={event => update({ path: event.target.value })} placeholder="/api/resource/{id}" />
    </div> : editor.kind === 'api-case' ? <div className="twb-request-line"><ApiSelector value={editor.asset.apiId} apis={apis} onChange={apiId => update({ apiId })} /></div> : null}
    <div className="twb-editor-tabs" role="tablist" aria-label="编辑分区">{tabs.map((tab, index) => <button id={`twb-editor-tab-${tab.id}`} key={tab.id} role="tab" tabIndex={activeSection === tab.id ? 0 : -1} aria-selected={activeSection === tab.id} aria-controls={`twb-editor-section-${tab.id}`} onClick={() => setSection(tab.id)} onKeyDown={event => { const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0; if (offset) { event.preventDefault(); selectTab(index + offset) } else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); selectTab(event.key === 'Home' ? 0 : tabs.length - 1) } }}>{tab.label}</button>)}</div>
    {activeSection === 'basic' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-basic" aria-labelledby="twb-editor-tab-basic"><div className="twb-form-grid">
      <Field title="唯一编号"><input value={'id' in asset ? asset.id : asset.caseId} aria-invalid={!!idError || undefined} aria-describedby={idError ? 'automation-id-error' : undefined} disabled={!!editor.existingId} onChange={event => { onClearIdError(); update({ ['id' in asset ? 'id' : 'caseId']: event.target.value }) }} required />{!!idError && <span className="twb-field-error" role="alert" id="automation-id-error">{idError}</span>}</Field>
      <Field title="名称"><input value={'name' in asset ? asset.name : asset.title} onChange={event => update({ ['name' in asset ? 'name' : 'title']: event.target.value })} required /></Field>
      <Field title="功能模块"><input value={asset.module} onChange={event => update({ module: event.target.value })} /></Field>
      {editor.kind === 'api' ? <label className="twb-check"><input type="checkbox" checked={editor.asset.deprecated} onChange={event => update({ deprecated: event.target.checked })} />停用此接口</label> : <><Field title="优先级"><select value={editor.asset.priority} onChange={event => update({ priority: event.target.value })}>{['P0', 'P1', 'P2'].map(priority => <option key={priority}>{priority}</option>)}</select></Field><IdListField title="需求编号" values={editor.asset.requirementIds} onChange={requirementIds => update({ requirementIds })} /><IdListField title="功能用例编号" values={editor.asset.functionalCaseIds} onChange={functionalCaseIds => update({ functionalCaseIds })} /><label className="twb-check"><input type="checkbox" checked={editor.asset.reviewed} onChange={event => update({ reviewed: event.target.checked })} />完成评审</label><label className="twb-check"><input type="checkbox" checked={editor.asset.enabled} onChange={event => update({ enabled: event.target.checked })} />启用</label></>}
    </div></div>}
    {editor.kind === 'api' && activeSection === 'request' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-request" aria-labelledby="twb-editor-tab-request"><JsonField title="请求 Schema JSON" value={editor.asset.requestSchemaJson} placeholder={'{"type":"object","properties":{"name":{"type":"string"}}}'} onChange={value => update({ requestSchemaJson: value })} /></div>}
    {editor.kind === 'api' && activeSection === 'response' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-response" aria-labelledby="twb-editor-tab-response"><JsonField title="响应 Schema JSON" value={editor.asset.responseSchemaJson} placeholder={'{"type":"object","properties":{"id":{"type":"integer"}}}'} onChange={value => update({ responseSchemaJson: value })} /></div>}
    {editor.kind === 'api-case' && activeSection === 'input' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-input" aria-labelledby="twb-editor-tab-input"><p className="twb-muted">请求覆盖支持 _path、_query、_headers、_json；路径参数在 _path 中填写。</p><JsonField title="请求覆盖 JSON" value={editor.asset.inputJson} placeholder={'{"_path":{"id":"123"},"_query":{"page":1},"_headers":{"X-Mode":"test"},"_json":{"name":"demo"}}'} onChange={value => update({ inputJson: value })} /></div>}
    {editor.kind === 'api-case' && activeSection === 'assertions' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-assertions" aria-labelledby="twb-editor-tab-assertions"><JsonField title="断言 JSON" value={editor.asset.assertionsJson} placeholder={assertionPlaceholder} onChange={value => update({ assertionsJson: value })} /></div>}
    {editor.kind === 'scenario' && activeSection === 'variables' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-variables" aria-labelledby="twb-editor-tab-variables"><JsonField title="场景初始变量 JSON" value={editor.asset.variablesJson} placeholder={'{"user_id":"demo"}'} onChange={value => update({ variablesJson: value })} /></div>}
    {editor.kind === 'scenario' && activeSection === 'steps' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-steps" aria-labelledby="twb-editor-tab-steps"><StepEditor label="业务步骤" steps={editor.asset.steps} apis={apis} onChange={steps => update({ steps })} /></div>}
    {editor.kind === 'scenario' && activeSection === 'cleanup' && <div className="twb-editor-section" role="tabpanel" id="twb-editor-section-cleanup" aria-labelledby="twb-editor-tab-cleanup"><StepEditor label="清理步骤" cleanup steps={editor.asset.cleanupSteps} apis={apis} onChange={cleanupSteps => update({ cleanupSteps })} /></div>}
  </div>
}
function ApiSelector({ value, apis, onChange }: { value: string; apis: ApiDefinition[]; onChange: (value: string) => void }) { return <Field title="引用接口"><select value={value} onChange={event => onChange(event.target.value)}><option value="">选择已登记接口</option>{value && !apis.some(api => api.id === value) && <option value={value}>缺失接口：{value}</option>}{apis.map(api => <option key={api.id} value={api.id} disabled={api.deprecated && api.id !== value}>{api.method} {api.path} · {api.name || api.id}{api.deprecated ? '（已停用）' : ''}</option>)}</select></Field> }
function JsonField({ title, value, onChange, placeholder }: { title: string; value: string; onChange: (value: string) => void; placeholder?: string }) { return <Field title={title}><textarea spellCheck={false} rows={5} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} /></Field> }
function StepEditor({ label, steps, apis, onChange, cleanup = false }: { label: string; steps: ScenarioStep[]; apis: ApiDefinition[]; onChange: (steps: ScenarioStep[]) => void; cleanup?: boolean }) {
  const update = (index: number, patch: Partial<ScenarioStep>) => onChange(steps.map((step, position) => position === index ? { ...step, ...patch } : step))
  const move = (index: number, direction: number) => { const next = [...steps]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; onChange(next) }
  const add = () => { let sequence = steps.length + 1; while (steps.some(step => step.id === `step-${sequence}`)) sequence++; onChange([...steps, stepDefault(sequence)]) }
  return <div className="twb-step-list"><div className="twb-inline-actions"><button onClick={add}><Plus size={14} />添加接口步骤</button></div>{steps.map((step, index) => <div className="twb-step" key={index}><div className="twb-step-heading"><strong>{index + 1}</strong><input aria-label={`${label} ${index + 1} 步骤编号`} value={step.id} onChange={event => update(index, { id: event.target.value })} /><div className="twb-inline-actions"><button title="上移步骤" aria-label="上移步骤" disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={14} /></button><button title="下移步骤" aria-label="下移步骤" disabled={index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button><button title="删除步骤" aria-label="删除步骤" onClick={() => onChange(steps.filter((_, position) => position !== index))}><Trash2 size={14} /></button></div></div><ApiSelector value={step.apiId} apis={apis} onChange={apiId => update(index, { apiId })} /><p className="twb-muted">{cleanup ? '清理步骤使用已提取的变量；需要验证时请新增业务步骤。' : '响应提取后的变量可在后续输入中引用。'} 可使用 {'{变量名}'} 引用，例如 {'{"_path":{"id":"{item_id}"}}'}。</p><div className="twb-form-grid twb-step-json"><JsonField title="请求覆盖 JSON" value={step.inputJson} placeholder={'{"_path":{"id":"{item_id}"},"_query":{"page":1},"_headers":{},"_json":{"name":"demo"}}'} onChange={inputJson => update(index, { inputJson })} />{!cleanup && <JsonField title="响应提取 JSON" value={step.extractsJson} placeholder={'{"item_id":"$.id"}'} onChange={extractsJson => update(index, { extractsJson })} />}{!cleanup && <JsonField title="断言 JSON" value={step.assertionsJson} placeholder={stepAssertionPlaceholder} onChange={assertionsJson => update(index, { assertionsJson })} />}</div></div>)}</div>
}
