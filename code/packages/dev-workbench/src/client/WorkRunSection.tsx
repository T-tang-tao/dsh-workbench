import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, ChevronRight, ExternalLink, RefreshCw, XCircle } from 'lucide-react'
import type { LogView, ProjectView, Run, RunStatus, Step, StepAcceptRequest, Work } from '../shared/api.js'
import { errorText, listWorkRunRows, value, type WorkbenchRemote } from './api.js'
import { Badge, Empty, Field, Loading, WorkReasonDialog, formatTime, type Tone } from './ui.js'

const statusLabels: Record<RunStatus, string> = {
  queued: '排队中', starting: '准备启动', running: '执行中', succeeded: '执行成功',
  failed: '执行失败', timed_out: '执行超时', canceled: '已取消', interrupted: '已中断', rejected: '已拒绝',
}
const statusTones: Record<RunStatus, Tone> = {
  queued: 'gray', starting: 'blue', running: 'blue', succeeded: 'green',
  failed: 'red', timed_out: 'red', canceled: 'gray', interrupted: 'amber', rejected: 'red',
}
const executorLabels: Record<Run['executorType'], string> = {
  agent: 'Agent', tool: 'Tool', test_engine: '自动化测试', workbench_task: 'Workbench Task',
  python_runtime: 'Python Runtime', command_executor: '命令执行器', external: '外部执行器',
}
const evidenceLabels: Record<Run['evidenceRefs'][number]['kind'], string> = {
  log: '日志', report: '报告', eval: '评估', review: '评审', commit: '代码提交',
  test_result: '测试结果', output: '输出成果', external_link: '外部链接',
}
const sourceLabels: Record<Run['evidenceRefs'][number]['sourceSystem'], string> = {
  superagent: 'SuperAgent', workbench: 'Workbench', python_runtime: 'Python Runtime', git: 'Git', external: '外部来源',
}
const activeStatuses: RunStatus[] = ['queued', 'starting', 'running']

export function runStatusLabel(status: RunStatus): string { return statusLabels[status] }
export function runExecutorLabel(executor: Run['executorType']): string { return executorLabels[executor] }
export function isRunActive(status: RunStatus): boolean { return activeStatuses.includes(status) }

export function filterLogLines(text: string, query = '', errorOnly = false): { line: string; index: number }[] {
  const normalized = query.trim().toLocaleLowerCase()
  return text.split(/\r?\n/).map((line, index) => ({ line, index })).filter(item =>
    (!normalized || item.line.toLocaleLowerCase().includes(normalized)) &&
    (!errorOnly || /error|fail|exception|traceback|fatal|错误|失败|异常/i.test(item.line)))
}

export function redactLogText(text: string): string {
  return text
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*[:=]\s*)["']?[^"'\s,;]+/gi, '$1[REDACTED]')
    .replace(/\beyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
}

function WorkTestStart({ api, work, steps, blocked, onDone, onClose }: { api: WorkbenchRemote; work: Work; steps: Step[]; blocked: boolean; onDone: (work: Work, run: Run) => void; onClose: () => void }) {
  const [revision] = useState(work.revision)
  const [stepId,setStep] = useState(steps.length===1 ? steps[0].stepId : '')
  const [projectId,setProject] = useState(work.projectLinks.length===1 ? work.projectLinks[0].projectId : '')
  const [project,setCatalog] = useState<ProjectView>()
  const [env,setEnv] = useState(''), [caseId,setCase] = useState('')
  const [error,setError] = useState(''), [saving,setSaving] = useState(false)
  const key = useMemo(() => 'work-test:'+(globalThis.crypto?.randomUUID?.()??Date.now()+'-'+Math.random()), [projectId,stepId,env,caseId])
  useEffect(() => {
    let current=true
    setCatalog(undefined); setError(''); setEnv(''); setCase('')
    if(projectId) void value(api.project(projectId)).then(p=>{if(current){if(p.project.id===projectId)setCatalog(p);else setError('项目范围已变化')}},e=>{if(current)setError(errorText(e))})
    return ()=>{current=false}
  },[api,projectId])
  const cases=useMemo(()=>{const rows=project?.cases??[],seen=new Set<string>(),duplicates=new Set<string>();for(const c of rows){if(seen.has(c.caseId))duplicates.add(c.caseId);seen.add(c.caseId)}return rows.filter(c=>c.implemented&&!duplicates.has(c.caseId))},[project])
  const ready=!blocked&&project?.project.id===projectId&&work.revision===revision&&steps.some(s=>s.stepId===stepId)&&work.projectLinks.some(l=>l.projectId===projectId)&&project?.environments.some(e=>e.id===env)&&cases.some(c=>c.caseId===caseId)
  const start=async(event:React.FormEvent)=>{
    event.preventDefault()
    if(!ready||saving)return
    setSaving(true);setError('')
    try{
      const health=await value(api.environmentHealth(projectId,env,true))
      if(!health.passed||health.stale)throw Error('环境预检未通过')
      const run=await value(api.startWorkTestRun({workId:work.workId,stepId,expectedWorkRevision:revision,idempotencyKey:key,testRequest:{projectId,env,suite:'all',level:'all',selection:'selected',caseIds:[caseId],nodeids:[],report:'json'}}))
      if(run.stepId!==stepId||run.executorType!=='test_engine')throw Error('执行范围不符，请刷新')
      const latest=await value(api.getWork(work.workId))
      if(!latest||latest.workId!==work.workId||!latest.runs?.some(r=>r.runId===run.runId))throw Error('执行记录未回读，请刷新')
      onDone(latest,run)
    }catch(e){setError(errorText(e))}finally{setSaving(false)}
  }
  const select=(title:string,value:string,set:(v:string)=>void,options:readonly {id:string;label:string}[])=><Field title={title}><select aria-label={title} disabled={saving} value={value} onChange={e=>set(e.target.value)}><option value="">请选择</option>{options.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></Field>
  return <form className="twb-work-plan-form twb-work-test-start" onSubmit={start}>
    {select('测试步骤',stepId,setStep,steps.map(s=>({id:s.stepId,label:s.title})))}
    {select('测试项目',projectId,setProject,work.projectLinks.map(l=>({id:l.projectId,label:l.projectId})))}
    {select('测试环境',env,setEnv,project?.environments.map(e=>({id:e.id,label:e.id}))??[])}
    {select('测试用例',caseId,setCase,cases.map(c=>({id:c.caseId,label:c.title+' · '+c.caseId})))}
    <p>{projectId&&!project&&!error?'正在读取项目用例…':project&&!cases.length?'无可执行用例。':'执行所选用例的全部参数实例。'}{work.revision!==revision?'工作修订已变化，请重新打开。':''}</p>
    {error&&<p role="alert">{error}</p>}
    <div className="twb-work-form-actions"><button type="button" disabled={saving} onClick={onClose}>取消</button><button type="submit" disabled={!ready||saving} className="twb-primary">开始测试</button></div>
  </form>
}

export function WorkRunSection({ api, work, readOnly = false, onWorkUpdated }: { api: WorkbenchRemote; work: Work; readOnly?: boolean; onWorkUpdated: (work: Work) => void }) {
  const [runs, setRuns] = useState<Run[]>(work.runs ?? [])
  const hasSnapshot = useRef(work.runs !== undefined)
  const [logViews, setLogViews] = useState<Record<string, LogView>>({})
  const [logLoadingRunId, setLogLoadingRunId] = useState('')
  const [logErrors, setLogErrors] = useState<Record<string, string>>({})
  const [logQueries, setLogQueries] = useState<Record<string, string>>({})
  const [logErrorOnly, setLogErrorOnly] = useState<string[]>([])
  const [loading, setLoading] = useState(work.runs === undefined)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({})
  const [contextNotices, setContextNotices] = useState<Record<string, string>>({})
  const [busyRunId, setBusyRunId] = useState('')
  const [startingTest,setStartingTest] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<Run | null>(null)
  const [acceptTarget, setAcceptTarget] = useState<StepAcceptRequest>()
  const [cancelReason, setCancelReason] = useState('用户从 Work 执行详情发起取消')
  const [cancelError, setCancelError] = useState('')
  const [selectedStepId, setSelectedStepId] = useState('')
  const [expandedRunIds, setExpandedRunIds] = useState<string[]>(() => work.runs?.[0] ? [work.runs[0].runId] : [])

  const loadRuns = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true)
    else if (!hasSnapshot.current) setLoading(true)
    setLoadError('')
    try {
      const result = await value(listWorkRunRows(api, work.workId))
      setRuns(result)
      hasSnapshot.current = true
      setExpandedRunIds(current => current.length ? current : result[0] ? [result[0].runId] : [])
    } catch (error) {
      setLoadError(errorText(error))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [api, work.workId])

  useEffect(() => { void loadRuns() }, [loadRuns, work.revision])

  const visibleRuns = useMemo(() => runs
    .filter(run => !selectedStepId || run.stepId === selectedStepId)
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [runs, selectedStepId])

  const confirmContext = async (run: Run) => {
    const manifest = run.contextManifest
    if (busyRunId || !manifest || manifest.state !== 'requires_confirmation') return
    setBusyRunId(run.runId)
    setActionErrors(current => ({ ...current, [run.runId]: '' }))
    try {
      const latestWork = await value(api.getWork(work.workId))
      if (!latestWork) throw new Error('工作任务不存在，无法确认上下文')
      const updated = await value(api.confirmWorkRunContext({
        workId: work.workId, runId: run.runId, contextId: manifest.contextId,
        expectedWorkRevision: latestWork.revision, expectedRevision: run.revision,
        reason: '用户确认继续使用清单中标记为 stale 的上下文快照',
      }))
      setRuns(current => current.map(item => item.runId === updated.runId ? updated : item))
      setContextNotices(current => ({ ...current, [run.runId]: '快照已确认。请使用原请求及幂等键提交；不会自动执行。' }))
    } catch (error) {
      setActionErrors(current => ({ ...current, [run.runId]: errorText(error) }))
    } finally { setBusyRunId('') }
  }

  const refreshRun = async (run: Run) => {
    if (busyRunId) return
    setBusyRunId(run.runId)
    setActionErrors(current => ({ ...current, [run.runId]: '' }))
    try {
      const updated = await value(api.refreshWorkRun(work.workId, run.runId))
      setRuns(current => current.map(item => item.runId === updated.runId ? updated : item))
      const latest = await value(api.getWork(work.workId))
      if (latest) onWorkUpdated(latest)
    } catch (error) {
      setActionErrors(current => ({ ...current, [run.runId]: errorText(error) }))
    } finally { setBusyRunId('') }
  }

  const cancelRun = async () => {
    if (!cancelTarget || readOnly || busyRunId || !cancelReason.trim()) return
    const run = cancelTarget
    setBusyRunId(run.runId)
    setCancelError('')
    setActionErrors(current => ({ ...current, [run.runId]: '' }))
    try {
      const updated = await value(api.cancelWorkRun(work.workId, run.runId, cancelReason.trim()))
      setRuns(current => current.map(item => item.runId === updated.runId ? updated : item))
      setCancelTarget(null)
    } catch (error) {
      setCancelError(errorText(error))
    } finally { setBusyRunId('') }
  }

  const acceptStep = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!acceptTarget || readOnly || busyRunId || !cancelReason.trim() || work.revision !== acceptTarget.expectedWorkRevision) return
    setBusyRunId(acceptTarget.runId); setCancelError('')
    try {
      onWorkUpdated(await value(api.acceptWorkStep({ ...acceptTarget, reason: cancelReason.trim() })))
      setAcceptTarget(undefined)
    } catch (error) { setCancelError(errorText(error)) } finally { setBusyRunId('') }
  }

  const toggleExpanded = (runId: string) => setExpandedRunIds(current =>
    current.includes(runId) ? current.filter(id => id !== runId) : [...current, runId])

  const loadLogs = async (run: Run, reset = false) => {
    if (!run.taskId || logLoadingRunId) return
    const cursor = reset ? 0 : logViews[run.runId]?.nextCursor ?? 0
    setLogLoadingRunId(run.runId)
    setLogErrors(current => ({ ...current, [run.runId]: '' }))
    try {
      const page = await value(api.logs(run.taskId, cursor))
      setLogViews(current => {
        const previous = reset ? '' : current[run.runId]?.text ?? ''
        return { ...current, [run.runId]: { ...page, text: previous + page.text } }
      })
    } catch (error) {
      setLogErrors(current => ({ ...current, [run.runId]: errorText(error) }))
    } finally { setLogLoadingRunId('') }
  }

  const startSteps=(work.steps??[]).filter(step=>step.status==='ready'&&work.plans?.some(p=>p.planId===step.planId&&p.planId===work.activePlanId&&p.status==='active')&&step.dependsOn.every(id=>work.steps?.some(s=>s.stepId===id&&['succeeded','skipped'].includes(s.status)))&&![...runs,...(work.runs??[])].some(r=>r.stepId===step.stepId))
  const canStart=work.status==='in_progress'&&!readOnly&&!loading&&!refreshing&&!loadError&&startSteps.length>0&&(work.projectLinks?.length??0)>0&&!runs.some(r=>isRunActive(r.status))
  return <section className="twb-work-runs" aria-label="任务执行历史">
    <div className="twb-work-runs-heading">
      <div><h3>执行历史</h3><p>每次执行单独记录结果与证据；执行成功不等于步骤已验收。</p></div>
      <div className="twb-work-runs-toolbar">
        <label>按步骤筛选
          <select aria-label="按步骤筛选执行记录" value={selectedStepId} onChange={event => setSelectedStepId(event.target.value)}>
            <option value="">全部步骤</option>
            {(work.steps ?? []).map(step => <option key={step.stepId} value={step.stepId}>{step.order}. {step.title}</option>)}
          </select>
        </label>
        {canStart&&!startingTest&&<button type="button" onClick={()=>setStartingTest(true)}>发起测试</button>}
        <button type="button" disabled={refreshing} onClick={() => void loadRuns(true)}><RefreshCw size={13} className={refreshing ? 'twb-spin' : ''} />刷新</button>
      </div>
    </div>
    {!readOnly&&startingTest&&<WorkTestStart api={api} work={work} steps={startSteps} blocked={!canStart} onClose={()=>setStartingTest(false)} onDone={(w,r)=>{setStartingTest(false);setSelectedStepId(r.stepId??'');setExpandedRunIds([r.runId]);onWorkUpdated(w)}}/>}
    {loadError && <div className="twb-alert" role="status"><strong>执行历史刷新失败</strong><span>{loadError}</span><button type="button" onClick={() => void loadRuns(true)}>重试</button></div>}
    {loading ? <Loading label="正在读取执行历史…" /> : !visibleRuns.length
      ? loadError && !hasSnapshot.current ? null
        : <Empty title={selectedStepId ? '此步骤暂无执行记录' : '尚无执行记录'}><p>{selectedStepId ? '清除步骤筛选以查看该工作任务的其他执行记录。' : 'Agent 或测试引擎启动后，每次执行尝试都会出现在这里。'}</p></Empty>
      : <ol className="twb-work-run-list">
        {visibleRuns.map(run => {
          const expanded = expandedRunIds.includes(run.runId)
          const awaitingContextConfirmation = run.contextManifest?.state === 'requires_confirmation'
          const canRefresh = !awaitingContextConfirmation && (
            run.executorType === 'agent' || (run.executorType === 'test_engine' && run.status !== 'queued')
          )
          const canCancel = isRunActive(run.status) && (run.executorType === 'agent' || run.executorType === 'test_engine')
          const busy = busyRunId === run.runId
          const step = (work.steps ?? []).find(item => item.stepId === run.stepId)
          const plan = work.plans?.find(item => item.planId === step?.planId && item.planId === work.activePlanId && item.status === 'active')
          const canAccept = !readOnly && !loadError && !refreshing && plan && step && ['ready','assigned','running','reviewing'].includes(step.status) &&
            step.dependsOn.every(id => work.steps?.some(item => item.stepId === id && ['succeeded','skipped'].includes(item.status))) &&
            run.executorType === 'test_engine' && run.status === 'succeeded' && run.archiveComplete && run.effectivePass === true &&
            run.evidenceRefs.some(item => item.kind === 'test_result') && !runs.some(item => item.stepId === run.stepId && item.attempt > run.attempt)
          return <li key={run.runId} className={run.status === 'failed' || run.status === 'timed_out' ? 'is-failed' : ''}>
            <button type="button" className="twb-work-run-summary" aria-expanded={expanded} onClick={() => toggleExpanded(run.runId)}>
              <span className="twb-work-run-chevron">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
              <span className="twb-work-run-main">
                <strong>{step ? step.title : '任务级执行'} · 第 {run.attempt} 次尝试</strong>
                <small>{executorLabels[run.executorType]} · {formatTime(run.startedAt || run.createdAt)}{run.endedAt ? ` — ${formatTime(run.endedAt)}` : ''}</small>
              </span>
              <Badge tone={statusTones[run.status]}>{statusLabels[run.status]}</Badge>
              {run.executorType === 'test_engine' && run.status === 'succeeded' && <Badge tone={run.archiveComplete && run.effectivePass === true ? 'green' : 'amber'}>{run.archiveComplete && run.effectivePass === true ? '测试有效通过' : '测试未确认通过'}</Badge>}
            </button>
            {expanded && <div className="twb-work-run-detail">
              <div className="twb-work-run-actions">
                {canRefresh && <button type="button" disabled={!!busyRunId} onClick={() => void refreshRun(run)}><RefreshCw size={13} className={busy ? 'twb-spin' : ''} />{busy ? '处理中…' : '同步执行状态'}</button>}
                {canCancel && !readOnly && <button type="button" className="twb-danger" disabled={!!busyRunId} onClick={() => { setCancelTarget(run); setCancelReason('用户从 Work 执行详情发起取消'); setCancelError('') }}><XCircle size={13} />取消执行</button>}
                {canAccept && <button type="button" disabled={!!busyRunId} onClick={() => { setCancelReason(''); setCancelError(''); setAcceptTarget({ workId: work.workId, planId: plan.planId, stepId: step.stepId, runId: run.runId, expectedWorkRevision: work.revision, expectedPlanRevision: plan.revision, expectedRevision: step.revision, reason: '' }) }}>验收步骤</button>}
                <Badge tone={run.archiveComplete ? 'green' : 'amber'}>归档{run.archiveComplete ? '完整' : '未完整'}</Badge>
                {run.effectivePass !== undefined && <Badge tone={run.effectivePass ? 'green' : 'red'}>有效测试{run.effectivePass ? '通过' : '未通过'}</Badge>}
              </div>
              {actionErrors[run.runId] && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{actionErrors[run.runId]}</span></div>}
              {contextNotices[run.runId] && <p className="twb-work-run-context-notice" role="status">{contextNotices[run.runId]}</p>}
              {run.errorSummary && <div className="twb-work-run-error"><AlertCircle size={15} /><div><strong>错误摘要</strong><p>{redactLogText(run.errorSummary)}</p></div></div>}
              <dl className="twb-work-run-meta">
                {Object.entries({'Run ID':run.runId,'Step ID':run.stepId,'任务单':run.ticketId,'Assignment':run.assignmentId,'Session':run.sessionId,'TaskManager Task':run.taskId,'Python Run':run.pythonRunId,'退出码':run.exitCode,'代码版本':run.codeRevision,'环境指纹':run.environmentFingerprint,'创建时间':formatTime(run.createdAt),'更新时间':formatTime(run.updatedAt)}).filter(([,v])=>v!==undefined&&v!==null&&v!=='').map(([label,v])=><div key={label}><dt>{label}</dt><dd>{['退出码','创建时间','更新时间'].includes(label)?v:<code>{v}</code>}</dd></div>)}
              </dl>
              {run.retryOfRunId && <p className="twb-work-run-retry">重试来源：<code>{run.retryOfRunId}</code> · {run.retryReason}</p>}
              {Object.keys(run.metrics).length > 0 && <div className="twb-work-run-metrics"><strong>执行指标</strong>{Object.entries(run.metrics).map(([key, metric]) => <span key={key}>{key}：{String(metric)}</span>)}</div>}
              <section className="twb-work-run-evidence">
                <h4>日志引用 <span>{run.logRefs.length}</span></h4>
                {run.logRefs.length ? <ul>{run.logRefs.map(ref => <li key={ref}><code>{ref}</code><small>来源日志引用</small></li>)}</ul> : <p className="twb-muted">当前 Run 未提供独立日志引用。</p>}
                {run.executorType === 'test_engine' && run.taskId && <>
                  <div className="twb-work-run-log-toolbar">
                    <button type="button" disabled={!!logLoadingRunId} onClick={() => void loadLogs(run, true)}><RefreshCw size={12} className={logLoadingRunId === run.runId ? 'twb-spin' : ''} />{logViews[run.runId] ? '重新读取日志' : '加载 Task 日志'}</button>
                    {logViews[run.runId] && <small>{logViews[run.runId].done ? '日志已读取完毕' : '日志仍可能追加'}</small>}
                  </div>
                  {logErrors[run.runId] && <p className="twb-tone-amber" role="alert">日志读取失败：{logErrors[run.runId]}</p>}
                  {logViews[run.runId] && <>
                    <div className="twb-work-run-log-filters">
                      <input aria-label="搜索日志内容" placeholder="搜索日志关键字…" value={logQueries[run.runId] ?? ''} onChange={event => setLogQueries(current => ({ ...current, [run.runId]: event.target.value }))} />
                      <label><input type="checkbox" checked={logErrorOnly.includes(run.runId)} onChange={event => setLogErrorOnly(current => event.target.checked ? [...current, run.runId] : current.filter(id => id !== run.runId))} />只看错误行</label>
                    </div>
                    {(() => {
                      const rawLog = redactLogText(logViews[run.runId].text)
                      const lines = rawLog.split(/\r?\n/)
                      const matches = filterLogLines(rawLog, logQueries[run.runId] ?? '', logErrorOnly.includes(run.runId))
                      return <>
                        <p className="twb-work-run-log-count">显示 {matches.length} / {lines.length} 行</p>
                        <pre className="twb-work-run-log-content">{matches.length ? matches.map(item => <span key={item.index} className="twb-work-run-log-line"><i>{item.index + 1}</i>{item.line || ' '}{'\n'}</span>) : '没有符合条件的日志行。'}</pre>
                      </>
                    })()}
                  </>}
                  {logViews[run.runId] && !logViews[run.runId].done && <button type="button" className="twb-work-run-log-more" disabled={!!logLoadingRunId} onClick={() => void loadLogs(run)}>{logLoadingRunId === run.runId ? '正在读取…' : '继续读取后续日志'}</button>}
                </>}
              </section>
              <section className="twb-work-run-evidence">
                <h4>执行证据 <span>{run.evidenceRefs.length}</span></h4>
                {run.evidenceRefs.length ? <ul>{run.evidenceRefs.map(item => {
                  const href = item.kind === 'external_link' && /^https:\/\//i.test(item.locator) ? item.locator : ''
                  return <li key={item.evidenceId}>
                    <div><Badge tone="gray">{evidenceLabels[item.kind]}</Badge><strong>{item.title || item.locator}</strong><small>{sourceLabels[item.sourceSystem]} · {formatTime(item.createdAt)}</small></div>
                    {href ? <a href={href} target="_blank" rel="noreferrer"><ExternalLink size={12} />打开来源</a> : <code>{item.locator}</code>}
                    {item.checksum && <small>Checksum：{item.checksum}</small>}
                  </li>
                })}</ul> : <p className="twb-muted">当前 Run 尚未追加 EvidenceRef。</p>}
              </section>
              {run.contextManifest && <section className="twb-work-run-context">
                <h4>执行上下文清单 <span>{run.contextManifest.items.length} 项</span></h4>
                <div className="twb-work-run-context-summary">
                  <Badge tone={run.contextManifest.state === 'ready' ? 'green' : run.contextManifest.state === 'requires_confirmation' ? 'amber' : 'red'}>
                    {run.contextManifest.state === 'ready' ? '上下文就绪' : run.contextManifest.state === 'requires_confirmation' ? '需要确认过期来源' : '上下文阻断'}
                  </Badge>
                  <small>策略版本 {run.contextManifest.policyRevision} · 过期策略 {run.contextManifest.staleBehavior === 'block' ? '阻断' : '人工确认'} · 组装于 {formatTime(run.contextManifest.assembledAt)}</small>
                </div>
                {run.contextManifest.missingRequired.length > 0 && <p className="twb-tone-red">缺少必需来源：{run.contextManifest.missingRequired.join('、')}</p>}
                {run.contextManifest.blockedReasons.map((reason, index) => <p className="twb-tone-red" key={index}>{reason}</p>)}
                {run.contextManifest.warnings.map((warning, index) => <p className="twb-tone-amber" key={index}>{warning}</p>)}
                {run.contextManifest.staleConfirmedAt && <p className="twb-muted">已由 {run.contextManifest.staleConfirmedBy} 于 {formatTime(run.contextManifest.staleConfirmedAt)} 确认使用此快照：{run.contextManifest.staleConfirmationReason}</p>}
                <ul>{run.contextManifest.items.map(item => <li key={item.itemId}>
                  <div><Badge tone="gray">{item.itemType}</Badge><strong>{item.sourceId}</strong><small>{item.includedReason}</small></div>
                  <div className="twb-work-run-context-meta">
                    <Badge tone={item.permissionDecision === 'allowed' ? 'green' : 'red'}>权限 {item.permissionDecision}</Badge>
                    <Badge tone={item.freshness === 'fresh' ? 'green' : item.freshness === 'stale' ? 'amber' : 'gray'}>版本 {item.freshness}</Badge>
                    <small>{item.detailLevel === 'summary_only' ? '仅摘要' : '完整上下文'}</small>
                  </div>
                  <code>Locator: {item.sourceLocator}</code>
                  {item.sourceRevision && <code>Revision: {item.sourceRevision}</code>}
                  {item.checksum && <code>SHA256: {item.checksum}</code>}
                  {item.metadata && <small>Metadata: {Object.entries(item.metadata).map(([key, value]) => `${key}=${String(value)}`).join(' · ')}</small>}
                </li>)}</ul>
                {run.contextManifest.state === 'requires_confirmation' && run.status === 'queued' && <button type="button" disabled={!!busyRunId} onClick={() => void confirmContext(run)}>
                  {busyRunId === run.runId ? '正在确认…' : '确认使用此上下文快照'}
                </button>}
              </section>}
              <section className="twb-work-run-timeline">
                <h4>状态时间线 <span>{run.statusHistory.length}</span></h4>
                {run.statusHistory.length ? <ol>{[...run.statusHistory].reverse().map(event => <li key={event.eventId}>
                  <div><Badge tone={statusTones[event.to]}>{statusLabels[event.to]}</Badge><small>{formatTime(event.changedAt)} · {event.changedBy}</small></div>
                  <p>{event.reason}</p>
                </li>)}</ol> : <p className="twb-muted">尚无状态变更事件。</p>}
              </section>
            </div>}
          </li>
        })}
      </ol>}
    {(cancelTarget || acceptTarget) && <WorkReasonDialog className={acceptTarget ? 'twb-work-run-accept' : 'twb-work-transition-dialog'} titleId="twb-work-run-change-title" title={acceptTarget ? '验收步骤' : '取消执行'} reason={cancelReason} saving={!!busyRunId} blocked={readOnly || !!acceptTarget && work.revision !== acceptTarget.expectedWorkRevision} error={cancelError} onReason={setCancelReason} onClose={() => { setCancelTarget(null); setAcceptTarget(undefined) }} onSubmit={acceptTarget ? acceptStep : event => { event.preventDefault(); void cancelRun() }}>
      <p>Run {acceptTarget?.runId ?? cancelTarget?.runId}{cancelTarget && " · 最终状态以刷新为准"}</p>
      {acceptTarget && work.revision !== acceptTarget.expectedWorkRevision && <p role="alert">工作修订已变化，请重新打开。</p>}
    </WorkReasonDialog>}
  </section>
}
