import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Bot } from 'lucide-react'
import { devTask, keepWhileLoading } from '../devTasks.js'
import { Empty, Loading, SelectAll, Status, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['accepted', 'implemented'])
const PLAN_ACTIVE = new Set(['draft', 'reviewed'])

// 「技术方案」页自己带中文状态名，这里复用同一套中文标签，避免同一状态两页一中一英（FB-20261031-022）。
const STATUS_LABELS: Record<string, string> = { draft: '草稿', accepted: '已采纳', implemented: '已实施', rejected: '已否决', reviewed: '已审阅', complete: '分析完成' }
const STATUS_TONES: Record<string, 'blue' | 'green' | 'gray' | 'amber'> = { draft: 'amber', accepted: 'blue', implemented: 'green', rejected: 'gray', reviewed: 'blue', complete: 'green' }

function BusinessStatus({ value }: { value: string }) {
  const key = value.trim().toLowerCase()
  return <Status value={STATUS_LABELS[key] || value} tone={STATUS_TONES[key]} />
}

function labelById<T extends { id: string }>(rows: readonly T[], id: string, label: (row: T) => string): string {
  const row = rows.find(item => item.id === id)
  return row ? label(row) : id
}

/** 开发任务：由已采纳方案、提交影响分析与版本测试计划派生，只读聚合，不新增台账。 */
export function DevTasks({ store, state, navigate, onAgent }: ModuleProps) {
  const projectId = state.filters.projectId
  useEffect(() => {
    void store.loadAssets()
    void store.loadImpact()
  }, [store, projectId])
  // 刷新会先清缓存再重读，中间 assets / impact 为空；这段时间沿用上一次快照，不把页面闪成空态或假零。
  const busy = state.loading.includes('assets') || state.loading.includes('impact') || state.loading.includes('refresh')
  const last = useRef({ projectId, assets: state.assets, impact: state.impact })
  if (last.current.projectId !== projectId) last.current = { projectId, assets: undefined, impact: undefined }
  if (state.assets) last.current.assets = state.assets
  if (state.impact) last.current.impact = state.impact
  const assets = keepWhileLoading(state.assets, last.current.assets, busy)
  const impact = keepWhileLoading(state.impact, last.current.impact, busy)
  const proposals = useMemo(() => (assets?.proposals || []).filter(item => ACTIVE.has(item.status)), [assets?.proposals])
  const plans = useMemo(() => (impact?.plans || []).filter(item => PLAN_ACTIVE.has(item.status)), [impact?.plans])
  const analyses = useMemo(() => (impact?.analyses || []).filter(item => item.status === 'complete'), [impact?.analyses])
  const [selectedCategory, setCategory] = useState('')
  const category = selectedCategory || (proposals.length ? '方案' : plans.length ? '版本计划' : '影响分析')
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => { setPicked([]); setCategory('') }, [projectId])
  const keys = [...proposals.map(item => `p:${item.id}`), ...plans.map(item => `l:${item.id}`), ...analyses.map(item => `a:${item.id}`)]
  const toggle = (key: string, on: boolean): void => { setPicked(current => on ? [...new Set([...current, key])] : current.filter(item => item !== key)) }
  const lostSelection = picked.some(item => !keys.includes(item))
  const chosen = (prefix: string): string[] => picked.filter(item => item.startsWith(prefix)).map(item => item.slice(2))
  const selectedProposals = chosen('p:'); const selectedPlans = chosen('l:'); const selectedAnalyses = chosen('a:')
  const proposalLabel = (item: (typeof proposals)[number]): string => item.title || item.id
  const planLabel = (item: (typeof plans)[number]): string => item.name || item.version || item.id
  const analysisLabel = (item: (typeof analyses)[number]): string => item.summary || `${item.base}..${item.head}`
  const scopeLabel = (ids: string[], rows: readonly { id: string }[], label: (row: any) => string): string => !ids.length ? (rows.length ? '全部' : '—') : ids.map(id => labelById(rows, id, label)).join('、')
  const nothing = !proposals.length && !plans.length && !analyses.length
  const loading = !assets && busy
  const handoff = (): void => onAgent(devTask({ proposals: selectedProposals.length ? selectedProposals : proposals.map(item => item.id), plans: selectedPlans.length ? selectedPlans : plans.map(item => item.id), analyses: selectedAnalyses.length ? selectedAnalyses : analyses.map(item => item.id) }))
  return <div className="twb-module">
    {loading ? <Loading label="正在读取方案与影响分析…" /> : nothing ? <section className="twb-card"><Empty title="还没有可用来源" action={<><button type="button" onClick={() => navigate('proposals')}>查看方案</button><button type="button" onClick={() => navigate('changes')}>查看代码变更与评审</button></>}><p>采纳方案、完成提交影响分析或保存版本测试计划后，就能从这里选择来源。</p></Empty></section> : <div className="twb-workspace-grid">
      <div className="twb-stack">
        <div role="group" className="twb-switcher" aria-label="开发任务来源">
          {['方案', '版本计划', '影响分析'].map(label => <button type="button" key={label} aria-pressed={category === label} onClick={() => setCategory(label)}>{label}</button>)}
        </div>
        <section hidden={category !== '方案'} className="twb-card"><div className="twb-section-head"><h3>已采纳方案 ({proposals.length})</h3><SelectAll checked={proposals.every(item => picked.includes(`p:${item.id}`)) && proposals.length > 0} partial={proposals.some(item => picked.includes(`p:${item.id}`)) && !proposals.every(item => picked.includes(`p:${item.id}`))} disabled={!proposals.length} onChange={on => setPicked(current => on ? [...new Set([...current, ...proposals.map(item => `p:${item.id}`)])] : current.filter(item => !item.startsWith('p:')))} /></div>
          {!proposals.length ? <p className="twb-card-body twb-muted">没有已采纳或已实施的方案。</p> : <div className="twb-object-list">{proposals.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`p:${item.id}`)} onChange={event => toggle(`p:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><strong>{item.title}</strong><small>{item.module || '未分组'} · {item.kind === 'new-module' ? '新增模块' : '迭代现有模块'}</small></div><BusinessStatus value={item.status} /></label>
            {item.plan && <details className="twb-object-body"><summary>实施计划</summary><pre className="twb-preserve">{item.plan}</pre>{item.impact && <><h4>影响范围</h4><pre className="twb-preserve">{item.impact}</pre></>}</details>}
          </div>)}</div>}
        </section>
        <section hidden={category !== '版本计划'} className="twb-card"><div className="twb-section-head"><h3>版本测试计划 ({plans.length})</h3></div>
          {!plans.length ? <p className="twb-card-body twb-muted">没有草稿或已审阅的版本测试计划。</p> : <div className="twb-object-list">{plans.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`l:${item.id}`)} onChange={event => toggle(`l:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><strong>{item.name || item.version || item.id}</strong><small>{item.version ? `${item.version} · ` : ''}用例 {item.caseIds.length + item.manualCaseIds.length} 项</small></div><BusinessStatus value={item.status} /></label></div>)}</div>}
        </section>
        <section hidden={category !== '影响分析'} className="twb-card"><div className="twb-section-head"><h3>提交影响分析 ({analyses.length})</h3></div>
          {!analyses.length ? <p className="twb-card-body twb-muted">没有已完成的影响分析。</p> : <div className="twb-object-list">{analyses.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`a:${item.id}`)} onChange={event => toggle(`a:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><strong>{item.summary || `${item.base}..${item.head}`}</strong><small>匹配需求 {item.matches.length} 项 · 文件 {item.files.length} 个</small></div><BusinessStatus value={item.status} /></label></div>)}</div>}
        </section>
      </div>
      <aside className="twb-card"><div className="twb-section-head"><h3>本次交给 Agent</h3></div>
        <div className="twb-card-body">
          <details open><summary>交接预览</summary><dl className="twb-request-summary"><div><dt>方案</dt><dd>{scopeLabel(selectedProposals, proposals, proposalLabel)}</dd></div><div><dt>计划</dt><dd>{scopeLabel(selectedPlans, plans, planLabel)}</dd></div><div><dt>影响分析</dt><dd>{scopeLabel(selectedAnalyses, analyses, analysisLabel)}</dd></div></dl></details>
          <p className="twb-muted">共 {keys.length} 个来源，已选 {picked.length} · 失效 {picked.filter(key => !keys.includes(key)).length}。未勾选的分类将包含该类全部来源。</p>
          {lostSelection && <p role="status">选中的来源已变化。<button type="button" onClick={() => setPicked(current => current.filter(item => keys.includes(item)))}>清除失效选择</button></p>}
          <button className="twb-primary twb-wide" disabled={!state.project || busy || lostSelection} onClick={handoff}><Bot size={15} />交给 Agent 拆解开发任务</button>
        </div>
      </aside>
    </div>}
  </div>
}
