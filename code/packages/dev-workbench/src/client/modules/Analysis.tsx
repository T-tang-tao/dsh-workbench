import React, { useEffect } from 'react'
import { Bot, ScanSearch, ShieldCheck, Workflow } from 'lucide-react'
import { Hint, Metric, Source, Status, type ModuleProps } from '../ui.js'

const fmt = (value?: number): string => typeof value === 'number' ? String(value) : '—'
const ratio = (covered?: number, total?: number): string => total && covered != null ? `${Math.round(covered / total * 100)}%` : '—'

/** 测试分析：进入执行前先确认环境、探活依赖，并核对需求覆盖与高风险缺口。 */
export function Analysis({ store, state, navigate, onAgent }: ModuleProps) {
  const summary = state.assets?.summary
  const requirements = state.assets?.requirements ?? []
  const activeRequirements = summary?.requirements
  const draftRequirements = requirements.filter(row => row.status === 'draft').length
  const check = state.check
  const projectId = state.filters.projectId
  const busy = state.loading.includes('check') || state.loading.includes('audit')
  useEffect(() => { void store.loadAssets() }, [store, projectId])
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><ScanSearch size={18} />需求覆盖与风险<Hint text="需求与验收标准的覆盖情况，以及当前风险。" /></h2></div><div className="twb-flags"><button className="twb-primary" onClick={() => onAgent({ objective: '分析本项目需求覆盖与测试建设风险，给出下一轮测试重点', expected: ['读取真实需求、功能用例与自动化用例，说明数据来源', '指出高风险未覆盖需求、验收标准缺口与自动化缺口', '按优先级给出可执行的补测建议，不修改已评审需求、不调整覆盖率阈值'] })}><Bot size={15} />交给 Agent 做覆盖风险分析</button></div></div>
      <div className="twb-metrics">
        <Metric label="基线需求覆盖" value={ratio(summary?.coveredRequirements, activeRequirements)} note={`${fmt(summary?.coveredRequirements)} / ${fmt(activeRequirements)} 条基线需求${draftRequirements ? ` · 另有草稿 ${draftRequirements} 条不计入` : ''}`} tone="blue" onClick={() => navigate('requirements')} />
        <Metric label="基线验收标准覆盖" value={ratio(summary?.coveredAcceptanceCriteria, summary?.acceptanceCriteria)} note={`${fmt(summary?.coveredAcceptanceCriteria)} / ${fmt(summary?.acceptanceCriteria)} 条基线标准`} tone="purple" onClick={() => navigate('requirements')} />
        <Metric label="高风险未覆盖" value={fmt(summary?.highRiskUncovered)} note="基线需求中需要优先补测的数量" tone={summary?.highRiskUncovered == null ? 'gray' : summary.highRiskUncovered ? 'red' : 'green'} onClick={() => navigate('requirements')} />
        <Metric label="待评审功能用例" value={fmt(summary?.pendingReviews)} note={`共 ${fmt(summary?.functionalCases)} 条功能用例`} tone={summary?.pendingReviews == null ? 'gray' : summary.pendingReviews ? 'amber' : 'green'} onClick={() => navigate('cases')} />
        <Metric label="自动化用例" value={fmt(summary?.automationCases)} note={`已实现 ${fmt(summary?.implementedCases)} 项`} tone="gray" onClick={() => navigate('automation')} />
        <Metric label="未关闭缺陷" value={fmt(summary?.openDefects)} note={`共 ${fmt(summary?.defects)} 条缺陷`} tone={summary?.openDefects == null ? 'gray' : summary.openDefects ? 'red' : 'green'} onClick={() => navigate('defects')} />
      </div>
      {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分项目数据无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
      <div className="twb-inline-actions"><button onClick={() => navigate('execution')}><Workflow size={15} />去准备测试执行</button></div>
      {state.assets && <span className="twb-source">更新于 {state.assets.generatedAt}</span>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><ShieldCheck size={18} />环境与配置检查<Hint text="先检查配置，再按需检查服务。" /></h2></div><div className="twb-flags">
      <button disabled={!state.project || busy} onClick={() => { void store.check(false) }}>检查当前配置</button>
      <button disabled={!state.project || !state.filters.env || busy} onClick={() => { void store.check(true) }}>检查服务</button>
      <button disabled={!state.project || busy} onClick={() => { void store.audit() }}>需求关联检查</button>
    </div></div>
      <dl className="twb-request-summary"><div><dt>项目</dt><dd>{state.project?.project.name || '未选择'}</dd></div><div><dt>当前环境</dt><dd>{state.filters.env || '未选择'}</dd></div><div><dt>范围 / 优先级</dt><dd>{state.filters.suite || '全部'} · {state.filters.level || '全部'}</dd></div></dl>
      {!check ? <p className="twb-muted">尚无检查结果。选择环境后检查服务；检查未通过时先修复环境。</p> : <div className="twb-check-result"><div className="twb-flags"><strong>{check.title}</strong><Status value={check.result.status} /><span className="twb-muted">{check.at}{check.env ? ` · ${check.env}` : ''}</span></div>
        {!!check.result.errors.length && <div className="twb-alert" role="alert"><strong>检查未通过</strong>{check.result.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
        {!!check.result.warnings.length && <details open><summary>提示 ({check.result.warnings.length})</summary>{check.result.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
        {!!check.result.notes.length && <details><summary>备注 ({check.result.notes.length})</summary>{check.result.notes.map((message, index) => <p key={index}>{message}</p>)}</details>}
      </div>}
    </section>
  </div>
}
