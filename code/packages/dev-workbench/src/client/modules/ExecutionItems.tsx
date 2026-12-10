import React, { useEffect, useState } from 'react'
import { ArrowRight, ListChecks, RefreshCw } from 'lucide-react'
import { matchesQuery } from '../projections.js'
import { archivedCaseOutcomes, collectDiagnostics } from '../desktop-retest.js'
import { value } from '../api.js'
import { executionLevels, executionSuites, terminal } from '../model.js'
import { Badge, Priority, Empty, Field, Loading, Pagination, SelectAll, type ModuleProps } from '../ui.js'

export function ExecutionScope({ store, state }: Pick<ModuleProps, 'store' | 'state'>) {
  const filters = state.filters
  return <div className="twb-execution-scope"><Field title="测试套件"><select value={filters.suite} onChange={event => store.updateFilters({ suite: event.target.value })}>{executionSuites.map(value => <option key={value} value={value}>{value === 'all' ? '全部套件' : value}</option>)}</select></Field><Field title="优先级"><select value={filters.level} onChange={event => store.updateFilters({ level: event.target.value })}><option value="all">全部优先级</option>{executionLevels.map(value => <option key={value}>{value}</option>)}</select></Field><Field title="关键词"><input value={filters.keyword} onChange={event => store.updateFilters({ keyword: event.target.value })} placeholder="可选，调整后重新收集" /></Field><button className="twb-primary" disabled={state.loading.includes('collect') || !filters.env} onClick={() => { void store.collect() }}><RefreshCw size={15} />{state.loading.includes('collect') ? '正在收集…' : store.collectionCurrent() ? '使用当前收集' : '收集用例'}</button></div>
}

export function ExecutionItems({ store, state, navigate, compact = false }: ModuleProps & { compact?: boolean }) {
  const [query, setQuery] = useState(''); const [offset, setOffset] = useState(0)
  const collection = state.collection; const current = store.collectionCurrent()
  const items = collection?.value.items || []
  const filtered = items.filter(item => matchesQuery([item.title, item.caseId, item.nodeid, item.module], query))
  const rows = filtered.slice(offset, offset + 40)
  useEffect(() => { setOffset(0) }, [query, collection?.key])
  const visibleSelected = rows.filter(item => state.selected.includes(item.nodeid)).length
  const projectId = state.filters.projectId
  const env = state.filters.env
  const workspaceRoot = state.workspace?.workspaceRoot
  const finished = state.task
  const latestCompleted = finished?.projectId === projectId && finished.env === env && terminal(finished.status) && finished.archiveComplete ? finished.runId : ''
  const evidenceKey = JSON.stringify([workspaceRoot, projectId, env, latestCompleted])
  const [evidence, setEvidence] = useState<{ key: string; runId: string; outcomes: ReturnType<typeof archivedCaseOutcomes>; unavailable?: boolean }>()
  useEffect(() => {
    if (!projectId || !env || !collection?.key) return
    let active = true
    const load = async () => {
      const runId = latestCompleted || (await value(store.api.historyPage({ projectId, offset: 0, limit: 20 }))).items.find(run => run.projectId === projectId && run.env === env && run.archiveComplete)?.runId
      if (!runId) return
      const artifact = await value(store.api.artifact(projectId, runId, 'result.json'))
      if (active) setEvidence({ key: evidenceKey, runId, outcomes: archivedCaseOutcomes(artifact.content, runId) })
    }
    void load().catch(() => { if (active) setEvidence({ key: evidenceKey, runId: '', outcomes: new Map(), unavailable: true }) })
    return () => { active = false }
  }, [store, evidenceKey, projectId, env, latestCompleted, collection?.key])
  const latest = current && evidence?.key === evidenceKey ? evidence : undefined
  const outcomeBadge = (nodeid: string, digest: string) => {
    const outcome = latest?.outcomes.get(nodeid)
    if (!outcome || !digest || outcome.digest !== digest) return <Badge tone="blue">{latest?.runId ? '本次归档无匹配结果' : '可执行'}</Badge>
    if (outcome.status === 'success') return <Badge tone="green">上次通过</Badge>
    if (outcome.status === 'skip' || outcome.status === 'skipped') return <Badge>上次跳过</Badge>
    return <Badge tone="red">{outcome.status === 'error' ? '上次错误' : '上次失败'}</Badge>
  }
  const diagnostics = collectDiagnostics(collection?.value.errors ?? [])
  return <section className="twb-card"><div className="twb-section-head"><div><h2><ListChecks size={17} />执行项 <span className="twb-badge">{collection ? items.length : '未收集'}</span></h2><p className="twb-muted">按具体执行项选择，参数化用例按实例逐条列出。</p></div><div className="twb-flags">{collection && <button disabled={state.loading.includes('collect')} onClick={() => { void store.collect(true) }}><RefreshCw size={14} />重新收集</button>}{!compact && <button className="twb-primary" disabled={!current || !state.selected.length} onClick={() => navigate('execution')}>执行所选 {state.selected.length || ''}<ArrowRight size={14} /></button>}</div></div>
    {collection && !current && <div className="twb-notice twb-tone-amber" role="status">环境或筛选已改变，下方保留上次结果。重新收集当前范围后才能执行。</div>}
    {!!diagnostics.length && <div className="twb-alert" role="alert"><strong>收集失败</strong><div>{diagnostics.map(entry => <div key={entry.detail}><p>{entry.summary}</p>{entry.detail !== entry.summary && <details><summary>查看原始诊断</summary><pre className="twb-collect-diagnostics">{entry.detail}</pre></details>}</div>)}</div></div>}
    {latest?.runId && <p className="twb-muted">对照最近已归档运行 <code>{latest.runId}</code>，仅显示相同测试实例及内容版本的结果。</p>}
    {latest?.unavailable && <p className="twb-muted">暂时无法读取历史执行结果，当前收集仍可使用。</p>}
    <div className="twb-case-toolbar"><label className="twb-search"><input aria-label="在已收集执行项中搜索" value={query} onChange={event => setQuery(event.target.value)} placeholder="在本次执行项中快速查找" /></label><div><span>已选 <strong>{state.selected.length}</strong> 项</span><button disabled={!state.selected.length} onClick={() => store.selectNodes([])}>清空选择</button></div></div>
    {!collection && state.loading.includes('collect') ? <Loading label="正在收集可执行项…" /> : !collection ? <Empty title="收集可执行项"><p>选择环境与范围后收集可执行项。</p></Empty> : !rows.length ? <Empty title={items.length ? '没有匹配的执行项' : '本次未收集到可执行项'}><p>检查环境、套件、优先级与关键词。</p></Empty> : <div className="twb-table-scroll twb-executable-table"><table><thead><tr><th className="twb-select-cell"><SelectAll checked={visibleSelected === rows.length} partial={visibleSelected > 0 && visibleSelected < rows.length} disabled={!current} onChange={checked => store.selectNodes(checked ? [...state.selected, ...rows.map(item => item.nodeid)] : state.selected.filter(id => !rows.some(item => item.nodeid === id)))} /></th><th>用例 / 精确身份</th><th>模块与类型</th><th>等级</th><th>状态</th></tr></thead><tbody>{rows.map(item => <tr key={item.nodeid} className={state.selected.includes(item.nodeid) ? 'twb-selected' : ''}><td><input type="checkbox" aria-label={`选择 ${item.nodeid}`} checked={state.selected.includes(item.nodeid)} disabled={!current || state.loading.includes('start')} onChange={event => store.selectNode(item.nodeid, event.target.checked)} /></td><td><strong>{item.title || item.caseId || item.nodeid}</strong><details className="twb-identity"><summary>执行项标识</summary><code>{item.nodeid}</code>{item.caseId && <small>Case ID · {item.caseId}</small>}<small>{item.file}</small></details></td><td>{item.module || '未分组'}<small>{item.suite || 'pytest'}</small></td><td><Priority value={item.priority} fallback="—" /></td><td>{item.skipped ? <span><Badge>将跳过</Badge><small>{item.skipReason || '用例声明跳过'}</small></span> : outcomeBadge(item.nodeid, item.digest)}</td></tr>)}</tbody></table></div>}
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={40} onChange={setOffset} />
    {collection && <div className="twb-snapshot-note">{collection.value.collectedAt || '最近收集'} · 本次查询 {(collection.elapsedMs / 1000).toFixed(2)}s · {collection.request.env} / {collection.request.suite}</div>}
  </section>
}
