import React, { useEffect, useRef, useState } from 'react'
import { Bot, Copy, Send, X } from 'lucide-react'
import { buildAgentPrompt, dispatchAgentTask, type AgentContext, type AgentReceipt, type AgentServices } from '../agent.js'
import { errorText } from '../api.js'

export function AgentTask({ context, services, onClose, onAccepted }: { context: AgentContext; services: AgentServices; onClose: () => void; onAccepted: (receipt: AgentReceipt) => void }) {
  const [prompt, setPrompt] = useState(() => buildAgentPrompt(context)); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { const element = dialog.current; const previous = document.activeElement as HTMLElement | null; element?.showModal(); return () => { element?.close(); previous?.focus() } }, [])
  async function send() {
    if (busy || !prompt.trim()) return
    setBusy(true); setError('')
    try { const receipt = await dispatchAgentTask(services, context, prompt); onAccepted(receipt); onClose() }
    catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  return <dialog ref={dialog} className="twb twb-agent-dialog" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="twb-agent-dialog-heading"><div><h2><Bot size={19} />{context.devTasks ? '拆解开发任务' : context.preset === 'requirement-engineer' ? '交给需求 Agent' : '交给测试 Agent'}</h2><p>{context.devTasks ? '基于已采纳方案、版本测试计划与影响分析拆解开发任务；不新增需求与方案。' : context.preset === 'requirement-engineer' ? '整理并保存需求，结果以实际执行和审计状态为准。' : '把当前任务交给测试 Agent，并在对话中继续。'}</p></div><button aria-label="关闭 Agent 任务" disabled={busy} onClick={onClose}><X size={17} /></button></div>
    <div className="twb-agent-context"><span>当前项目</span><code>{context.projectId || '未选择'}</code>{context.moduleId ? <span>模块 {context.moduleId}</span> : null}{context.devTasks ? <span>拆解开发任务</span> : context.mode ? <span>{context.mode === 'create' ? '新建需求' : context.mode === 'refine' ? '完善需求草稿' : '发起评审'}{context.moduleIsNew ? ' · 新建模块' : ''}</span> : null}{context.preset !== 'requirement-engineer' ? <span>环境 · {context.env || '未选环境'}</span> : null}{context.intent ? <span title={context.intent}>意图 · {context.intent.slice(0, 40)}{context.intent.length > 40 ? '…' : ''}</span> : null}{context.duplicateCandidates?.length ? <span className="twb-tone-amber">疑似重复 {context.duplicateCandidates.length} 条</span> : null}</div>
    <details className="twb-agent-prompt"><summary>任务说明（高级）</summary><textarea aria-label="任务说明" value={prompt} disabled={busy} onChange={event => setPrompt(event.target.value)} rows={15} /></details>
    <p className="twb-muted">提交后会打开对话。任务是否完成，以实际执行和产物为准。</p>
    {error && <div className="twb-alert" role="alert"><strong>未能创建对话</strong><span>{error}</span></div>}
    {notice && <p role="status">{notice}</p>}
    <div className="twb-agent-dialog-actions"><button disabled={busy} onClick={() => { void navigator.clipboard.writeText(prompt).then(() => setNotice('任务说明已复制。'), () => setNotice('剪贴板不可用，请展开任务说明后手动复制。')) }}><Copy size={14} />复制任务说明</button><div><button disabled={busy} onClick={onClose}>返回工作台</button><button className="twb-primary" disabled={busy || !prompt.trim()} onClick={() => { void send() }}><Send size={15} />{busy ? '正在创建对话…' : '交给 Agent'}</button></div></div>
  </dialog>
}
