import React, { useEffect, useState } from 'react'
import { Bot, CheckCheck, GitCompareArrows, KeyRound, Play, Save } from 'lucide-react'
import type { CredentialView, ImpactAnalysis, ImpactMapping, ImpactMatch, ImpactView, PlanRun, SourceConfig, VersionTestPlan } from '../../shared/api.js'
import { errorText, value } from '../api.js'
import { Badge, Empty, Field, Hint, IdListField, Loading, Status, formatTime, type ModuleProps, type Tone } from '../ui.js'

interface SourceDraft { source: SourceConfig; mappings: ImpactMapping[]; mappingsJson: string }
const defaultSource: SourceConfig = { url: '', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' }
/** 表单就近校验：返回每个字段自己的错误文案，空串表示通过（DEL-03）。 */
export function sourceDraftErrors(draft: SourceDraft): { url: string; branch: string; schedule: string; mappings: string } {
  const url = draft.source.url.trim()
  return {
    url: !url ? '' : /^https?:\/\/\S+$/i.test(url) ? '' : '远端 Git URL 需要以 http:// 或 https:// 开头，且不能带空格。',
    branch: draft.source.branch.trim() ? '' : '填写跟踪分支，例如 main。',
    schedule: draft.source.scheduleEnabled && !/^\d{2}:\d{2}$/.test(draft.source.scheduleTime) ? '开启每日检查后需要填写检查时间。' : '',
    mappings: (() => {
      let parsed: unknown
      try { parsed = JSON.parse(draft.mappingsJson) } catch { return '影响映射格式有误，应为 JSON 数组。' }
      if (!Array.isArray(parsed)) return '影响映射应为 JSON 数组，例如 [{"pattern":"src/**","moduleIds":["A1"]}]。'
      return mappingPatternWarning(parsed as { pattern?: string }[])
    })(),
  }
}
/** 计划最近一次运行的展示结论：只做映射，不读取或改写任何状态。 */
export function planRunOutcome(run?: PlanRun | null): { label: string; tone: Tone } {
  if (!run) return { label: '未执行', tone: 'gray' }
  if (run.state === 'completed' && run.archiveComplete) return run.effectivePass ? { label: '成功', tone: 'green' } : { label: '失败', tone: 'red' }
  if (run.state === 'failed' || run.state === 'incomplete') return { label: '失败', tone: 'red' }
  if (run.state === 'cancelled') return { label: '已中断', tone: 'amber' }
  return { label: '未完成', tone: 'gray' }
}
/** 影响映射 pattern 必须唯一：重复条目会在保存时相互覆盖（O618）。返回空串表示通过。 */
export function mappingPatternWarning(mappings: readonly { pattern?: string }[]): string {
  const trimmed = mappings.map(entry => (entry.pattern || '').trim())
  const blankIndex = trimmed.findIndex(pattern => !pattern)
  // 空白 pattern 不会命中任何路径，却会让「未映射文件」清零、掩盖真实影响范围，必须拒绝。
  if (blankIndex >= 0) return `影响映射第 ${blankIndex + 1} 条缺少 pattern；每条映射都要写文件路径 pattern，例如 src/auth/**。`
  const patterns = trimmed.filter(Boolean)
  const duplicate = patterns.find((pattern, index) => patterns.indexOf(pattern) !== index)
  return duplicate ? `影响映射存在重复 pattern：${duplicate}；请合并成一条后再保存。` : ''
}
/** Agent 建议落成映射条目的唯一形状；预览与写入共用，避免两处拼出不一致的 JSON。 */
export function mappingEntryOf(suggestion: ImpactMatch): ImpactMapping {
  return { pattern: suggestion.path.trim(), moduleIds: [...suggestion.moduleIds], requirementIds: [...suggestion.requirementIds], caseIds: [...suggestion.caseIds], apiIds: [...suggestion.apiIds] }
}
/** 采纳建议：同 pattern 合并字段集，没有则追加；不产生重复 pattern。 */
export function mergeSuggestion(mappings: readonly ImpactMapping[], suggestion: ImpactMatch): ImpactMapping[] {
  const entry = mappingEntryOf(suggestion)
  if (!entry.pattern) return [...mappings]
  const union = (left: readonly string[], right: readonly string[]) => [...new Set([...left, ...right])]
  const existing = mappings.find(mapping => mapping.pattern === entry.pattern)
  if (!existing) return [...mappings, entry]
  return mappings.map(mapping => mapping.pattern === entry.pattern ? { pattern: entry.pattern, moduleIds: union(mapping.moduleIds, entry.moduleIds), requirementIds: union(mapping.requirementIds, entry.requirementIds), caseIds: union(mapping.caseIds, entry.caseIds), apiIds: union(mapping.apiIds, entry.apiIds) } : mapping)
}
/** 仓库检查状态：优先用 checks；没有时以最近一次分析兜底，避免已有分析却显示「尚未分析 / 未建立」。 */
export function lastCheckSummary(impact?: ImpactView): { label: string; checked: string; detail: string } {
  const checks = (impact as (ImpactView & { checks?: unknown[] }) | undefined)?.checks
  const analyses = impact?.analyses || []
  const latest = analyses.length ? analyses.reduce((left, right) => right.createdAt > left.createdAt ? right : left) : undefined
  if (!checks?.length && latest) return { label: '最近分析', checked: formatTime(latest.createdAt) || latest.createdAt, detail: `${latest.files.length} 文件 · ${latest.unmapped.length} 未映射` }
  return { label: '上次检查', checked: impact?.lastAttemptAt || impact?.lastSuccessAt || '尚未分析', detail: `当前进度 ${impact?.cursor ? impact.cursor.slice(0, 12) : '未建立'}` }
}

/** 已审阅计划再点「保存草稿」会退回 draft：先确认，不静默降级（F619）。 */
export const REVIEW_SAVE_CONFIRM = '保存后计划会回到草稿，需要重新审阅。确认保存？'
export function saveDraftNeedsReview(plan?: VersionTestPlan): boolean { return plan?.status === 'reviewed' }
export function Changes(props: ModuleProps) {
  const { store, state } = props
  const [draft, setDraft] = useState<SourceDraft>(() => store.editorDraft('source-config', { source: defaultSource, mappings: [], mappingsJson: '[]' }))
  const [base, setBase] = useState('')
  const [username, setUsername] = useState('')
  const [token, setToken] = useState('')
  const [credential, setCredential] = useState<CredentialView>()
  const [savingCredential, setSavingCredential] = useState(false)
  const impact = state.impact; const projectId = state.filters.projectId
  // impact.errors 里带一条 lastError 的副本：它已经由下方「上次更新检查未完成」单独展示，
  // 同一句话在两块告警里各出现一次会让人以为是两个问题。
  const checkErrors = (impact?.errors || []).filter(message => message !== impact?.lastError)
  const checkSummary = lastCheckSummary(impact)
  const persistedUrl = impact?.source.url || ''
  const draftUrlIsPersisted = !!draft.source.url.trim() && draft.source.url.trim() === persistedUrl
  // 改了 URL / 分支 / 检查计划 / 映射规则但还没点「保存配置」时，界面上要能看出来，
  // 否则用户会以为改动已经生效，或者在令牌区看到「先保存当前仓库配置」而误判。
  const unsaved = !!impact && (
    draft.source.url.trim() !== persistedUrl ||
    draft.source.branch.trim() !== (impact.source.branch || '') ||
    !!draft.source.scheduleEnabled !== !!impact.source.scheduleEnabled ||
    draft.source.scheduleTime !== (impact.source.scheduleTime || '') ||
    draft.mappingsJson.trim() !== JSON.stringify(impact.mappings, null, 2).trim()
  )
  useEffect(() => { void store.loadImpact() }, [store, projectId])
  // 校验就近显示在字段旁：只把错误丢进页头横幅，用户得自己猜是哪个输入框的问题（DEL-03）。
  const fieldErrors = sourceDraftErrors(draft)
  const urlError = fieldErrors.url
  const branchError = fieldErrors.branch
  const scheduleError = fieldErrors.schedule
  const mappingsError = fieldErrors.mappings
  const blocking = urlError || branchError || scheduleError || mappingsError || (!draft.source.url.trim() ? '填写远端 Git URL 后才能保存。' : '')
  useEffect(() => {
    if (!impact) return
    const fresh = { source: impact.source, mappings: impact.mappings, mappingsJson: JSON.stringify(impact.mappings, null, 2) }
    setDraft(store.editorDraft('source-config', fresh))
  }, [impact?.revision, store])
  useEffect(() => {
    setCredential(undefined); setToken(''); setUsername('')
    let active = true
    if (persistedUrl) void value(store.api.repositoryCredential(projectId)).then(result => { if (active) setCredential(result) }).catch(error => { if (active) store.fail(error) })
    return () => { active = false }
  }, [store, projectId, persistedUrl])
  const change = (patch: Partial<SourceDraft>) => { const next = { ...draft, ...patch }; setDraft(next); store.saveEditorDraft('source-config', next) }
  const sourceChange = (patch: Partial<SourceConfig>) => { if (patch.url !== undefined && patch.url !== draft.source.url) { setToken(''); setUsername('') }; change({ source: { ...draft.source, ...patch } }) }
  const parseMappings = (raw: string): unknown => {
    // JSON.parse 的 SyntaxError 是英文原文（"Expected property name or '}' ..."），
    // 直接冒到页面上会和同卡里其它中文校验混成两种语言，这里统一成本地文案。
    try { return JSON.parse(raw) } catch { throw new Error('影响映射格式有误，应为 JSON 数组。') }
  }
  const saveConfig = async () => { try { const mappings = parseMappings(draft.mappingsJson); if (!Array.isArray(mappings)) throw new Error('影响映射格式有误，应为 JSON 数组。'); const warning = mappingPatternWarning(mappings as { pattern?: string }[]); if (warning) throw new Error(warning); if (await store.configureSource({ source: draft.source, mappings })) store.clearEditorDraft('source-config') } catch (error) { store.fail(error) } }
  // 采纳 Agent 建议：并入当前草稿的映射再整份保存；保存失败时草稿保留，用户可继续调整。
  const applySuggestion = async (suggestion: ImpactMatch) => {
    try {
      const mappings = parseMappings(draft.mappingsJson)
      if (!Array.isArray(mappings)) throw new Error('影响映射应为 JSON 数组，例如 [{"pattern":"src/**","moduleIds":["A1"]}]。')
      if (await store.configureSource({ source: draft.source, mappings: mergeSuggestion(mappings as ImpactMapping[], suggestion) })) { store.clearEditorDraft('source-config'); store.notify('已应用 1 条建议到影响映射，请重新分析。') }
    } catch (error) { store.fail(error) }
  }
  const saveCredential = async () => {
    if (!draftUrlIsPersisted) { store.fail(new Error('请先保存当前远端仓库配置，再保存该仓库的令牌。')); return }
    setSavingCredential(true)
    const savedProject = projectId; const savedUrl = persistedUrl
    try { const result = await value(store.api.setRepositoryCredential({ projectId, remoteUrl: savedUrl, username, token })); if (store.getSnapshot().filters.projectId === savedProject && store.getSnapshot().impact?.source.url === savedUrl) { setCredential(result); setToken(''); setUsername(''); const current = store.editorDraft('source-config', draft); if (current.source.url.trim() === savedUrl) { const next = { ...current, source: { ...current.source, credentialId: result.credentialId } }; setDraft(next); store.saveEditorDraft('source-config', next) }; // 绑定令牌会推进 impact 的 revision；不刷新的话下一次「保存配置」会拿旧 expectedRevision 报版本冲突。
        // 必须等新的 revision 到手再提示成功：只是发起刷新的话，用户立刻点「保存配置」仍会拿旧 expectedRevision 报版本冲突。
        await store.loadImpact(true); store.notify('令牌已加密保存；点击“保存配置”后生效。') } }
    catch (error) { if (store.getSnapshot().filters.projectId === savedProject) store.fail(error) } finally { setSavingCredential(false) }
  }
  return <div className="twb-module">
    <div className="twb-work-next"><strong>变更范围</strong> · {persistedUrl ? impact?.source.branch || '默认分支' : '请先配置远端仓库'} · {checkSummary.detail}</div>
    <details className="twb-source-settings" open={!persistedUrl || !!impact?.lastError || unsaved || undefined}>
      <summary>远端连接与映射 {unsaved ? '· 未保存' : ''}</summary>
    <section className="twb-asset-section"><div className="twb-section-head"><div><h2><GitCompareArrows size={18} />远端代码仓库<Hint text="检查远端提交，生成影响分析和版本计划草稿。" /></h2></div><div className="twb-inline-actions">{!!blocking && <span className="twb-muted" role="status">{blocking}</span>}{unsaved && <span className="twb-tone-amber" role="status">有未保存的配置修改</span>}<button className="twb-primary" disabled={state.loading.includes('save-source') || !!blocking} onClick={() => { void saveConfig() }}><Save size={14} />保存配置</button></div></div><div className="twb-editor"><div className="twb-form-grid"><Field title="远端 Git URL"><input value={draft.source.url} aria-invalid={!!urlError} onChange={event => sourceChange({ url: event.target.value })} placeholder="https://git.example.com/team/project.git" />{!!urlError && <span className="twb-field-error" role="alert">{urlError}</span>}</Field><Field title="跟踪分支"><input value={draft.source.branch} aria-invalid={!!branchError} onChange={event => sourceChange({ branch: event.target.value })} />{!!branchError && <span className="twb-field-error" role="alert">{branchError}</span>}</Field><label className="twb-check"><input type="checkbox" checked={draft.source.scheduleEnabled} onChange={event => sourceChange({ scheduleEnabled: event.target.checked })} />每日检查更新</label><Field title="检查时间（本机时区）"><input type="time" value={draft.source.scheduleTime} aria-invalid={!!scheduleError} onChange={event => sourceChange({ scheduleTime: event.target.value })} />{!!scheduleError && <span className="twb-field-error" role="alert">{scheduleError}</span>}</Field></div><p className="twb-muted">工作台运行期间会按时检查远端更新；关闭期间产生的提交会在下次启动后继续检查。</p><details className="twb-mapping-editor"><summary>影响映射（高级） · {impact?.mappings.length ?? 0} 条</summary><Field title="映射规则 JSON"><textarea aria-label="映射规则 JSON" aria-invalid={!!mappingsError} spellCheck={false} rows={7} value={draft.mappingsJson} onChange={event => change({ mappingsJson: event.target.value })} placeholder={'[{"pattern":"src/auth/**","moduleIds":["auth"],"requirementIds":["REQ-1"],"caseIds":["CASE-1"],"apiIds":[]}]'} />{!!mappingsError && <span className="twb-field-error" role="alert">{mappingsError}</span>}</Field></details></div>
      <div className="twb-credential"><div><h3><KeyRound size={15} />加密令牌</h3><p className={credential?.configured ? 'twb-tone-blue' : 'twb-muted'}>{!draftUrlIsPersisted ? '先保存当前仓库配置，再配置该仓库的令牌。' : credential?.message || (credential?.configured ? '已配置凭据' : '尚未配置独立令牌')}</p></div><Field title="Git 用户名"><input autoComplete="off" value={username} onChange={event => setUsername(event.target.value)} placeholder="用户名 / oauth2" /></Field><Field title="访问令牌"><input type="password" autoComplete="new-password" value={token} onChange={event => setToken(event.target.value)} placeholder="输入新令牌以保存或更新" /></Field><button disabled={!draftUrlIsPersisted || !token.trim() || savingCredential} title={!draftUrlIsPersisted ? '先保存仓库配置，再保存令牌。' : !token.trim() ? '先输入访问令牌。' : undefined} onClick={() => { void saveCredential() }}><Save size={14} />保存令牌</button></div>
    </section></details>
    <section className="twb-asset-section">
      <div className="twb-analysis-toolbar"><Field title="比较起点（可选提交）"><input value={base} onChange={event => setBase(event.target.value)} placeholder={impact?.cursor ? impact.cursor.slice(0, 12) : '默认从当前跟踪范围开始'} /></Field><button className="twb-primary" disabled={!impact?.source.url || state.loading.includes('analyze')} title={!impact?.source.url ? '先保存远端仓库配置，才能分析变更。' : undefined} onClick={() => { void store.analyzeChanges(base.trim() || undefined) }}><Play size={14} />{state.loading.includes('analyze') ? '正在分析…' : '手动分析'}</button><div className="twb-scan-status"><span>{checkSummary.label} {checkSummary.checked}</span><code>{checkSummary.detail}</code></div></div>
      {!!impact?.lastError && <div className="twb-alert"><strong>上次更新检查未完成</strong><p>{errorText(impact.lastError)}</p></div>}
    </section>
    {!impact && state.loading.includes('impact') ? <Loading label="正在读取代码分析与测试计划…" /> : <>
      <section className="twb-asset-section"><div className="twb-section-head"><h2>提交影响分析</h2><span className="twb-muted">{impact ? impact.analyses.length + ' 次分析' : '分析记录待读取'}</span></div>{!impact ? (state.loading.includes('impact') ? <Loading label="正在读取分析记录…" /> : <Empty title="暂未读取分析记录" action={<button type="button" onClick={() => { void store.loadImpact(true) }}>重新读取</button>} />) : !impact.analyses.length ? <Empty title="尚无提交分析"><p>保存仓库配置后开始分析，或开启每日检查。</p></Empty> : <div className="twb-object-list">{impact.analyses.map(analysis => <Analysis key={analysis.id} analysis={analysis} {...props} onApplySuggestion={applySuggestion} />)}</div>}</section>
      <Plans {...props} />
    </>}
    {!!checkErrors.length && <div className="twb-alert" role="alert"><strong>数据检查问题</strong>{checkErrors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!impact?.warnings.length && <details className="twb-asset-warnings"><summary>检查提示 ({impact.warnings.length})</summary>{impact.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

export function Analysis({ analysis, onAgent, onApplySuggestion }: ModuleProps & { analysis: ImpactAnalysis; onApplySuggestion: (suggestion: ImpactMatch) => Promise<void> }) {
  // 采纳/忽略按建议条目记录：同一条建议只能操作一次，忽略后不再占版面。
  const [ignored, setIgnored] = useState<string[]>([])
  const [applying, setApplying] = useState('')
  const suggestions = analysis.suggestions.map((match, index) => ({ match, key: `${match.path}:${index}` })).filter(entry => !ignored.includes(entry.key))
  const apply = async (key: string, match: ImpactMatch) => { setApplying(key); try { await onApplySuggestion(match) } finally { setApplying('') } }
  return <details className="twb-object"><summary><div className="twb-object-heading"><strong>{analysis.summary || '提交影响分析'}</strong><small>{analysis.createdAt}</small></div><div className="twb-flags"><Status value={analysis.status} />{analysis.delayed && <span className="twb-badge twb-tone-amber">延迟分析</span>}<span className="twb-muted">{analysis.files.length} 文件 · {analysis.unmapped.length} 未映射</span></div></summary><div className="twb-object-body"><details className="twb-identity"><summary>分析信息</summary><code>{analysis.id}</code><span>{analysis.base} → {analysis.head}</span></details>{analysis.diffPreview && <details className="twb-diff-preview"><summary>差异摘要{analysis.diffTruncated ? ' · 内容较多' : ''}</summary><p className="twb-muted">摘要用于快速查看，完整内容请到远端提交中核对。</p><pre>{analysis.diffPreview}</pre></details>}<h3>提交范围</h3>{analysis.commits.map(commit => <p key={commit.sha}><code>{commit.sha.slice(0, 12)}</code> {commit.subject}</p>)}<h3>变更文件</h3><ul>{analysis.files.map(file => <li key={file.path}><code>{file.status}</code> {file.path}</li>)}</ul><h3>路径关联结果</h3>{analysis.matches.length ? analysis.matches.map((match, index) => <div className="twb-impact-match" key={`${match.path}:${index}`}><Badge tone="blue">路径规则命中</Badge><code>{match.path}</code><span>模块 {match.moduleIds.join('、') || '—'} · 需求 {match.requirementIds.join('、') || '—'} · 用例 {match.caseIds.join('、') || '—'} · API {match.apiIds.join('、') || '—'}</span><small>{match.rationale}</small></div>) : <p className="twb-muted">没有命中路径关联规则。</p>}<h3>Agent 建议</h3>{suggestions.length ? suggestions.map(({ match, key }) => <div className="twb-impact-match" key={key}><Badge tone="purple">Agent 推断建议</Badge><code>{match.path}</code><span>{[...match.moduleIds, ...match.requirementIds, ...match.caseIds, ...match.apiIds].join('、')}</span><small>Agent 推断 · {match.rationale}</small><pre className="twb-source">{JSON.stringify(mappingEntryOf(match), null, 2)}</pre><div className="twb-inline-actions"><button className="twb-link" disabled={applying === key || !match.path.trim()} title={!match.path.trim() ? '该建议没有可写入映射的 pattern。' : undefined} onClick={() => { void apply(key, match) }}>{applying === key ? '正在应用…' : '应用到映射'}</button><button className="twb-link" disabled={applying === key} onClick={() => setIgnored(previous => [...previous, key])}>忽略</button></div></div>) : <p className="twb-muted">暂无 Agent 建议。</p>}<h3>尚未关联的文件</h3>{analysis.unmapped.length ? <ul className="twb-tone-amber">{analysis.unmapped.map(path => <li key={path}><code>{path}</code></li>)}</ul> : <p className="twb-tone-blue">所有变更文件均有映射或建议。</p>}<div className="twb-object-actions"><button onClick={() => onAgent({ objective: `分析远端提交 ${analysis.base}..${analysis.head} 的测试影响并补充建议`, analysisId: analysis.id, sources: analysis.unmapped, expected: ['查看提交差异和影响范围。信息不足时请明确说明，并补充可核验的依据。', '判断尚未关联的文件会影响哪些模块、需求、接口和用例，记录影响建议与判断依据。', '补充版本测试计划草稿；正式执行仍由工程师启动，脚本更新前需先审阅计划。'] })}><Bot size={15} />分析未覆盖项</button></div></div></details>
}

function Plans(props: ModuleProps) {
  const { store, state, navigate, onAgent } = props
  const plans = state.impact?.plans || []
  const [selected, setSelected] = useState<string>(() => store.editorDraft('selected-plan', ''))
  const [draft, setDraft] = useState<VersionTestPlan | undefined>(() => store.editorDraft<VersionTestPlan | undefined>('plan-editor', undefined))
  const [archiveAsk, setArchiveAsk] = useState(false)
  // 已审阅计划直接「保存草稿」会静默退回 draft：必须先说明后果再让用户确认（F619）。
  const [reviewAsk, setReviewAsk] = useState(false)
  const current = plans.find(plan => plan.id === selected)
  const edit = (plan: VersionTestPlan) => { setSelected(plan.id); setDraft({ ...plan }); store.saveEditorDraft('selected-plan', plan.id); store.saveEditorDraft('plan-editor', { ...plan }) }
  const change = (patch: Partial<VersionTestPlan>) => { if (!draft || draft.status === 'archived') return; const next = { ...draft, ...patch, status: 'draft' as const, reviewedAt: '' }; setDraft(next); store.saveEditorDraft('plan-editor', next) }
  const save = async (review: boolean) => { if (!draft || draft.status === 'archived') return; const next = { ...draft, status: review ? 'reviewed' as const : 'draft' as const, reviewedAt: review ? new Date().toISOString() : '' }; if (await store.savePlan(next)) { setDraft(store.getSnapshot().impact?.plans.find(plan => plan.id === next.id)); store.clearEditorDraft('plan-editor') } }
  // 运行投影字段随每次运行变化；把它们算进审阅比较会让已审阅计划在运行完成后变回「未审阅」。
  const comparable = (plan?: VersionTestPlan): string => { if (!plan) return ''; const copy: Record<string, unknown> = { ...plan }; delete copy.runIds; delete copy.latestRun; return JSON.stringify(copy) }
  const reviewed = current?.status === 'reviewed' && draft?.status === 'reviewed' && comparable(current) === comparable(draft)
  return <section className="twb-asset-section"><div className="twb-section-head"><h2>版本测试计划<Hint text="计划审阅后可委托更新脚本，执行由工程师手动启动。" /></h2></div>{!plans.length ? <Empty title="尚无版本测试计划"><p>计划由提交影响分析派生：保存远端仓库配置后点击「手动分析」，生成的分析可产出版本测试计划草稿。</p></Empty> : <div className="twb-table-scroll" role="region" aria-label="版本测试计划列表" tabIndex={0}><table><thead><tr><th>计划</th><th>版本</th><th>状态</th><th>自动化 / 手工</th><th>最近执行</th><th /></tr></thead><tbody>{plans.map(plan => <tr key={plan.id}><td><strong>{plan.name || plan.id}</strong><code>{plan.id}</code></td><td><code>{plan.version}</code></td><td><Status value={plan.status} /></td><td>{plan.caseIds.length} / {plan.manualCaseIds.length}</td><td><Badge tone={planRunOutcome(plan.latestRun).tone}>{planRunOutcome(plan.latestRun).label}</Badge></td><td><button className="twb-link" onClick={() => edit(plan)}>审阅计划</button></td></tr>)}</tbody></table></div>}
    {draft && <div className="twb-editor"><div className="twb-section-head"><h3>{draft.name || '未命名计划'}</h3><details className="twb-identity"><summary>计划信息</summary><code>{draft.id}</code><code>{draft.analysisId}</code></details></div>{draft.status === 'archived' && <p className="twb-muted" role="status">计划已归档，仅可查看；如需继续跟进，请基于新的提交分析生成新计划。</p>}{current && draft && current.status === 'reviewed' && draft.status !== 'reviewed' && <p className="twb-tone-amber" role="status">已修改未保存的内容，保存后需重新审阅。</p>}<fieldset className="twb-plan-fields" disabled={draft.status === 'archived'}><div className="twb-form-grid"><Field title="计划名称"><input value={draft.name} onChange={event => change({ name: event.target.value })} /></Field><Field title="版本"><input value={draft.version} onChange={event => change({ version: event.target.value })} /></Field><IdListField title="自动化用例编号" values={draft.caseIds} onChange={caseIds => change({ caseIds })} /><IdListField title="手工功能用例编号" values={draft.manualCaseIds} onChange={manualCaseIds => change({ manualCaseIds })} /><IdListField title="需求编号" values={draft.requirementIds} onChange={requirementIds => change({ requirementIds })} /><IdListField title="接口定义编号" values={draft.apiIds} onChange={apiIds => change({ apiIds })} /></div><Field title="测试目标与审阅备注"><textarea rows={4} value={draft.notes} onChange={event => change({ notes: event.target.value })} /></Field></fieldset>{state.error && <p className="twb-field-error" role="alert">{state.error}</p>}<div className="twb-editor-footer"><button disabled={state.loading.includes('save-plan') || draft.status === 'archived'} title={draft.status === 'archived' ? '计划已归档，不能再修改。' : undefined} onClick={() => { if (saveDraftNeedsReview(draft) || saveDraftNeedsReview(current)) setReviewAsk(true); else void save(false) }}><Save size={14} />{state.loading.includes('save-plan') ? '正在保存…' : '保存草稿'}</button><button disabled={state.loading.includes('save-plan') || draft.status === 'archived'} onClick={() => { void save(true) }}><CheckCheck size={14} />{state.loading.includes('save-plan') ? '正在保存…' : '确认完成审阅'}</button><button disabled={!reviewed} title={reviewed ? undefined : '计划需先完成审阅，才能委托 Agent 更新脚本。'} onClick={() => onAgent({ objective: `根据已审阅版本测试计划 ${draft.id} 更新自动化脚本`, planId: draft.id, analysisId: draft.analysisId, caseIds: draft.caseIds, requirementIds: draft.requirementIds, expected: ['核对计划仍为已审阅状态，读取提交差异和影响依据', '更新计划范围内 单接口用例、业务场景或 Python 测试，保留步骤、断言和编号', '完成配置检查和用例收集，报告变更；正式测试等待工程师手动启动'] })}><Bot size={14} />交给 Agent 更新脚本</button><button className="twb-primary" disabled={!reviewed || !draft.caseIds.length || state.loading.includes('collect')} title={!reviewed ? '计划需先完成审阅。' : !draft.caseIds.length ? '计划里还没有自动化用例编号。' : undefined} onClick={() => { void store.selectCaseIds(draft.caseIds, { id: draft.id, name: draft.name }).then(accepted => { if (accepted) navigate('execution') }) }}><Play size={14} />准备手动执行</button>{reviewAsk && <><span className="twb-muted" role="status">{REVIEW_SAVE_CONFIRM}</span><button className="twb-link" disabled={state.loading.includes('save-plan')} onClick={() => { setReviewAsk(false); void save(false) }}>确认保存</button><button className="twb-link" onClick={() => setReviewAsk(false)}>取消</button></>}{current?.status !== 'archived' && (archiveAsk ? <><span className="twb-muted" role="status">归档后不能再开启，确认归档？</span><button className="twb-link" disabled={state.loading.includes('save-plan')} onClick={() => { setArchiveAsk(false); void store.savePlan({ ...draft, status: 'archived' }).then(saved => { if (saved) { setDraft(undefined); setSelected(''); store.clearEditorDraft('plan-editor') } }) }}>确认归档</button><button className="twb-link" onClick={() => setArchiveAsk(false)}>取消</button></> : <button className="twb-link" disabled={state.loading.includes('save-plan')} onClick={() => setArchiveAsk(true)}>归档计划</button>)}</div>{!!draft.runIds.length && <p className="twb-source">关联运行：{draft.runIds.join('、')}</p>}</div>}
  </section>
}
