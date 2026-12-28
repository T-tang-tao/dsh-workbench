import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { WorkPlanStatus, StepStatus, Work, PlanTransitionRequest, StepTransitionRequest } from '../shared/api.js'
import type { LegacyPlanProjection } from '../work/legacy-plan-adapter.js'
import { errorText, value, type WorkbenchRemote } from './api.js'
import { PLAN_STATUS_LABEL, NODE_STATUS_LABEL, STAGE_LABEL, STATUS_LABEL } from '../superagent/client/labels.js'
import type { StageName, TicketStatus } from '../superagent/shared/api.js'
import { Badge, formatTime, WorkReasonDialog, type Tone } from './ui.js'
import { planAttentionState, type PlanAttentionTarget } from './modules/collab.js'

const planLabels: Record<WorkPlanStatus, string> = {
  draft: '草稿', proposed: '待审核', accepted: '已批准', active: '执行中',
  completed: '已完成', superseded: '已被替代', rejected: '已拒绝',
}
const stepLabels: Record<StepStatus, string> = {
  pending: '待处理', ready: '就绪', assigned: '已分配', running: '执行中',
  waiting_human: '待人工处理', reviewing: '审核中', succeeded: '已完成',
  failed: '失败', blocked: '阻塞', canceled: '已取消', skipped: '已跳过',
}
const planTone = (status: WorkPlanStatus): Tone => status === 'active' || status === 'accepted' ? 'blue' : status === 'completed' ? 'green' : status === 'rejected' ? 'red' : 'gray'
const stepTone = (status: StepStatus): Tone => status === 'succeeded' || status === 'skipped' ? 'green' : status === 'running' || status === 'ready' ? 'blue' : status === 'blocked' || status === 'failed' ? 'red' : status === 'waiting_human' ? 'amber' : 'gray'
const parseLines = (text: string) => text.split(/\n|;/).map(item => item.trim()).filter(Boolean)

export function WorkPlanSection({ api, work, readOnly = false, onWorkUpdated, refreshToken = 0, focusTarget }: { focusTarget?: PlanAttentionTarget; api: WorkbenchRemote; work: Work; readOnly?: boolean; onWorkUpdated: (work: Work) => void; refreshToken?: number }) {
  const [creatingPlan, setCreatingPlan] = useState(false)
  const [planGoal, setPlanGoal] = useState(work.goal)
  const [planCriteria, setPlanCriteria] = useState('')
  const [planError, setPlanError] = useState('')
  const [saving, setSaving] = useState(false)
  const [change, setChange] = useState<Omit<PlanTransitionRequest, 'reason' | 'runtimeDisposition'> | Omit<StepTransitionRequest, 'reason'>>()
  const [reason, setReason] = useState('')
  const [disposition, setDisposition] = useState<PlanTransitionRequest['runtimeDisposition']>()
  const needsDisposition = !!change && !('stepId' in change) && change.to === 'superseded' &&
    work.steps.some(step => step.planId === change.planId && ['assigned', 'running', 'waiting_human', 'reviewing'].includes(step.status))
  const changedPlan = change ? work.plans.find(plan=>plan.planId===change.planId&&plan.workId===work.workId) : undefined
  const stale = Boolean(change && (change.workId!==work.workId || change.expectedWorkRevision!==work.revision || !changedPlan ||
    ('stepId' in change ? changedPlan.revision!==change.expectedPlanRevision ||
      !work.steps.some(step=>step.stepId===change.stepId&&step.planId===change.planId&&step.revision===change.expectedRevision)
      : changedPlan.revision!==change.expectedRevision)))
  const openChange = (target: NonNullable<typeof change>) => {
    if (readOnly || saving) return
    setReason(''); setDisposition(undefined); setPlanError(''); setChange(target)
  }
  const [stepFormPlanId, setStepFormPlanId] = useState('')
  const [stepTitle, setStepTitle] = useState('')
  const [stepObjective, setStepObjective] = useState('')
  const [stepCriteria, setStepCriteria] = useState('')
  const [stepDependencies, setStepDependencies] = useState<string[]>([])
  const [stepError, setStepError] = useState('')
  const [legacyPlans, setLegacyPlans] = useState<LegacyPlanProjection[]>([])
  const [legacyLoading, setLegacyLoading] = useState(false)
  const [legacyError, setLegacyError] = useState('')
  const [legacyReadKey, setLegacyReadKey] = useState('')
  const [legacyReload, setLegacyReload] = useState(0)
  const legacyKey = JSON.stringify([work.workId, work.revision, refreshToken, legacyReload])
  const legacyPending = legacyReadKey !== legacyKey || legacyLoading

  useEffect(() => {
    let current = true
    setLegacyLoading(true)
    setLegacyError('')
    void value(api.listWorkLegacyPlans(work.workId)).then(result => {
      if (current) setLegacyPlans(result)
    }).catch(error => {
      if (current) { setLegacyPlans([]); setLegacyError(errorText(error)) }
    }).finally(() => {
      if (current) { setLegacyReadKey(legacyKey); setLegacyLoading(false) }
    })
    return () => { current = false }
  }, [api, work.workId, legacyKey])

  const plans = work.plans ?? []
  const focusState=focusTarget?planAttentionState(work,focusTarget):undefined
  const focusedPlan=useRef<HTMLElement|null>(null)
  const consumedFocus=useRef('')
  useLayoutEffect(()=>{
    if(!focusTarget||focusState!=='current'||!focusedPlan.current)return
    const key=JSON.stringify(focusTarget)
    if(consumedFocus.current===key)return
    consumedFocus.current=key
    focusedPlan.current.focus()
    focusedPlan.current.scrollIntoView({block:'nearest'})
  },[focusTarget,focusState])

  const steps = work.steps ?? []
  const openPlanExists = plans.some(plan => ['draft', 'proposed', 'accepted', 'active'].includes(plan.status))

  const createPlan = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const acceptanceCriteria = parseLines(planCriteria)
    if (saving || !planGoal.trim() || !acceptanceCriteria.length) return
    setSaving(true)
    setPlanError('')
    try {
      const updated = await value(api.createWorkPlan({
        workId: work.workId,
        expectedWorkRevision: work.revision,
        goalSnapshot: planGoal.trim(),
        acceptanceCriteria,
      }))
      onWorkUpdated(updated)
      setCreatingPlan(false)
      setPlanCriteria('')
    } catch (error) {
      setPlanError(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  const transitionPlan = (planId: string, planRevision: number, to: WorkPlanStatus) =>
    openChange({ workId: work.workId, planId, expectedWorkRevision: work.revision, expectedRevision: planRevision, to })
  const createStep = async (event: React.FormEvent<HTMLFormElement>, planId: string, planRevision: number) => {
    event.preventDefault()
    const acceptanceCriteria = parseLines(stepCriteria)
    if (saving || !stepTitle.trim() || !stepObjective.trim() || !acceptanceCriteria.length) return
    const planSteps = steps.filter(step => step.planId === planId)
    setSaving(true)
    setStepError('')
    try {
      const updated = await value(api.createWorkStep({
        workId: work.workId,
        planId,
        expectedWorkRevision: work.revision,
        expectedPlanRevision: planRevision,
        title: stepTitle.trim(),
        objective: stepObjective.trim(),
        order: Math.max(0, ...planSteps.map(step => step.order)) + 1,
        dependsOn: stepDependencies,
        acceptanceCriteria,
        authorizationProfile: 'standard',
      }))
      onWorkUpdated(updated)
      setStepFormPlanId('')
      setStepTitle('')
      setStepObjective('')
      setStepCriteria('')
      setStepDependencies([])
    } catch (error) {
      setStepError(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  const transitionStep = (planId: string, planRevision: number, stepId: string, stepRevision: number, to: StepStatus) =>
    openChange({ workId: work.workId, planId, stepId, expectedWorkRevision: work.revision, expectedPlanRevision: planRevision, expectedRevision: stepRevision, to })

  const submitChange = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!change || stale || readOnly || saving || !reason.trim() || (needsDisposition && !disposition)) return
    setPlanError(''); setSaving(true)
    try {
      const updated = await value('stepId' in change
        ? api.transitionWorkStep({ ...change, reason: reason.trim() })
        : api.transitionWorkPlan({ ...change, reason: reason.trim(), ...(needsDisposition && disposition ? { runtimeDisposition: disposition } : {}) }))
      onWorkUpdated(updated); setChange(undefined)
    } catch (error) { setPlanError(errorText(error)) }
    finally { setSaving(false) }
  }
  return <section className="twb-work-plans">
    {focusState==='stale' && <p role="status">计划版本已更新，请核对当前计划后再决定。</p>}
    {change && <WorkReasonDialog className="twb-work-plan-transition" titleId="twb-plan-transition-title"
      title={'stepId' in change ? '步骤：' + stepLabels[change.to] : '计划：' + planLabels[change.to]} reason={reason} saving={saving}
      blocked={stale || readOnly || (needsDisposition && !disposition)} error={planError} onReason={setReason} onClose={() => setChange(undefined)} onSubmit={submitChange}>
      {needsDisposition && <label className="twb-work-form-field">活动执行处理<select value={disposition || ''} disabled={saving} onChange={event => setDisposition(event.target.value as PlanTransitionRequest['runtimeDisposition'])}><option value="">请选择</option><option value="continue_active_runs">继续活动执行</option><option value="stop_and_replan">记录停止重规划（不立即停止）</option></select></label>}
      {stale && <p role="alert">工作或计划修订已变化，请重开。</p>}
    </WorkReasonDialog>}
    <div className="twb-work-plans-heading">
      <div><h3>Work 自有计划与步骤</h3><p>与关联任务单的只读计划分开管理；步骤完成由验收记录确认。</p></div>
      {!readOnly && <button disabled={saving || openPlanExists} onClick={() => { setCreatingPlan(value => !value); setPlanError('') }}><Plus size={14} />新建计划</button>}
    </div>
    {planError && <div className="twb-alert" role="alert"><strong>计划操作失败</strong><span>{planError}</span></div>}
    {creatingPlan && !readOnly && <form className="twb-work-plan-form" onSubmit={createPlan}>
      <label><span>计划目标</span><textarea required rows={2} value={planGoal} onChange={event => setPlanGoal(event.target.value)} /></label>
      <label><span>验收条件（每行一条）</span><textarea required rows={3} value={planCriteria} onChange={event => setPlanCriteria(event.target.value)} placeholder={'交付物可用\n关键场景通过验证'} /></label>
      <div className="twb-work-form-actions"><button type="button" disabled={saving} onClick={() => setCreatingPlan(false)}>取消</button><button className="twb-primary" type="submit" disabled={saving || !planGoal.trim() || !parseLines(planCriteria).length}>{saving ? '正在保存…' : '创建草稿计划'}</button></div>
    </form>}
    {!plans.length && !creatingPlan && <p className="twb-muted">还没有 Work 自有计划；关联任务单的计划见下方，无需复制。</p>}
    <div className="twb-work-plan-list">
      {plans.slice().sort((a, b) => b.version - a.version).map(plan => {
        const planSteps = steps.filter(step => step.planId === plan.planId).sort((a, b) => a.order - b.order)
        const canEditSteps = plan.status === 'draft'
        const canSetReady = plan.status === 'active' && work.activePlanId === plan.planId
        return <article className="twb-work-plan-card" key={plan.planId} tabIndex={focusTarget?.planId===plan.planId?-1:undefined} ref={focusTarget?.planId===plan.planId?focusedPlan:undefined}>
          <div className="twb-work-plan-card-heading">
            <div><strong>计划 v{plan.version}</strong><small>{plan.planId}</small></div>
            <Badge tone={planTone(plan.status)}>{planLabels[plan.status]}</Badge>
          </div>
          <p className="twb-work-plan-goal">{plan.goalSnapshot}</p>
          <div className="twb-work-plan-criteria"><strong>验收条件</strong><ul>{plan.acceptanceCriteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul></div>
          {plan.nonGoals.length > 0 && <p className="twb-muted">不包含：{plan.nonGoals.join('；')}</p>}
          {!readOnly && <div className="twb-work-plan-actions">
            {plan.status === 'draft' && <button disabled={saving || !planSteps.length} onClick={() => void transitionPlan(plan.planId, plan.revision, 'proposed')}>提交审核</button>}
            {plan.status === 'proposed' && <><button disabled={saving} onClick={() => void transitionPlan(plan.planId, plan.revision, 'accepted')}>批准计划</button><button disabled={saving} onClick={() => void transitionPlan(plan.planId, plan.revision, 'rejected')}>拒绝</button></>}
            {plan.status === 'accepted' && <><button className="twb-primary" disabled={saving} onClick={() => void transitionPlan(plan.planId, plan.revision, 'active')}>激活计划</button><button disabled={saving} onClick={() => void transitionPlan(plan.planId, plan.revision, 'superseded')}>废弃并替代</button></>}
            {plan.status === 'active' && <><button disabled={saving || !planSteps.every(step => ['succeeded', 'skipped'].includes(step.status))} title="所有步骤成功或跳过后才能完成计划" onClick={() => void transitionPlan(plan.planId, plan.revision, 'completed')}>完成计划</button><button disabled={saving} onClick={() => void transitionPlan(plan.planId, plan.revision, 'superseded')}>废弃并替代</button></>}
          </div>}
          <div className="twb-work-steps-heading"><strong>步骤</strong><span>{planSteps.length} 项 · 修订 v{plan.revision}</span>{canEditSteps && !readOnly && <button disabled={saving} onClick={() => { setStepFormPlanId(stepFormPlanId === plan.planId ? '' : plan.planId); setStepDependencies([]); setStepError('') }}><Plus size={13} />添加步骤</button>}</div>
          {stepError && <div className="twb-alert" role="alert"><strong>步骤操作失败</strong><span>{stepError}</span></div>}
          {stepFormPlanId === plan.planId && canEditSteps && !readOnly && <form className="twb-work-plan-form" onSubmit={event => void createStep(event, plan.planId, plan.revision)}>
            <label><span>步骤标题</span><input required maxLength={200} value={stepTitle} onChange={event => setStepTitle(event.target.value)} /></label>
            <label><span>目标与说明</span><textarea required rows={2} value={stepObjective} onChange={event => setStepObjective(event.target.value)} /></label>
            <label><span>步骤验收条件（每行一条）</span><textarea required rows={2} value={stepCriteria} onChange={event => setStepCriteria(event.target.value)} /></label>
            {!!planSteps.length && <fieldset className="twb-step-dependencies" disabled={saving}>
              <legend>前置步骤</legend>
              <p className="twb-muted">已选 {stepDependencies.length} 项</p>
              <div className="twb-step-dependency-list">
                {planSteps.map(step => <label key={step.stepId}>
                  <input type="checkbox" checked={stepDependencies.includes(step.stepId)} onChange={event => {
                    const checked = event.currentTarget.checked
                    setStepDependencies(current => planSteps.filter(item => item.stepId === step.stepId ? checked : current.includes(item.stepId)).map(item => item.stepId))
                  }} />
                  <span>{step.order}. {step.title} · {stepLabels[step.status]}</span>
                </label>)}
              </div>
            </fieldset>}
            <div className="twb-work-form-actions"><button type="button" disabled={saving} onClick={() => setStepFormPlanId('')}>取消</button><button className="twb-primary" type="submit" disabled={saving || !stepTitle.trim() || !stepObjective.trim() || !parseLines(stepCriteria).length}>{saving ? '正在保存…' : '保存步骤'}</button></div>
          </form>}
          {!planSteps.length ? <p className="twb-muted">尚未添加步骤。</p> : <ol className="twb-work-step-list">{planSteps.map(step => {
            const dependencyTitles = step.dependsOn.map(id => planSteps.find(item => item.stepId === id)?.title || id)
            const targets: StepStatus[] = step.status === 'pending' ? ['blocked', 'canceled', 'skipped'] : step.status === 'ready' ? ['blocked', 'canceled'] : step.status === 'blocked' ? ['canceled'] : []
            const dependenciesReady = step.dependsOn.every(id => planSteps.some(item => item.stepId === id && ['succeeded', 'skipped'].includes(item.status)))
            if (canSetReady && dependenciesReady && ['pending', 'blocked'].includes(step.status)) targets.unshift('ready')
            return <li key={step.stepId}>
              <div className="twb-work-step-heading"><span className="twb-work-step-order">{step.order}</span><div><strong>{step.title}</strong><small>{step.stepId}</small></div><Badge tone={stepTone(step.status)}>{stepLabels[step.status]}</Badge></div>
              <p>{step.objective}</p>
              {dependencyTitles.length > 0 && <small className="twb-muted">依赖：{dependencyTitles.join('、')}</small>}
              {canSetReady && step.dependsOn.length > 0 && !dependenciesReady && <small className="twb-tone-amber">前置步骤尚未成功或跳过，当前不可就绪。</small>}
              <ul className="twb-work-step-criteria">{step.acceptanceCriteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>
              {targets.length > 0 && !readOnly && <div className="twb-work-plan-actions">{targets.map(target => <button key={target} disabled={saving} onClick={() => void transitionStep(plan.planId, plan.revision, step.stepId, step.revision, target)}>{target === 'ready' ? '标记就绪' : target === 'blocked' ? '标记阻塞' : target === 'skipped' ? '跳过' : '取消步骤'}</button>)}</div>}
              {step.statusHistory.length > 0 && <small className="twb-muted">最近记录：{step.statusHistory[step.statusHistory.length - 1].reason}</small>}
            </li>
          })}</ol>}
        </article>
      })}
    </div>
    {work.planDecisions?.length > 0 && <div className="twb-work-plan-decisions"><strong>计划决策记录</strong>{work.planDecisions.slice().reverse().map(decision => <p key={decision.decisionId}><Badge tone={decision.status === 'approved' ? 'green' : decision.status === 'rejected' ? 'red' : 'gray'}>{decision.decisionType === 'plan_acceptance' ? '计划审批' : '计划变更'}</Badge> {decision.rationale} <small>· {decision.decidedBy || decision.requestedBy} · {formatTime(decision.decidedAt || decision.createdAt)}</small></p>)}</div>}
    {(legacyPending || legacyError || legacyPlans.length > 0) && <details className="twb-work-legacy-plans">
      <summary>关联任务单计划（只读 · {legacyPending || legacyError ? '未上报' : legacyPlans.length}）</summary>
      <p className="twb-muted">只读任务单快照，不是 Work 自有计划；共享来源仅作参考。</p>
      <button type="button" disabled={legacyPending} onClick={() => setLegacyReload(value => value + 1)}>重新读取</button>
      {legacyPending ? <p className="twb-muted">正在读取任务单计划…</p> : legacyError ? <p className="twb-tone-amber">任务单计划读取失败：{legacyError}</p> : legacyPlans.map(legacy => <article key={legacy.legacyPlanId}>
        <div><strong>{legacy.title}</strong><Badge tone="gray">任务单 v{legacy.ticketRevision}</Badge><Badge tone="gray">{legacy.matchKind === 'shared_origin' ? '共享来源参考' : legacy.matchKind === 'work_link' || legacy.matchKind === 'ticket_source' ? '直接关联' : '关联来源未上报'}</Badge></div>
        <p className="twb-muted">{legacy.ticketId} · {STATUS_LABEL[legacy.ticketStatus as TicketStatus] ?? '状态未上报'} · 当前阶段 {STAGE_LABEL[legacy.currentStage as StageName] ?? '未上报'} · 任务单修订 {legacy.ticketRevision}</p>
        <p className="twb-muted">阶段记录：{legacy.stages.map(stage => (STAGE_LABEL[stage.name as StageName] ?? stage.name) + '：' + (NODE_STATUS_LABEL[stage.status] ?? '未上报')).join('；') || '无阶段快照'}</p>
        <ol>{legacy.steps.map(step => <li key={step.legacyStepId}><code>{step.legacyStepId}</code> · {step.title} · 计划记录：{PLAN_STATUS_LABEL[step.status ?? ''] ?? '未上报'}{step.status === 'RUNNING' && legacy.ticketStatus === 'PAUSED' ? '（任务单已暂停）' : ''}</li>)}</ol>
        {legacy.acceptance.length > 0 && <ul>{legacy.acceptance.map(item => <li key={item.acId}>{item.text} · {item.status === 'met' ? '已满足' : item.status === 'unmet' ? '未满足' : '待验证'}</li>)}</ul>}
      </article>)}
    </details>}
  </section>
}
