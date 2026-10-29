import React, { useEffect, useState } from 'react'
import { Bot, CheckCheck, GitCompareArrows, KeyRound, Play, Save } from 'lucide-react'
import type { CredentialView, ImpactAnalysis, ImpactMapping, SourceConfig, VersionTestPlan } from '../../shared/api.js'
import { value } from '../api.js'
import { Badge, Empty, Field, IdListField, Loading, Status, type ModuleProps } from '../ui.js'

interface SourceDraft { source: SourceConfig; mappings: ImpactMapping[]; mappingsJson: string }
const defaultSource: SourceConfig = { url: '', branch: 'main', credentialId: '', scheduleEnabled: false, scheduleTime: '09:00' }

export function Changes(props: ModuleProps) {
  const { store, state } = props
  const [draft, setDraft] = useState<SourceDraft>(() => store.editorDraft('source-config', { source: defaultSource, mappings: [], mappingsJson: '[]' }))
  const [base, setBase] = useState('')
  const [username, setUsername] = useState('')
  const [token, setToken] = useState('')
  const [credential, setCredential] = useState<CredentialView>()
  const [savingCredential, setSavingCredential] = useState(false)
  const impact = state.impact; const projectId = state.filters.projectId
  const persistedUrl = impact?.source.url || ''
  const draftUrlIsPersisted = !!draft.source.url.trim() && draft.source.url.trim() === persistedUrl
  useEffect(() => { void store.loadImpact() }, [store, projectId])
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
  const saveConfig = async () => { try { const mappings: unknown = JSON.parse(draft.mappingsJson); if (!Array.isArray(mappings)) throw new Error('影响映射必须为数组。'); if (await store.configureSource({ source: draft.source, mappings })) store.clearEditorDraft('source-config') } catch (error) { store.fail(error) } }
  const saveCredential = async () => {
    if (!draftUrlIsPersisted) { store.fail(new Error('请先保存当前远端仓库配置，再保存该仓库的令牌。')); return }
    setSavingCredential(true)
    const savedProject = projectId; const savedUrl = persistedUrl
    try { const result = await value(store.api.setRepositoryCredential({ projectId, remoteUrl: savedUrl, username, token })); if (store.getSnapshot().filters.projectId === savedProject && store.getSnapshot().impact?.source.url === savedUrl) { setCredential(result); setToken(''); setUsername(''); const current = store.editorDraft('source-config', draft); if (current.source.url.trim() === savedUrl) { const next = { ...current, source: { ...current.source, credentialId: result.credentialId } }; setDraft(next); store.saveEditorDraft('source-config', next) }; store.notify('令牌已加密保存；点击“保存配置”启用此凭据引用。') } }
    catch (error) { if (store.getSnapshot().filters.projectId === savedProject) store.fail(error) } finally { setSavingCredential(false) }
  }
  return <div className="twb-module">
    <section className="twb-asset-section"><div className="twb-section-head"><div><h2><GitCompareArrows size={18} />远端代码仓库</h2><p>读取远端提交，生成影响分析和版本计划草稿。</p></div><button className="twb-primary" disabled={state.loading.includes('save-source')} onClick={() => { void saveConfig() }}><Save size={14} />保存配置</button></div><div className="twb-editor"><div className="twb-form-grid"><Field title="远端 Git URL"><input value={draft.source.url} onChange={event => sourceChange({ url: event.target.value })} placeholder="https://git.example.com/team/project.git" /></Field><Field title="跟踪分支"><input value={draft.source.branch} onChange={event => sourceChange({ branch: event.target.value })} /></Field><label className="twb-check"><input type="checkbox" checked={draft.source.scheduleEnabled} onChange={event => sourceChange({ scheduleEnabled: event.target.checked })} />每日扫描</label><Field title="扫描时间（本机时区）"><input type="time" value={draft.source.scheduleTime} onChange={event => sourceChange({ scheduleTime: event.target.value })} /></Field></div><p className="twb-muted">工作台运行期间按时扫描；关闭期间的提交在下次启动后合并补扫。</p><details className="twb-mapping-editor"><summary>路径影响映射 · {impact?.mappings.length ?? 0} 条</summary><Field title="映射 JSON"><textarea spellCheck={false} rows={7} value={draft.mappingsJson} onChange={event => change({ mappingsJson: event.target.value })} placeholder={'[{"pattern":"src/auth/**","moduleIds":["auth"],"requirementIds":["REQ-1"],"caseIds":["CASE-1"],"apiIds":[]}]'} /></Field></details></div>
      <div className="twb-credential"><div><h3><KeyRound size={15} />加密令牌</h3><p className={credential?.configured ? 'twb-tone-blue' : 'twb-muted'}>{!draftUrlIsPersisted ? '先保存当前仓库配置，再配置该仓库的令牌。' : credential?.message || (credential?.configured ? '已配置凭据' : '尚未配置独立令牌')}</p></div><Field title="Git 用户名"><input autoComplete="off" value={username} onChange={event => setUsername(event.target.value)} placeholder="用户名 / oauth2" /></Field><Field title="访问令牌"><input type="password" autoComplete="new-password" value={token} onChange={event => setToken(event.target.value)} placeholder="输入新令牌以保存或更新" /></Field><button disabled={!draftUrlIsPersisted || !token.trim() || savingCredential} onClick={() => { void saveCredential() }}><Save size={14} />保存令牌</button></div>
      <div className="twb-analysis-toolbar"><Field title="比较基线（可选提交 SHA）"><input value={base} onChange={event => setBase(event.target.value)} placeholder={impact?.cursor ? impact.cursor.slice(0, 12) : '首次分析使用当前分支初始范围'} /></Field><button className="twb-primary" disabled={!impact?.source.url || state.loading.includes('analyze')} onClick={() => { void store.analyzeChanges(base.trim() || undefined) }}><Play size={14} />{state.loading.includes('analyze') ? '正在分析…' : '手动分析'}</button><div className="twb-scan-status"><span>上次成功 {impact?.lastSuccessAt || '尚未分析'}</span><code>游标 {impact?.cursor?.slice(0, 12) || '未建立'}</code></div></div>
      {!!impact?.lastError && <div className="twb-alert"><strong>上次扫描未完成</strong><p>{impact.lastError}</p></div>}
    </section>
    {!impact && state.loading.includes('impact') ? <Loading label="正在读取代码分析与测试计划…" /> : <>
      <section className="twb-asset-section"><div className="twb-section-head"><h2>提交影响分析</h2><span className="twb-muted">{impact?.analyses.length ?? 0} 次分析</span></div>{!impact?.analyses.length ? <Empty title="尚无提交分析"><p>保存远端仓库配置后手动分析，或启用每日扫描。</p></Empty> : <div className="twb-object-list">{impact.analyses.map(analysis => <Analysis key={analysis.id} analysis={analysis} {...props} />)}</div>}</section>
      <Plans {...props} />
    </>}
    {!!impact?.errors.length && <div className="twb-alert" role="alert"><strong>资产校验问题</strong>{impact.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
    {!!impact?.warnings.length && <details className="twb-asset-warnings"><summary>扫描提示 ({impact.warnings.length})</summary>{impact.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
  </div>
}

function Analysis({ analysis, onAgent }: ModuleProps & { analysis: ImpactAnalysis }) {
  return <details className="twb-object"><summary><div className="twb-object-heading"><code>{analysis.id}</code><strong>{analysis.base.slice(0, 8)} → {analysis.head.slice(0, 8)}</strong><small>{analysis.createdAt}</small></div><div className="twb-flags"><Status value={analysis.status} />{analysis.delayed && <span className="twb-badge twb-tone-amber">延迟分析</span>}<span className="twb-muted">{analysis.files.length} 文件 · {analysis.unmapped.length} 未映射</span></div></summary><div className="twb-object-body"><p>{analysis.summary}</p>{analysis.diffPreview && <details className="twb-diff-preview"><summary>只读差异摘要{analysis.diffTruncated ? ' · 已截断' : ''}</summary><p className="twb-muted">此处是受限只读差异摘要；按需通过远端提交补充核验。</p><pre>{analysis.diffPreview}</pre></details>}<h3>提交范围</h3>{analysis.commits.map(commit => <p key={commit.sha}><code>{commit.sha.slice(0, 12)}</code> {commit.subject}</p>)}<h3>变更文件</h3><ul>{analysis.files.map(file => <li key={file.path}><code>{file.status}</code> {file.path}</li>)}</ul><h3>路径映射命中</h3>{analysis.matches.length ? analysis.matches.map((match, index) => <div className="twb-impact-match" key={`${match.path}:${index}`}><Badge tone="blue">显式路径映射</Badge><code>{match.path}</code><span>模块 {match.moduleIds.join('、') || '—'} · 需求 {match.requirementIds.join('、') || '—'} · 用例 {match.caseIds.join('、') || '—'} · API {match.apiIds.join('、') || '—'}</span><small>{match.rationale}</small></div>) : <p className="twb-muted">没有显式路径映射命中。</p>}<h3>Agent 建议</h3>{analysis.suggestions.length ? analysis.suggestions.map((match, index) => <div className="twb-impact-match" key={`${match.path}:${index}`}><Badge tone="purple">Agent 推断建议</Badge><code>{match.path}</code><span>{[...match.moduleIds, ...match.requirementIds, ...match.caseIds, ...match.apiIds].join('、')}</span><small>Agent 推断 · {match.rationale}</small></div>) : <p className="twb-muted">尚未记录 Agent 推断建议。</p>}<h3>未覆盖文件</h3>{analysis.unmapped.length ? <ul className="twb-tone-amber">{analysis.unmapped.map(path => <li key={path}><code>{path}</code></li>)}</ul> : <p className="twb-tone-blue">所有变更文件均有映射或建议。</p>}<div className="twb-object-actions"><button onClick={() => onAgent({ objective: `分析远端提交 ${analysis.base}..${analysis.head} 的测试影响并补充建议`, analysisId: analysis.id, sources: analysis.unmapped, expected: ['读取指定影响分析和远端提交内容，只做只读影响判断；diffPreview 是受限只读差异摘要，diffTruncated 时必须标明信息不足', '对未映射文件判断模块、需求、API 和用例影响，使用 saveImpactSuggestions 保存，source 标记 agent 并给出依据', '补充版本测试计划草稿；正式测试由工程师手动启动，脚本更新需先审阅计划'] })}><Bot size={15} />分析未覆盖项</button></div></div></details>
}

function Plans(props: ModuleProps) {
  const { store, state, navigate, onAgent } = props
  const plans = state.impact?.plans || []
  const [selected, setSelected] = useState<string>(() => store.editorDraft('selected-plan', ''))
  const [draft, setDraft] = useState<VersionTestPlan | undefined>(() => store.editorDraft<VersionTestPlan | undefined>('plan-editor', undefined))
  const current = plans.find(plan => plan.id === selected)
  const edit = (plan: VersionTestPlan) => { setSelected(plan.id); setDraft({ ...plan }); store.saveEditorDraft('selected-plan', plan.id); store.saveEditorDraft('plan-editor', { ...plan }) }
  const change = (patch: Partial<VersionTestPlan>) => { if (!draft) return; const next = { ...draft, ...patch, status: 'draft' as const, reviewedAt: '' }; setDraft(next); store.saveEditorDraft('plan-editor', next) }
  const save = async (review: boolean) => { if (!draft) return; const next = { ...draft, status: review ? 'reviewed' as const : 'draft' as const, reviewedAt: review ? new Date().toISOString() : '' }; if (await store.savePlan(next)) { setDraft(store.getSnapshot().impact?.plans.find(plan => plan.id === next.id)); store.clearEditorDraft('plan-editor') } }
  const reviewed = current?.status === 'reviewed' && draft?.status === 'reviewed' && JSON.stringify(current) === JSON.stringify(draft)
  return <section className="twb-asset-section"><div className="twb-section-head"><h2>版本测试计划</h2><span className="twb-muted">计划审阅后可委托更新脚本，执行由工程师手动启动</span></div>{!plans.length ? <Empty title="尚无版本测试计划" /> : <div className="twb-table-scroll"><table><thead><tr><th>计划</th><th>版本</th><th>状态</th><th>自动化 / 手工</th><th /></tr></thead><tbody>{plans.map(plan => <tr key={plan.id}><td><strong>{plan.name || plan.id}</strong><code>{plan.id}</code></td><td><code>{plan.version}</code></td><td><Status value={plan.status} /></td><td>{plan.caseIds.length} / {plan.manualCaseIds.length}</td><td><button className="twb-link" onClick={() => edit(plan)}>审阅计划</button></td></tr>)}</tbody></table></div>}
    {draft && <div className="twb-editor"><div className="twb-section-head"><h3>{draft.name || draft.id}</h3><code>{draft.analysisId}</code></div><div className="twb-form-grid"><Field title="计划名称"><input value={draft.name} onChange={event => change({ name: event.target.value })} /></Field><Field title="版本"><input value={draft.version} onChange={event => change({ version: event.target.value })} /></Field><IdListField title="自动化用例 ID" values={draft.caseIds} onChange={caseIds => change({ caseIds })} /><IdListField title="手工功能用例 ID" values={draft.manualCaseIds} onChange={manualCaseIds => change({ manualCaseIds })} /><IdListField title="需求 ID" values={draft.requirementIds} onChange={requirementIds => change({ requirementIds })} /><IdListField title="接口 API ID" values={draft.apiIds} onChange={apiIds => change({ apiIds })} /></div><Field title="测试目标与审阅备注"><textarea rows={4} value={draft.notes} onChange={event => change({ notes: event.target.value })} /></Field><div className="twb-editor-footer"><button disabled={state.loading.includes('save-plan')} onClick={() => { void save(false) }}><Save size={14} />保存草稿</button><button disabled={state.loading.includes('save-plan') || draft.status === 'archived'} onClick={() => { void save(true) }}><CheckCheck size={14} />确认完成审阅</button><button disabled={!reviewed} onClick={() => onAgent({ objective: `根据已审阅版本测试计划 ${draft.id} 更新自动化脚本`, planId: draft.id, analysisId: draft.analysisId, caseIds: draft.caseIds, requirementIds: draft.requirementIds, expected: ['核对计划仍为已审阅状态，读取提交差异和影响依据', '更新计划范围内 API CASE、业务场景或 Python 测试，保留步骤、断言和稳定 ID', '完成静态检查和用例收集，报告变更；正式测试等待工程师手动启动'] })}><Bot size={14} />交给 Agent 更新脚本</button><button className="twb-primary" disabled={!reviewed || !draft.caseIds.length || state.loading.includes('collect')} onClick={() => { void store.selectCaseIds(draft.caseIds).then(accepted => { if (accepted) navigate('execution') }) }}><Play size={14} />准备手动执行</button>{current?.status !== 'archived' && <button className="twb-link" disabled={state.loading.includes('save-plan')} onClick={() => { void store.savePlan({ ...draft, status: 'archived' }).then(saved => { if (saved) { setDraft(undefined); setSelected(''); store.clearEditorDraft('plan-editor') } }) }}>归档计划</button>}</div>{!!draft.runIds.length && <p className="twb-source">关联运行：{draft.runIds.join('、')}</p>}</div>}
  </section>
}
