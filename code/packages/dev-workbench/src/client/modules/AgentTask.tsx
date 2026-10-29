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
  return <dialog ref={dialog} className="twb twb-agent-dialog" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}><div className="twb-agent-dialog-heading"><div><h2><Bot size={19} />{context.preset === 'requirement-engineer' ? '交给需求 Agent' : '交给测试 Agent'}</h2><p>{context.preset === 'requirement-engineer' ? '真实创建需求分析师会话；提交后由 Agent 按需求写作规范落盘并要求审计通过。' : '真实创建测试工程师会话，将本次上下文和任务提交给 Agent。'}</p></div><button aria-label="关闭 Agent 任务" disabled={busy} onClick={onClose}><X size={17} /></button></div><div className="twb-agent-context"><span>{context.projectId}</span>{context.moduleId ? <span>模块 {context.moduleId}</span> : null}{context.mode ? <span>{context.mode === 'create' ? '新建需求' : context.mode === 'refine' ? '完善 draft 需求' : '发起评审'}{context.moduleIsNew ? ' · 新建模块' : ''}</span> : null}{context.preset !== 'requirement-engineer' ? <span>{context.env || '未选环境'}</span> : null}{context.intent ? <span title={context.intent}>意图 · {context.intent.slice(0, 40)}{context.intent.length > 40 ? '…' : ''}</span> : null}{context.duplicateCandidates?.length ? <span className="twb-tone-amber">疑似重复 {context.duplicateCandidates.length} 条</span> : null}<code>{context.workspaceRoot}</code></div><label className="twb-agent-prompt"><span>任务草稿 · 可检查和编辑</span><textarea autoFocus aria-label="Agent 任务内容" value={prompt} disabled={busy} onChange={event => setPrompt(event.target.value)} rows={15} /></label><p className="twb-muted">点击“交给 Agent”会提交任务并打开原生对话。已接受表示任务进入对话，完成与产物以 Agent 的真实执行为准。</p>{error && <div className="twb-alert" role="alert"><strong>任务未接受</strong><span>{error}</span></div>}{notice && <p role="status">{notice}</p>}<div className="twb-agent-dialog-actions"><button disabled={busy} onClick={() => { void navigator.clipboard.writeText(prompt).then(() => setNotice('任务草稿已复制。'), () => setNotice('剪贴板不可用，请手动选择复制草稿。')) }}><Copy size={14} />复制草稿</button><div><button disabled={busy} onClick={onClose}>返回工作台</button><button className="twb-primary" disabled={busy || !prompt.trim()} onClick={() => { void send() }}><Send size={15} />{busy ? '正在提交原生会话…' : '交给 Agent'}</button></div></div></dialog>
}
