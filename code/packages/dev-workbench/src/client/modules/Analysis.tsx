import React, { useEffect } from 'react'
import { Bot, ScanSearch, ShieldCheck, Workflow } from 'lucide-react'
import { Metric, Source, Status, type ModuleProps } from '../ui.js'

const fmt = (value?: number): string => typeof value === 'number' ? String(value) : '—'
const ratio = (covered?: number, total?: number): string => total ? `${Math.round((covered || 0) / total * 100)}%` : '—'

/** 测试分析：进入执行前先确认环境、探活依赖，并核对需求覆盖与高风险缺口。 */
export function Analysis({ store, state, navigate, onAgent }: ModuleProps) {
  const summary = state.assets?.summary
  const check = state.check
  const projectId = state.filters.projectId
  const busy = state.loading.includes('check') || state.loading.includes('audit')
  useEffect(() => { void store.loadAssets() }, [store, projectId])
  return <div className="twb-module">
    <section className="twb-card"><div className="twb-section-head"><div><h2><ShieldCheck size={18} />环境与配置检查</h2><p className="twb-muted">先确认静态配置，再对环境做一次探活；两项结果只说明当前环境可用性，不代表用例已执行。</p></div><div className="twb-flags">
      <button disabled={!state.project || busy} onClick={() => { void store.check(false) }}>检查当前配置</button>
      <button disabled={!state.project || !state.filters.env || busy} onClick={() => { void store.check(true) }}>环境探活</button>
      <button disabled={!state.project || busy} onClick={() => { void store.audit() }}>需求追踪审计</button>
    </div></div>
      <dl className="twb-request-summary"><div><dt>项目</dt><dd>{projectId || '未选择'}</dd></div><div><dt>当前环境</dt><dd>{state.filters.env || '未选择'}</dd></div><div><dt>套件 / 优先级</dt><dd>{state.filters.suite || '全部'} · {state.filters.level || '全部'}</dd></div></dl>
      {!check ? <p className="twb-muted">还没有检查结果。选择环境后运行「环境探活」，失败时先修环境再执行用例。</p> : <div className="twb-check-result"><div className="twb-flags"><strong>{check.title}</strong><Status value={check.result.status} /><span className="twb-muted">{check.at}{check.env ? ` · ${check.env}` : ''}</span></div>
        {!!check.result.errors.length && <div className="twb-alert" role="alert"><strong>检查未通过</strong>{check.result.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
        {!!check.result.warnings.length && <details open><summary>提示 ({check.result.warnings.length})</summary>{check.result.warnings.map((message, index) => <p key={index}>{message}</p>)}</details>}
        {!!check.result.notes.length && <details><summary>备注 ({check.result.notes.length})</summary>{check.result.notes.map((message, index) => <p key={index}>{message}</p>)}</details>}
      </div>}
    </section>
    <section className="twb-card"><div className="twb-section-head"><div><h2><ScanSearch size={18} />需求覆盖与风险</h2><p className="twb-muted">覆盖率只统计已登记需求与验收标准；方案与反馈不进入分母。</p></div><div className="twb-flags"><button className="twb-primary" onClick={() => onAgent({ objective: '分析本项目需求覆盖与测试建设风险，给出下一轮测试重点', expected: ['读取真实需求台账、功能用例与自动化资产，说明数据来源', '指出高风险未覆盖需求、验收标准缺口与自动化缺口', '按优先级给出可执行的补测建议，不修改 active 需求、不调整覆盖率阈值'] })}><Bot size={15} />交给 Agent 做覆盖风险分析</button></div></div>
      <div className="twb-metrics">
        <Metric label="需求覆盖" value={ratio(summary?.coveredRequirements, summary?.requirements)} note={`${fmt(summary?.coveredRequirements)} / ${fmt(summary?.requirements)} 条需求`} tone="blue" onClick={() => navigate('requirements')} />
        <Metric label="验收标准覆盖" value={ratio(summary?.coveredAcceptanceCriteria, summary?.acceptanceCriteria)} note={`${fmt(summary?.coveredAcceptanceCriteria)} / ${fmt(summary?.acceptanceCriteria)} 条标准`} tone="purple" onClick={() => navigate('requirements')} />
        <Metric label="高风险未覆盖" value={fmt(summary?.highRiskUncovered)} note="需要优先补测的需求数" tone={summary?.highRiskUncovered ? 'red' : 'green'} onClick={() => navigate('requirements')} />
        <Metric label="待评审功能用例" value={fmt(summary?.pendingReviews)} note="评审通过后才算有效设计" tone={summary?.pendingReviews ? 'amber' : 'green'} onClick={() => navigate('cases')} />
        <Metric label="自动化资产" value={fmt(summary?.automationCases)} note={`已实现 ${fmt(summary?.implementedCases)} 项`} tone="gray" onClick={() => navigate('automation')} />
        <Metric label="未关闭缺陷" value={fmt(summary?.openDefects)} note="缺陷需分析确认后再登记" tone={summary?.openDefects ? 'red' : 'green'} onClick={() => navigate('defects')} />
      </div>
      {!!state.assets?.errors.length && <div className="twb-alert" role="alert"><strong>部分资产无法读取</strong>{state.assets.errors.map((message, index) => <p key={index}>{message}</p>)}</div>}
      <div className="twb-inline-actions"><button onClick={() => navigate('execution')}><Workflow size={15} />去准备测试执行</button></div>
      <Source value={state.assets ? `资产快照 ${state.assets.generatedAt}` : ''} />
    </section>
  </div>
}
