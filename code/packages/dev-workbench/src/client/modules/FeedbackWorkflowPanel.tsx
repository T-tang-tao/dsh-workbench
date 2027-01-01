import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { Bot, Check, Pencil, RefreshCw, Send } from 'lucide-react'
import type { FeedbackWorkflowView } from '../../shared/api.js'
import type { WorkbenchRemote } from '../api.js'
import { errorText, value } from '../api.js'
import { sendSessionMessage, type AgentServices } from '../agent.js'
import type { WorkbenchStore } from '../store.js'

type Stage = 'requirement' | 'proposal' | 'development' | 'functionalCases' | 'verification'
const stages: { id: Stage; label: string }[] = [
  { id: 'requirement', label: '需求' }, { id: 'proposal', label: '方案' },
  { id: 'development', label: '开发' }, { id: 'functionalCases', label: '人工功能用例（可选）' }, { id: 'verification', label: '验证' },
]

export function FeedbackWorkflowPanel({ api, store, services, sessionId }: { api: WorkbenchRemote; store: WorkbenchStore; services: AgentServices; sessionId: string }) {
  const workspaceRoot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot).workspace?.workspaceRoot || ''
  const [workflow, setWorkflow] = useState<FeedbackWorkflowView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Stage | null>(null)
  const [instruction, setInstruction] = useState('')
  const [requirementId, setRequirementId] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!workspaceRoot || !sessionId) return
    let disposed = false
    let reading = false
    const refresh = async () => {
      if (reading || disposed) return
      reading = true
      try {
        const next = await value(api.getFeedbackWorkflow({ workspaceRoot, sessionId }))
        if (!disposed) { setWorkflow(current => !current || !next || next.revision >= current.revision ? next : current); setLoading(false) }
      } catch (failure) { if (!disposed) { setError(errorText(failure)); setLoading(false) } }
      finally { reading = false }
    }
    setWorkflow(null); setLoading(true); void refresh()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 2000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [api, workspaceRoot, sessionId])

  async function message(text: string) {
    setBusy(true); setError('')
    try { await sendSessionMessage(services, sessionId, text); setEditing(null); setInstruction('') }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  async function approve(stage: 'requirement' | 'proposal') {
    if (!workflow) return
    setBusy(true); setError('')
    try {
      const next = await value(api.approveFeedbackWorkflow({ workspaceRoot, projectId: workflow.projectId, feedbackId: workflow.feedbackId, sessionId, expectedRevision: workflow.revision, stage, draftRevision: workflow.stages[stage].draftRevision }))
      setWorkflow(next)
      await sendSessionMessage(services, sessionId, (stage === 'requirement' ? '需求' : '方案') + '草稿第 ' + next.stages[stage].approvedRevision + ' 版已在看板通过。请先读取当前工作流状态，按该版本继续推进；只有用户明确批准的需求版本可以启用，落盘后核对真实资产并更新看板。')
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  async function setCases(functionalCases: boolean) {
    if (!workflow) return
    setBusy(true); setError('')
    try {
      const next = await value(api.setFeedbackWorkflowOptions({ workspaceRoot, projectId: workflow.projectId, feedbackId: workflow.feedbackId, sessionId, expectedRevision: workflow.revision, functionalCases }))
      setWorkflow(next)
      await sendSessionMessage(services, sessionId, functionalCases ? '我选择编写独立功能用例，请按当前看板设置继续。验收点单元测试仍由你编写并执行。' : '我选择不编写独立功能用例，请按当前看板设置继续。验收点单元测试仍由你编写并执行。')
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  async function bindRequirement() {
    if (!workflow || !requirementId.trim()) return
    setBusy(true); setError('')
    try {
      const next = await value(api.bindFeedbackWorkflow({ workspaceRoot, projectId: workflow.projectId, sessionId, workflowId: workflow.workflowId, expectedRevision: workflow.revision, requirementId: requirementId.trim() }))
      setWorkflow(next); setRequirementId('')
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  if (!workspaceRoot) return <div className="twb twb-workflow"><p>工作区尚未加载。</p></div>
  if (loading) return <div className="twb twb-workflow"><p>正在读取推进看板…</p></div>
  if (!workflow) return <div className="twb twb-workflow">{error ? <p role="alert">{error}</p> : <p>此会话没有关联推进流程。</p>}</div>
  return <div className="twb twb-workflow">
    <header><h2>推进看板</h2><p>{[workflow.projectId, workflow.feedbackId, workflow.requirementId].filter(Boolean).join(' · ')}</p></header>
    {error && <div className="twb-alert" role="alert"><strong>操作未完成</strong><span>{error}</span></div>}
    {!workflow.assets.available && <div className="twb-alert" role="alert">资产读取失败：{workflow.assets.error}</div>}
    <div className="twb-workflow-assets"><span>反馈：{workflow.assets.feedback?.status || (workflow.assets.available ? '暂无反馈' : '未读取')}</span><span>需求：{workflow.assets.requirement ? workflow.assets.requirement.id + ' · ' + workflow.assets.requirement.status : workflow.assets.available ? '暂无需求' : '未读取'}</span><span>方案：{workflow.assets.proposals.length} 项</span></div>
    {!workflow.requirementId && <div className="twb-workflow-actions"><input aria-label="关联需求编号" placeholder="已落库的需求编号" value={requirementId} onChange={event => setRequirementId(event.target.value)} /><button disabled={busy || !requirementId.trim()} onClick={() => { void bindRequirement() }}>关联需求</button></div>}
    <label className="twb-workflow-option"><input type="checkbox" checked={workflow.functionalCases} disabled={busy} onChange={event => { void setCases(event.target.checked) }} />编写独立功能用例</label>
    {stages.map(({ id, label }) => {
      const stage = workflow.stages[id]
      const reviewable = id === 'requirement' || id === 'proposal'
      const approved = stage.draftRevision > 0 && stage.approvedRevision === stage.draftRevision
      return <section className="twb-workflow-stage" key={id}>
        <div className="twb-workflow-stage-head"><h3>{label}</h3><span>{!stage.draftRevision ? '待开始' : approved ? '当前版本已通过' : reviewable ? '待审阅' : '进行中'}{stage.draftRevision ? ' · v' + stage.draftRevision : ''}</span></div>
        {(id === 'development' || id === 'functionalCases') && <button disabled={busy || (id === 'functionalCases' && !workflow.functionalCases)} onClick={() => { void message(id === 'development' ? '请独立推进开发，编写并执行验收点单元测试，更新开发和验证状态。人工功能用例是并行的可选工作。' : '请独立设计供人工按步骤执行的功能用例，更新人工功能用例状态；不要阻塞开发。') }}><Send size={14} />{stage.draftRevision ? '继续' : '开始'}</button>}
        {stage.summary && <p>{stage.summary}</p>}
        {stage.draft && <details open={reviewable && !approved}><summary>查看草稿</summary><div className="twb-workflow-draft">{stage.draft}</div></details>}
        {reviewable && !!stage.draftRevision && <div className="twb-workflow-actions">
          <button disabled={busy || approved} onClick={() => { void approve(id as 'requirement' | 'proposal') }}><Check size={14} />通过</button>
          <button disabled={busy} onClick={() => { void message('请审阅看板中' + label + '草稿 v' + stage.draftRevision + '，指出缺口和风险；如需修改请更新草稿，不得代替用户通过。') }}><Bot size={14} />Agent 审阅</button>
          <button disabled={busy} onClick={() => { setEditing(id); setInstruction('') }}><Pencil size={14} />修改</button>
        </div>}
        {editing === id && <div className="twb-workflow-edit"><textarea aria-label={label + '修改意见'} value={instruction} onChange={event => setInstruction(event.target.value)} /><div><button onClick={() => setEditing(null)} disabled={busy}>取消</button><button disabled={busy || !instruction.trim()} onClick={() => { void message('请修改' + label + '草稿 v' + stage.draftRevision + '：' + instruction + '。请更新看板并等待用户审阅。') }}><Send size={14} />发送</button></div></div>}
      </section>
    })}
    <button disabled={busy} onClick={() => { void message('请读取当前反馈流程看板，依据真实资产继续推进；验收点单元测试由你编写并执行，不需要用户审核。') }}><RefreshCw size={14} />交给主控跟进</button>
  </div>
}
