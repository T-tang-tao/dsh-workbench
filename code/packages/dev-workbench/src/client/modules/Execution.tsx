import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, Bot, Copy, Play, Square, Terminal } from 'lucide-react'
import { errorText, value } from '../api.js'
import { executionActivity, terminal } from '../model.js'
import { parseCaseProgressFromLogs, resultEvidence } from '../projections.js'

/** 运行结论与诊断可能来自 runtime 的英文原文，逐行本地化后再渲染（系统测试 TP-12）。 */
const localize = (value: string): string => value.split(/\r?\n/).map(line => errorText(line)).join('\n')
import { Field, Flag, Hint, Status, statusName, type ModuleProps } from '../ui.js'
import { ExecutionItems, ExecutionScope } from './ExecutionItems.js'
import { Artifacts } from './Artifacts.js'

export function Execution(props: ModuleProps) {
  const { store, state, navigate } = props
  const [review, setReview] = useState<{ key: string; collection: typeof state.collection }>()
  const dialog = useRef<HTMLDialogElement>(null)
  function cancelReview() {
    dialog.current?.close()
    setReview(undefined)
  }
  const [showCommand, setShowCommand] = useState(false)
  const proof = useRef<HTMLDivElement>(null)
  useEffect(() => { if (state.artifact?.runId) proof.current?.scrollIntoView({ block: 'start' }) }, [state.artifact?.runId])
  const { hostActive } = executionActivity(state.task, state.hostTask)
  const planArgs = state.task?.command.argv || []
  const planIndex = planArgs.indexOf('--plan-id')
  const planId = state.runPlan?.id || (planIndex >= 0 ? planArgs[planIndex + 1] || '' : '')
  const current = store.collectionCurrent(); const items = state.collection?.value.items || []
  const ready = !!state.project && !!state.filters.env && (state.selection === 'rerun-failed' ? !!state.rerun : current && !state.collection?.value.errors.length && (state.selection === 'selected' ? state.selected.length > 0 : items.length > 0))
  const health = state.environmentHealth && state.environmentHealth.env === state.filters.env && state.environmentHealth.projectId === state.filters.projectId ? state.environmentHealth : undefined
  const healthFailed = health?.checks.filter(check => check.required && check.status !== 'pass').length || 0
  const checking = state.loading.includes('environment-health')
  const collecting = state.selection !== 'rerun-failed' && state.loading.includes('collect')
  const unhealthy = !!health && (!health.passed || health.stale)
  const reason = hostActive ? '当前已有运行占用执行位置，结束并清理完成后可启动。' : checking ? '正在检测当前环境，检测通过后才会启动运行。' : collecting ? '正在收集执行项，请等待收集完成。' : !state.filters.env ? '先选择项目与环境。' : ready && health?.stale ? '环境检测已过期，重新检测通过后才会启动运行。' : ready && unhealthy ? '环境异常，重新检测通过后才会启动运行。' : state.selection === 'rerun-failed' && state.rerun ? '从上次运行的完整证据中提取失败项。' : !current ? '先收集当前环境与筛选范围，再选择执行项。' : state.collection?.value.errors.length ? '收集存在错误，请修复后重新收集。' : !items.length ? '当前范围零执行项，请调整筛选。' : state.selection === 'selected' && !state.selected.length ? '勾选具体实例，或选择执行当前全部。' : !health ? '参数已准备，启动前将自动检测环境。' : '参数已准备，请核对项目、环境和执行项。'
  const canReview = ready && !hostActive && !checking && !collecting && !state.loading.includes('start')
  const scopeKey = JSON.stringify([state.workspace?.workspaceRoot, state.filters, state.selection, state.selected, state.rerun, state.runPlan?.id])
  const reviewing = !!review && canReview && review.key === scopeKey && review.collection === state.collection
  useEffect(() => {
    if (!reviewing) {
      if (review) setReview(undefined)
      return
    }
    dialog.current?.showModal()
  }, [review, reviewing])
  const scopeLabel = state.selection === 'rerun-failed' ? '历史失败项'
    : !current ? (state.collection ? '范围已变化' : '未收集')
    : state.selection === 'all' ? `当前范围 ${items.length} 项` : `已选 ${state.selected.length} 项`
  return <div className="twb-module">
    <section className="twb-card twb-run-action-bar" aria-label="开始测试">
      <div><h2>开始测试</h2><p>{`环境：${state.filters.env || '未选择'} · ${scopeLabel}`}</p><p className="twb-run-reason" role="status">{reason}</p></div>
      <button className={canReview ? 'twb-primary twb-start' : 'twb-start'} disabled={!canReview} aria-haspopup="dialog"
        onClick={() => setReview({ key: scopeKey, collection: state.collection })}>
        <Play size={15} />{state.loading.includes('start') ? '正在启动…' : checking ? '正在检测环境…' : canReview ? '核对运行范围' : '开始运行'}<ArrowRight size={14} />
      </button>
      {reviewing && <dialog ref={dialog} className="twb-agent-dialog twb-run-review" aria-label="核对运行范围" onCancel={event => { event.preventDefault(); cancelReview() }}>
        <h2>核对运行范围</h2>
        <p>项目：{state.filters.projectId} · 环境：{state.filters.env}</p>
        <p>{scopeLabel} · {state.filters.suite === 'all' ? '全部套件' : state.filters.suite} · {state.filters.level === 'all' ? '全部优先级' : state.filters.level}</p>
        {state.filters.keyword && <p>关键词：{state.filters.keyword}</p>}
        {state.runPlan && <p>关联计划：{state.runPlan.name}</p>}
        {state.selection === 'rerun-failed' ? <p>来源运行：{state.rerun}</p> :
          <details><summary>查看执行项</summary><ul>{(state.selection === 'all' ? items.map(item => item.nodeid) : state.selected).map(node => <li key={node}>{node}</li>)}</ul></details>}
        <p>{unhealthy ? '环境异常或检测已过期，重新检测通过后才能运行。' : '确认后先检测环境，通过后启动运行。'}</p>
        <div className="twb-inline-actions">
          <button onClick={cancelReview}>返回修改</button>
          <button className="twb-primary" onClick={() => {
            if (store.getSnapshot() !== state) {
              setReview(undefined)
              store.notify('运行状态已更新，请重新核对执行范围。')
              return
            }
            setReview(undefined)
            void store.start()
          }}>{unhealthy ? '重新检测并运行' : state.selection === 'rerun-failed' ? '确认失败重跑' : '确认运行'}</button>
        </div>
      </dialog>}
    </section>
    <RunLive {...props} />
    {state.artifact && <div ref={proof}><Artifacts store={store} state={state} navigate={navigate} /></div>}
    <section className="twb-card"><div className="twb-section-head"><div><h2>执行范围<Hint text="按套件、优先级和关键词筛选，按执行项精确运行。" /></h2></div></div><ExecutionScope store={store} state={state} /></section><div className="twb-workspace-grid"><ExecutionItems {...props} compact /><aside className="twb-card twb-run-panel"><div className="twb-section-head"><h2>本次运行</h2><Terminal size={17} /></div><div className="twb-run-body"><div className="twb-choice" role="group" aria-label="执行范围"><button aria-pressed={state.selection === 'selected'} className={state.selection === 'selected' ? 'twb-active' : ''} onClick={() => store.setSelection('selected')}>选中实例</button><button aria-pressed={state.selection === 'all'} className={state.selection === 'all' ? 'twb-active' : ''} onClick={() => store.setSelection('all')}>当前全部</button></div><div className="twb-run-target"><strong>{state.selection === 'rerun-failed' ? '↻' : state.selection === 'selected' ? state.selected.length : items.length}<small>{state.selection === 'rerun-failed' ? '历史失败项' : '项测试实例'}</small></strong><span>{state.selection === 'all' ? '执行当前收集范围内全部实例' : state.selection === 'rerun-failed' ? state.rerun : '仅执行选中的执行项'}</span></div><Field title="报告格式"><select value={state.filters.report} onChange={event => store.updateFilters({ report: event.target.value as typeof state.filters.report })}><option value="json">JSON 基础证据</option><option value="html">HTML + JSON</option><option value="allure">Allure + JSON</option></select></Field><dl className="twb-request-summary"><div><dt>项目</dt><dd>{state.project?.project.name || '当前项目'}</dd></div>{!!planId && <div><dt>来源计划</dt><dd>{state.runPlan?.name || planId} <button className="twb-link" onClick={() => navigate('changes')}>返回版本计划</button></dd></div>}<div><dt>环境</dt><dd>{state.filters.env || '未选择'} {state.filters.env && <button className="twb-link" onClick={() => navigate('environments')}>配置环境</button>}</dd></div><div><dt>套件 / 优先级</dt><dd>{state.filters.suite} / {state.filters.level}</dd></div>{state.filters.keyword && <div><dt>关键词</dt><dd>{state.filters.keyword}</dd></div>}</dl><details className="twb-advanced"><summary>结果保存位置</summary><Field title="单独保存本次结果（可选）"><input value={state.filters.output} placeholder="使用项目默认目录" onChange={event => store.updateFilters({ output: event.target.value })} /></Field></details><div className="twb-env-run-status"><span className={`twb-health-dot is-${!health || health.stale ? 'unknown' : health.passed ? 'pass' : 'fail'}`} aria-hidden="true" />{!health ? '环境未检测，启动前会自动检测' : health.stale ? '环境检测已过期，启动前重新检测' : health.passed ? `环境正常 · ${health.checkedAt.slice(11, 19)}` : `环境异常 · ${healthFailed} 个必需项未通过`}</div><button className="twb-wide" disabled={!ready || state.loading.includes('preview')} onClick={() => { setShowCommand(true); void store.preview() }}><Terminal size={15} />预览执行命令</button>{state.preview && <details className="twb-command" open={showCommand} onToggle={event => setShowCommand(event.currentTarget.open)}><summary>查看执行命令</summary><div><span>执行命令</span><button onClick={() => { void navigator.clipboard.writeText(state.preview!.display).then(() => store.notify('命令已复制。'), () => store.notify('剪贴板不可用，可选中下方命令复制。')) }}><Copy size={12} />复制</button></div><pre tabIndex={0}>{state.preview.display}</pre><details className="twb-identity"><summary>工作目录</summary><code>{state.preview.cwd}</code></details></details>}<p className="twb-muted twb-hint">运行完成、进程清理完毕且证据完整，才可判定有效通过。</p></div></aside></div></div>
}
function RunLive({ store, state, onAgent }: ModuleProps) {
  const [follow, setFollow] = useState(true); const log = useRef<HTMLPreElement>(null); const section = useRef<HTMLElement>(null); const previous = useRef('')
  useEffect(() => { if (follow && log.current) log.current.scrollTop = log.current.scrollHeight }, [follow, state.logs.text])
  useEffect(() => { if (state.task?.taskId && previous.current !== state.task.taskId) { if (state.loading.includes('start')) section.current?.scrollIntoView({ block: 'start' }); previous.current = state.task.taskId } }, [state.task?.taskId, state.loading])
  const task = state.task
  const runId = task?.archiveComplete && terminal(task.status) ? task.runId : ''
  const projectId = task?.projectId ?? ''
  const [last, setLast] = useState<{ runId: string; projectId: string; evidence?: ReturnType<typeof resultEvidence> }>()
  useEffect(() => {
    if (!runId || !projectId) return
    let current = true
    void value(store.api.artifact(projectId, runId, 'result.json')).then(artifact => {
      const evidence = resultEvidence(artifact.content)
      if (current) setLast({ runId, projectId, evidence: evidence.error ? undefined : evidence })
    }).catch(() => { if (current) setLast({ runId, projectId }) })
    return () => { current = false }
  }, [store, runId, projectId])
  const evidence = last?.runId === runId && last.projectId === projectId ? last.evidence : undefined
  const summary = evidence?.summary
  const failures = evidence?.cases.filter(item => item.executed && !item.outOfScope && ['fail', 'error'].includes(item.status)) ?? []
  if (!task) return null
  const active = !terminal(task.status); const reportIndex = task.command.argv.indexOf('--report'); const html = reportIndex >= 0 && task.command.argv[reportIndex + 1] === 'html'
  const stopped = !active && ['cancelled', 'interrupted', 'orphaned'].includes(task.status)
  const description = active ? '日志持续更新，等待执行、进程清理与结果检查。' : task.status === 'cancelled' ? '本次运行已停止，未完成的测试与结果不计为通过。请查看已有证据，确认环境后重新执行。' : stopped ? '本次运行已中断，未完成的测试与结果不计为通过。历史证据可用于排查，确认环境后重新执行。' : statusName(task.message) || localize(task.message) || '查看结果、环境门禁和原始证据确认结论。'
  const totalCases = state.collection?.value.items.length || 0
  const progress = totalCases > 0 ? parseCaseProgressFromLogs(state.logs.text, totalCases) : { completed: 0, total: 0, success: 0, fail: 0, error: 0, skipped: 0, passFlaky: 0 }
  const percent = progress.total > 0 ? Math.min(100, Math.round(progress.completed / progress.total * 100)) : 0
  return <section ref={section} className="twb-card twb-runtime" aria-label="运行现场"><div className="twb-section-head"><div><h2>运行详情 <Status value={task.status} namespace="execution" /></h2><details className="twb-identity"><summary>运行信息</summary><code>{task.runId || task.taskId}</code></details></div><div className="twb-flags"><button disabled={active || !task.runId} title={active ? '运行尚未结束，结束后才能分析结果。' : !task.runId ? '本次运行尚未生成 run ID。' : undefined} onClick={() => onAgent({ objective: `分析本次测试运行 ${task.runId}，定位失败原因与下一步`, runId: task.runId, env: task.env, sources: [task.outputDir], expected: ['从该 run ID 的 run-manifest.json 与 result.json 提取实际执行目标', '读取完整归档与环境结论，定位失败原因并引用证据', '保留首次失败，不以跳过或中断代替通过', '需要修改或回归时给出精确目标并写入新的独立证据'] })}><Bot size={15} />分析结果</button><button className="twb-danger" disabled={!active || state.loading.includes('stop')} onClick={() => { void store.stop(task.taskId) }}><Square size={13} />{state.loading.includes('stop') ? '停止中…' : task.status === 'cleanup-failed' ? '重试清理' : '停止运行'}</button></div></div><div className="twb-runtime-outcome"><div><strong>{active ? '运行尚未完成' : task.status === 'cancelled' ? '运行已取消' : stopped ? '运行已中断' : task.effectivePass ? '本次测试有效通过' : '本次运行未有效通过'}</strong><p>{description}</p>{task.environmentOverride && <div className="twb-alert twb-env-override" role="note"><strong>环境异常下人工放行</strong><p>{`原因：${task.environmentOverride.reason} · ${task.environmentOverride.at}`}</p><p className="twb-muted">本次运行不计为环境已验证；有效通过仍为否。</p></div>}{stopped && task.message && <details className="twb-runtime-diagnostic"><summary>运行诊断</summary><pre>{localize(task.message)}</pre></details>}</div><div className="twb-flags"><Flag label="证据完整" ok={task.archiveComplete} pending={active} /><Flag label="有效通过" ok={task.effectivePass && !stopped} pending={active} quality /></div></div>{summary && <dl className="twb-run-summary" aria-label="本次归档结果">
    {([['实际执行', 'executed'], ['通过', 'success'], ['失败', 'fail'], ['错误', 'error'], ['跳过', 'skipped']] as const).map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{typeof summary[key] === 'number' ? summary[key] : '—'}</dd></div>)}
  </dl>}
  {!stopped && failures.length > 0 && <section className="twb-run-failures" aria-label="失败交接">
    <h3>需要排查 · {failures.length}</h3>
    {failures.map((item, index) => <div key={index}>
      <details>
        <summary>{item.caseId} {item.name || item.nodeid || '执行异常'} · {item.steps.length} 条步骤记录</summary>
        {item.nodeid && <code>{item.nodeid}</code>}
        <pre>{item.error || '请核对原始证据'}</pre>
      </details>
      <button type="button" onClick={() => onAgent({
        objective: '排查本次失败，提出修复和原步骤复验方案',
        runId, env: task.env, sources: [task.outputDir],
        caseIds: item.caseId ? [item.caseId] : [], nodeids: item.nodeid ? [item.nodeid] : [],
        expected: [
          `核对 result.json 的 cases[${evidence?.cases.indexOf(item)}] 与运行清单，以原始证据为准`,
          '定位首个失败步骤，核对脱敏请求、响应、预期值和实际值，标出缺失证据',
          '保留首次失败，修复经授权后按原环境与依赖复验，单独归档并交 QA 确认',
        ],
      })}>交 Agent 排查</button>
    </div>)}
  </section>}
  {active && totalCases > 0 && <div className="twb-run-progress" role="progressregion" aria-label="测试执行进度" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.completed}><div className="twb-run-progress-bar"><div className="twb-run-progress-fill" style={{ width: `${percent}%` }} /></div><div className="twb-run-progress-numbers"><span><strong>{progress.completed}</strong>/<strong>{progress.total}</strong> 已完成</span><span>{percent}%</span><span className="twb-tone-green">通过 {progress.success}</span><span className="twb-tone-red">失败 {progress.fail}</span>{progress.error > 0 && <span className="twb-tone-red">错误 {progress.error}</span>}{progress.skipped > 0 && <span className="twb-muted">跳过 {progress.skipped}</span>}</div></div>}<div className="twb-runtime-meta"><span>环境 <strong>{task.env}</strong></span><span>套件 <strong>{task.suite}</strong></span><span>退出码 <strong>{task.exitCode ?? '—'}</strong></span><div>{html && <button className="twb-link" disabled={active || !task.runId} onClick={() => { void store.openArtifact(task.runId, 'report.html') }}>HTML 报告</button>}<button className="twb-link" disabled={active || !task.runId} onClick={() => { void store.openArtifact(task.runId) }}>用例结果与原始证据</button></div></div><details className="twb-run-log"><summary><Terminal size={14} />运行日志{active ? ' · 实时' : ''}</summary><div className="twb-log-toolbar"><label><input type="checkbox" checked={follow} onChange={event => setFollow(event.target.checked)} />跟随最新输出</label></div><pre className="twb-log" aria-label="运行日志" ref={log} tabIndex={0}>{state.logs.text || '等待运行日志…'}</pre><div className="twb-log-foot"><span>{state.logs.done ? '日志已结束' : active ? '正在接收日志' : '等待日志收尾'}</span><span>{task.createdAt}</span></div></details></section>
}
