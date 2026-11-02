import React, { useEffect, useMemo, useState } from 'react'
import { Bot, Bug, RotateCcw } from 'lucide-react'
import { filterDefects } from '../projections.js'
import { DefectStatus, Priority, distinct, Empty, Filters, Loading, Pagination, Source, useAnchorReveal, type ModuleProps } from '../ui.js'

export function Defects({ store, state, navigate, onAgent }: ModuleProps) {
  useEffect(() => { void store.loadAssets() }, [store, state.filters.projectId])
  const filter = store.viewFilter('defects'); const items = state.assets?.defects || []
  // 驾驶舱按稳定 ID 收敛后，列表把目标行滚到视口中央并短暂高亮；搜索框就是锚点，不新增状态。
  const anchor = useAnchorReveal<HTMLDivElement>(filter.query, !!state.assets)
  const filtered = useMemo(() => filterDefects(items, filter), [items, filter.query, filter.module, filter.status, filter.priority])
  const [offset, setOffset] = useState(0); useEffect(() => { setOffset(0) }, [filter.query, filter.module, filter.status, filter.priority, state.filters.projectId])
  const rows = filtered.slice(offset, offset + 30)
  return <section className="twb-card"><div className="twb-section-head"><div><h2><Bug size={18} />缺陷与回归</h2><p className="twb-muted">跟踪缺陷、证据与精确回归。</p></div><button onClick={() => onAgent({ objective: '审查项目未关闭缺陷，整理可复现证据与精确回归用例', expected: ['读取项目已登记缺陷，不虚构缺陷', '补齐期望、实际、证据及回归用例编号', '按明确环境执行回归并保留首次失败证据，基于真实结果更新状态'] })}><Bot size={15} />梳理回归任务</button></div>
    <Filters filter={filter} onChange={patch => store.setViewFilter('defects', patch)} modules={distinct(items.map(item => item.module))} priorities={distinct(items.map(item => item.severity))} statuses={distinct(items.map(item => item.status)).map(value => ({ value, label: value }))} />
    {!state.assets && state.loading.includes('assets') ? <Loading /> : !rows.length ? <Empty title={items.length ? '当前筛选没有匹配缺陷' : '当前未读取到缺陷记录'}><p>若项目已配置缺陷记录，请检查项目缺陷数据配置。没有记录不表示产品没有缺陷。</p></Empty> : <div className="twb-object-list" ref={anchor}>{rows.map(item => <details className="twb-object" key={item.id} data-anchor-id={item.id} tabIndex={-1}><summary><div className="twb-object-heading"><strong>{item.title || item.id}</strong><small>{item.module || '未分组'}</small></div><div className="twb-flags"><Priority value={item.severity} /><DefectStatus value={item.status} /></div></summary><div className="twb-object-body"><details className="twb-identity"><summary>缺陷信息</summary><code>{item.id}</code>{item.requirementIds?.length ? <p>关联需求：{item.requirementIds.join('、')}</p> : <p className="twb-muted">尚未关联需求；要做的事可在问题反馈页转需求或方案后回填。</p>}</details><div className="twb-comparison"><div><h3>期望结果</h3><p className="twb-preserve">{item.expected || '未填写'}</p></div><div><h3>实际结果</h3><p className="twb-preserve">{item.actual || '未填写'}</p></div></div><Source value={item.source} /><h3>证据</h3>{item.evidence.length ? item.evidence.map((value, index) => <code className="twb-source" key={index}>{value}</code>) : <p className="twb-muted">尚未记录证据来源。</p>}<h3>回归用例</h3><p>{item.regressionCaseIds.join('、') || '尚未关联回归用例。'}</p><div className="twb-object-actions"><button disabled={!item.regressionCaseIds.length || state.loading.includes('collect')} onClick={() => { void store.selectCaseIds(item.regressionCaseIds).then(accepted => { if (accepted) navigate('execution') }) }}><RotateCcw size={15} />准备精确回归</button><button className="twb-primary" onClick={() => onAgent({ objective: `分析并推进缺陷 ${item.id} 的修复验证与回归`, caseIds: [...new Set([...item.caseIds, ...item.regressionCaseIds])], sources: [item.source, ...item.evidence], expected: ['复现或审查缺陷期望与实际，判断原因并保留证据', '完善精确回归设计及自动化，用共享工具执行', '根据实际证据更新原缺陷记录，未验证不能关闭'] })}><Bot size={15} />交给 Agent 分析回归</button></div></div></details>)}</div>}
    <Pagination offset={offset} count={rows.length} total={filtered.length} limit={30} onChange={setOffset} />
  </section>
}
