import React, { useEffect, useRef } from 'react'
import { Bot, FileCheck2, RefreshCw, RotateCcw } from 'lucide-react'
import { terminal } from '../model.js'
import { errorText } from '../api.js'
import { Empty, Flag, Loading, Pagination, Status, type ModuleProps } from '../ui.js'
import { ContinueWorkButton } from './ContinueWorkButton.js'

export function Reports(props: ModuleProps) {
  const { store, state, navigate, onAgent } = props
  useEffect(() => { void store.loadHistory(state.history?.offset || 0) }, [store, state.filters.projectId])
  // 运行进入终态后历史列表必须随之重取：任务轮询只更新 state.task，历史查询本身不会被触发（系统测试 TP-10）。
  const settledTaskId = [state.task, state.hostTask].filter(task => task && terminal(task.status)).map(task => (task as { taskId: string }).taskId).join(',')
  const settledSeen = useRef(settledTaskId)
  useEffect(() => {
    if (!settledTaskId || settledTaskId === settledSeen.current) return
    settledSeen.current = settledTaskId
    void store.loadHistory(store.getSnapshot().history?.offset || 0, true)
  }, [store, settledTaskId])
  const history = state.history
  return <div className="twb-module"><section className="twb-card"><div className="twb-section-head"><div><h2><FileCheck2 size={18} />历史运行</h2><p className="twb-muted">当前项目已归档的测试运行与证据。</p></div><div className="twb-flags"><button disabled={state.loading.includes('history')} onClick={() => { void store.loadHistory(history?.offset || 0, true) }}><RefreshCw size={14} />刷新本页</button><button onClick={() => onAgent({ objective: '汇总本项目测试执行与质量结论，生成可追溯报告', expected: ['按需要分页查询真实历史，不将未执行当通过', '引用 run ID、环境、执行项、失败原因及证据完整性', '输出风险、回归建议及未验证事项，报告写回项目指定位置'] })}><Bot size={15} />交给 Agent 汇总</button></div></div>
      {state.historyError && <p className="twb-alert" role="alert">{history ? '未能刷新，显示上次读取的记录。' : '归档记录读取失败。'} {state.historyError}</p>}
      {!history && (state.loading.includes('history') || !state.historyError) ? <Loading label="正在读取历史运行…" /> : !history ? null : !history.items.length ? <Empty title="尚无历史运行" action={<button onClick={() => navigate('records')}>查看执行记录</button>}><p>本区只列出已归档到当前项目的运行结果与原始证据；从工作台交给 Agent 去跑的记录在「Agent 中心 · 执行记录」里，两边口径不同，一侧为空不代表没有运行过。</p></Empty> : <div className="twb-history-table" role="region" aria-label="归档运行列表" tabIndex={0}><table><thead><tr><th>运行 / 范围</th><th>任务状态</th><th>结果完整性</th><th>质量结论</th><th>操作</th></tr></thead><tbody>{history.items.map(run => <tr key={run.runId}><td><button className="twb-link" onClick={() => { void store.openArtifact(run.runId) }}>{run.env || '默认环境'} · {run.suite || '全部用例'}</button>{run.environmentOverride && <span className="twb-badge" title={`环境异常下人工放行：${run.environmentOverride.reason}`}>已放行</span>}<details className="twb-identity"><summary>运行信息</summary><code>{run.runId}</code></details></td><td><Status value={run.state} /></td><td><Flag label="完整" ok={run.archiveComplete} /></td><td><Flag label="有效通过" ok={run.effectivePass} quality />{!!run.errors.length && <details className="twb-identity"><summary>检查详情</summary><p>{run.errors.map(error => errorText(error)).join('；')}</p></details>}</td><td><div className="twb-table-actions"><button className="twb-link" disabled={!run.archiveComplete || run.effectivePass || !!state.hostTask} title={!run.archiveComplete ? '需要完整结果才能提取失败项' : undefined} onClick={() => { store.prepareRerun(run); navigate('execution') }}><RotateCcw size={13} />失败重跑</button><ContinueWorkButton api={store.api} workspaceRoot={state.workspace?.workspaceRoot} projectId={state.filters.projectId} sourceType="test_report" sourceId={run.runId} title={`继续处理测试报告：${run.runId}`} goal={`基于测试运行 ${run.runId} 的报告和证据推进修复、回归或质量改进`} description={[`环境：${run.env}`, `套件：${run.suite}`, `运行状态：${run.state}`, `归档完整：${run.archiveComplete}`, `有效通过：${run.effectivePass}`, `输出目录：${run.outputDir}`, ...run.errors].join('\n')} navigate={navigate} onCreated={workId => store.setViewFilter('work-center', { query: workId })} notify={message => store.notify(message)} /><button className="twb-link" onClick={() => onAgent({ objective: `分析测试运行 ${run.runId} 的结果，定位失败或证据问题`, runId: run.runId, env: run.env, sources: [run.outputDir], expected: ['读取该次测试结果、环境检查、运行记录和日志，保留原失败证据', '区分环境、用例、运行中断与证据损坏，提出有依据的原因', '若需要重跑，沿用失败项精确身份并生成新的独立结果记录'] })}><Bot size={13} />分析此运行</button></div></td></tr>)}</tbody></table></div>}
      {history && <Pagination offset={history.offset} count={history.items.length} total={history.total} limit={history.limit} busy={state.loading.includes('history')} onChange={offset => { void store.loadHistory(offset) }} />}
    </section></div>
}
