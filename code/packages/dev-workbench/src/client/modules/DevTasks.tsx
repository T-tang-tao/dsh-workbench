import React, { useEffect, useMemo, useState } from 'react'
import { Bot, GitMerge, ListChecks } from 'lucide-react'
import { devTask } from '../devTasks.js'
import { Empty, Loading, SelectAll, Status, type ModuleProps } from '../ui.js'

const ACTIVE = new Set(['accepted', 'implemented'])
const PLAN_ACTIVE = new Set(['draft', 'reviewed'])

/** 开发任务：由已采纳方案、提交影响分析与版本测试计划派生，只读聚合，不新增台账。 */
export function DevTasks({ store, state, onAgent }: ModuleProps) {
  const projectId = state.filters.projectId
  useEffect(() => {
    void store.loadAssets()
    void store.loadImpact()
  }, [store, projectId])
  const proposals = useMemo(() => (state.assets?.proposals || []).filter(item => ACTIVE.has(item.status)), [state.assets?.proposals])
  const plans = useMemo(() => (state.impact?.plans || []).filter(item => PLAN_ACTIVE.has(item.status)), [state.impact?.plans])
  const analyses = useMemo(() => (state.impact?.analyses || []).filter(item => item.status === 'complete'), [state.impact?.analyses])
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => { setPicked([]) }, [projectId])
  const keys = [...proposals.map(item => `p:${item.id}`), ...plans.map(item => `l:${item.id}`), ...analyses.map(item => `a:${item.id}`)]
  const toggle = (key: string, on: boolean): void => { setPicked(current => on ? [...new Set([...current, key])] : current.filter(item => item !== key)) }
  const chosen = (prefix: string): string[] => picked.filter(item => item.startsWith(prefix)).map(item => item.slice(2))
  const selectedProposals = chosen('p:'); const selectedPlans = chosen('l:'); const selectedAnalyses = chosen('a:')
  const nothing = !proposals.length && !plans.length && !analyses.length
  const loading = state.loading.includes('assets') && !state.assets
  const handoff = (): void => onAgent(devTask({ proposals: selectedProposals.length ? selectedProposals : proposals.map(item => item.id), plans: selectedPlans.length ? selectedPlans : plans.map(item => item.id), analyses: selectedAnalyses.length ? selectedAnalyses : analyses.map(item => item.id) }))
  return <section className="twb-card"><div className="twb-section-head"><div><h2><ListChecks size={18} />开发任务</h2><p className="twb-muted">只读聚合已采纳方案、提交影响分析与版本测试计划；不新建任务台账，避免与方案形成两套真相源。</p></div><div className="twb-flags"><button className="twb-primary" disabled={nothing || !state.project} onClick={handoff}><Bot size={15} />交给 Agent 拆解开发任务</button></div></div>
    {loading ? <Loading label="正在读取方案与影响分析…" /> : nothing ? <Empty title="还没有可派单的来源"><p>先在「技术方案」把方案推进到已采纳，或在「代码变更与 Review」完成提交影响分析并保存版本测试计划。</p></Empty> : <div className="twb-workspace-grid">
      <div>
        <section className="twb-card"><div className="twb-section-head"><div><h3><GitMerge size={16} />已采纳方案 ({proposals.length})</h3><p className="twb-muted">来源 proposals.yaml；只读，状态流转请回技术方案页。</p></div><SelectAll checked={proposals.every(item => picked.includes(`p:${item.id}`)) && proposals.length > 0} partial={proposals.some(item => picked.includes(`p:${item.id}`)) && !proposals.every(item => picked.includes(`p:${item.id}`))} disabled={!proposals.length} onChange={on => setPicked(current => on ? [...new Set([...current, ...proposals.map(item => `p:${item.id}`)])] : current.filter(item => !item.startsWith('p:')))} /></div>
          {!proposals.length ? <p className="twb-muted">没有已采纳或已实施的方案。</p> : <div className="twb-object-list">{proposals.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`p:${item.id}`)} onChange={event => toggle(`p:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><code>{item.id}</code><strong>{item.title}</strong><small>{item.module || '未分组'} · {item.kind === 'new-module' ? '新增模块' : '迭代现有模块'}</small></div><Status value={item.status} /></label>
            {item.plan && <details className="twb-object-body"><summary>实施计划</summary><pre className="twb-preserve">{item.plan}</pre>{item.impact && <><h4>影响范围</h4><pre className="twb-preserve">{item.impact}</pre></>}</details>}
          </div>)}</div>}
        </section>
        <section className="twb-card"><div className="twb-section-head"><div><h3>版本测试计划 ({plans.length})</h3><p className="twb-muted">来源影响力分析保存的计划；计划状态在代码变更页审阅。</p></div></div>
          {!plans.length ? <p className="twb-muted">没有草稿或已审阅的版本测试计划。</p> : <div className="twb-object-list">{plans.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`l:${item.id}`)} onChange={event => toggle(`l:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><code>{item.id}</code><strong>{item.name || item.version || item.id}</strong><small>关联分析 {item.analysisId || '—'} · 用例 {item.caseIds.length + item.manualCaseIds.length} 项</small></div><Status value={item.status} /></label></div>)}</div>}
        </section>
        <section className="twb-card"><div className="twb-section-head"><div><h3>提交影响分析 ({analyses.length})</h3><p className="twb-muted">只列出分析完成的记录；匹配到的需求即开发任务的上游依据。</p></div></div>
          {!analyses.length ? <p className="twb-muted">没有已完成的影响分析。</p> : <div className="twb-object-list">{analyses.map(item => <div className="twb-object" key={item.id}><label className="twb-object-summary"><input type="checkbox" checked={picked.includes(`a:${item.id}`)} onChange={event => toggle(`a:${item.id}`, event.target.checked)} /><div className="twb-object-heading"><code>{item.id}</code><strong>{item.summary || `${item.base}..${item.head}`}</strong><small>匹配需求 {item.matches.length} 项 · 文件 {item.files.length} 个</small></div><Status value={item.status} /></label></div>)}</div>}
        </section>
      </div>
      <aside className="twb-card"><h3>派单范围</h3><p className="twb-muted">勾选要带进 Agent 上下文的来源；不勾选时默认全部带上。</p><dl className="twb-request-summary"><div><dt>方案</dt><dd>{selectedProposals.length ? selectedProposals.join('、') : proposals.length ? '全部' : '—'}</dd></div><div><dt>计划</dt><dd>{selectedPlans.length ? selectedPlans.join('、') : plans.length ? '全部' : '—'}</dd></div><div><dt>影响分析</dt><dd>{selectedAnalyses.length ? selectedAnalyses.join('、') : analyses.length ? '全部' : '—'}</dd></div></dl><p className="twb-muted">共 {keys.length} 个可选来源，已选 {picked.length}。</p></aside>
    </div>}
  </section>
}
