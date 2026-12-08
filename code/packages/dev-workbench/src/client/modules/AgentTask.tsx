import React, { useEffect, useRef, useState } from 'react'
import { Bot, Copy, Send, X } from 'lucide-react'
import { buildAgentPrompt, dispatchHandoff, type AgentContext, type AgentReceipt, type AgentServices } from '../agent.js'
import { errorText } from '../api.js'
import { scenarioRegistry } from '../../scenarios/builtins.js'

/** 弹窗可见文案：按任务意图映射，不能只按 preset 分支，否则方案审阅/产品文档/影响标记都会套用需求文案。 */
export function taskLabels(context: AgentContext): { title: string; subtitle: string; chip: string | null } {
  if (context.handoffMode === 'task') {
    // 需求行「交给主控推进」与 Issue「交给主控转需求」都走任务通道，但交给主控的前提不同：前者是接着已有需求往下推。
    // 两类都不承诺「生成任务卡」：任务卡只出现在 SuperAgent 看板，对话里由主控先给分析结论，建单与启动都要用户确认。
    const continuing = !!context.requirementIds?.length && !context.feedbackId
    return {
      title: context.feedbackId ? '问题转需求' : continuing ? '继续推进需求' : '交给主控 Agent',
      subtitle: continuing
        ? '主控先读该需求的正文、验收标准与当前流程状态，判断下一步是方案、开发、用例还是评审推进，给出结论与建议动作；不会自动建单，也不默认重写需求。'
        : '主控先读现有需求、模块和同类资产并查重，判断该新建、并入现有需求还是只做分析，再给结论；建单与启动执行都要你确认。',
      chip: context.feedbackId ? '问题转需求' : continuing ? '继续推进需求' : '主控分析',
    }
  }
  if (context.documentIntake) return { title: '导入需求文档', subtitle: '先把外部需求文档转换成工作台格式：需求候选、影响模块与基线文档缺口；确认后才保存 Draft。', chip: '需求文档导入' }
  if (context.productCuration) return { title: 'Agent 梳理产品', subtitle: '按模块读取基线文档、代码、README 与需求，先给差异与草稿；确认后才写产品文档。', chip: '产品梳理' }
  if (context.devTasks) return { title: '拆解开发任务', subtitle: '基于已采纳方案、版本测试计划与影响分析拆解开发任务；不新增需求与方案。', chip: '拆解开发任务' }
  // 版本测试计划的「交给 Agent 更新脚本」走的是测试任务，但入参没有 preset；不单列会落到最后的测试默认文案，标题与意图不符。
  if (context.planId) return { title: '更新测试脚本', subtitle: '基于已审阅的版本测试计划与提交差异更新自动化脚本；正式执行仍由工程师手动启动。', chip: '更新测试脚本' }
  if (context.proposal) return { title: '方案审阅', subtitle: '只读审阅方案：判定新增模块还是迭代现有模块，产出实施计划与影响范围；用户确认后才落盘为草稿方案。', chip: '方案审阅' }
  if (context.productDoc) return { title: '交给需求 Agent', subtitle: '梳理或撰写产品文档：遵守 12 章固定骨架与 A/B/C 权限三表，第一轮只给草稿与缺口清单。', chip: null }
  if (context.moduleAction) {
    const chip = context.moduleAction === 'add-submodule' ? '新增子模块' : context.moduleAction === 'rename' ? '重命名模块' : '调整模块顺序'
    return { title: '模块维护', subtitle: '只改模块结构：新增子模块、重命名或调整顺序；先给出迁移方案，用户确认后再改文件，保留需求 ID 与 active 正文。', chip }
  }
  if (context.preset === 'development-engineer') {
    return { title: '交给开发 Agent', subtitle: '为需求制定开发计划，确认后归档并实现；计划归档或会话创建不等于开发完成。', chip: context.requirementIds?.length ? '需求开发' : null }
  }
  if (context.preset === 'requirement-engineer') {
    const chip = context.mode === 'create' ? '新建需求'
      : context.mode === 'refine' ? '完善需求草稿'
      : context.mode === 'review' ? '发起评审'
      : null
    return { title: '交给需求 Agent', subtitle: '整理并保存需求，结果以实际执行和审计状态为准。', chip: chip ? chip + (context.moduleIsNew ? ' · 新建模块' : '') : null }
  }
  return { title: '交给测试 Agent', subtitle: '把当前任务交给测试 Agent，并在对话中继续。', chip: null }
}

/** 只有测试/执行类交接才显示环境；需求、开发、方案、产品文档与模块维护都不带执行环境。 */
export function showsEnvironment(context: AgentContext): boolean {
  if (context.devTasks || context.proposal || context.productDoc || context.productCuration || context.documentIntake || context.moduleAction) return false
  return !context.preset || context.preset === 'dev-workbench'
}

export function AgentTask({ context, services, onClose, onAccepted }: { context: AgentContext; services: AgentServices; onClose: () => void; onAccepted: (receipt: AgentReceipt) => void }) {
  const [prompt, setPrompt] = useState(() => buildAgentPrompt(context)); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { const element = dialog.current; const previous = document.activeElement as HTMLElement | null; element?.showModal(); return () => { element?.close(); previous?.focus() } }, [])
  async function send() {
    if (busy || !prompt.trim()) return
    setBusy(true); setError('')
    try { const receipt = await dispatchHandoff(services, context, prompt); onAccepted(receipt); onClose() }
    catch (failure) { setError(errorText(failure)) } finally { setBusy(false) }
  }
  const labels = taskLabels(context)
  const taskMode = context.handoffMode === 'task'
  const sourceScenario = context.scenarioId ? scenarioRegistry.get(context.scenarioId) : undefined
  return <dialog ref={dialog} className="twb twb-agent-dialog" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div className="twb-agent-dialog-heading"><div><h2><Bot size={19} />{labels.title}</h2><p>{labels.subtitle}</p></div><button aria-label="关闭 Agent 任务" disabled={busy} onClick={onClose}><X size={17} /></button></div>
    <div className="twb-agent-context"><span>当前项目</span><code>{context.projectId || '未选择'}</code>{sourceScenario && <span>来源 · {sourceScenario.label}</span>}{context.moduleId ? <span>模块 {context.moduleId}</span> : null}{labels.chip ? <span>{labels.chip}</span> : null}{context.feedbackId && context.title ? <span title={context.title}>问题 {context.feedbackId} · {context.title.slice(0, 40)}{context.title.length > 40 ? '…' : ''}</span> : null}{showsEnvironment(context) ? <span>环境 · {context.env || '未选环境'}</span> : null}{context.intent ? <span title={context.intent}>{context.proposal ? '方案依据' : context.feedbackId ? '问题描述' : '意图'} · {context.intent.slice(0, 40)}{context.intent.length > 40 ? '…' : ''}</span> : null}{context.duplicateCandidates?.length ? <span className="twb-tone-amber">疑似重复 {context.duplicateCandidates.length} 条</span> : null}</div>
    <details className="twb-agent-prompt"><summary>任务说明（高级）</summary><textarea aria-label="任务说明" value={prompt} disabled={busy} onChange={event => setPrompt(event.target.value)} rows={15} /></details>
    <p className="twb-muted">{taskMode ? '提交后会打开该项目的主控会话并进入分析；对话里不出现任务卡，建单与启动执行都要你确认。' : '提交后会打开对话。任务是否完成，以实际执行和产物为准。'}</p>
    {error && <div className="twb-alert" role="alert"><strong>未能创建对话</strong><span>{error}</span></div>}
    {notice && <p role="status">{notice}</p>}
    <div className="twb-agent-dialog-actions"><button disabled={busy} onClick={() => { void navigator.clipboard.writeText(prompt).then(() => setNotice('任务说明已复制。'), () => setNotice('剪贴板不可用，请展开任务说明后手动复制。')) }}><Copy size={14} />复制任务说明</button><div><button disabled={busy} onClick={onClose}>返回工作台</button><button className="twb-primary" disabled={busy || !prompt.trim()} onClick={() => { void send() }}><Send size={15} />{busy ? (taskMode ? '正在打开主控…' : '正在创建对话…') : (taskMode ? '交给主控' : '交给 Agent')}</button></div></div>
  </dialog>
}
