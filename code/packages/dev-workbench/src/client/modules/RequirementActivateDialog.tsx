import React, { useEffect, useRef, useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import type { RequirementRow } from '../../shared/api.js'
import { activationCoverageGate } from '../activation.js'
import { requirementTask } from '../requirementTasks.js'
import { Field, type ModuleProps } from '../ui.js'

type Conclusion = 'passed' | 'conditional' | 'returned'

/** 评审结论选项；标签与交给 Agent 的载荷保持一致，避免两处措辞漂移。 */
const CONCLUSIONS: readonly { value: Conclusion; label: string }[] = [
  { value: 'passed', label: '通过（启用为基线需求）' },
  { value: 'conditional', label: '有条件通过（启用并登记遗留项）' },
  { value: 'returned', label: '退回草稿（保持 draft）' },
]

/** 需求评审落盘：工程师给结论，Agent 写评审表、改状态、追加变更记录。 */
export function RequirementActivateDialog({ requirement, onAgent, onClose }: {
  requirement: RequirementRow
  onAgent: ModuleProps['onAgent']
  onClose: () => void
}) {
  const [conclusion, setConclusion] = useState<Conclusion>('passed')
  const [reviewer, setReviewer] = useState('')
  const [notes, setNotes] = useState('')
  // 高风险零覆盖会让质量门禁 FAIL，启用前必须让工程师看见并要求显式确认。
  const [acknowledged, setAcknowledged] = useState(false)
  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    element.current?.querySelector<HTMLElement>('select, textarea, input')?.focus()
    return () => previous?.focus()
  }, [])
  const returned = conclusion === 'returned'
  // 退回不改变需求状态，门禁不受影响，因此只在启用类结论下预检。
  const gate = returned ? null : activationCoverageGate(requirement)
  // 有条件通过与退回必须写清依据或遗留项，否则评审表会留下无法追溯的结论。
  const ready = (conclusion === 'passed' || !!notes.trim()) && !(gate?.blocking && !acknowledged)
  const submit = (): void => {
    if (!ready) return
    onAgent(requirementTask({
      mode: 'activate',
      moduleId: requirement.module || '',
      risk: requirement.risk,
      source: requirement.source,
      requirementIds: [requirement.id],
      reviewConclusion: conclusion,
      reviewer: reviewer.trim(),
      reviewNotes: notes.trim(),
    }))
    onClose()
  }
  return <div className="twb-project-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={element} className="twb-project-dialog twb-req-form" role="dialog" aria-modal="true" aria-label={`评审并启用 ${requirement.id}`} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
      <div className="twb-project-heading"><div><h2><ShieldCheck size={18} />评审并启用</h2><p><code>{requirement.id}</code> {requirement.title || '未命名需求'}：Agent 把结论写进模块 README 评审表并更新需求状态，不改正文与验收标准。</p></div><button aria-label="关闭评审落盘" onClick={onClose}><X size={17} /></button></div>
      <div className="twb-req-fields">
        <Field title="评审结论（必填）"><select aria-label="评审结论" value={conclusion} onChange={event => setConclusion(event.target.value as Conclusion)}>{CONCLUSIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></Field>
        <Field title="评审人（可留空，Agent 记为待确认）"><input aria-label="评审人" value={reviewer} placeholder="姓名或角色" onChange={event => setReviewer(event.target.value)} /></Field>
        <Field title={returned ? '退回依据与需补齐项（必填）' : '评审依据与遗留项（有条件通过时必填）'}><textarea aria-label="评审依据与遗留项" rows={4} value={notes} placeholder="依据：需求评审记录、原型或确认人；遗留项：尚需补齐的正文或验收标准" onChange={event => setNotes(event.target.value)} /></Field>
        <p className="twb-muted">{returned ? '退回后需求保持草稿状态，工作台会记录一条「退回草稿」变更。' : '启用后需求进入基线并计入覆盖率分母，之后改正文需走「发起变更」。'}</p>
        {gate && <div className={`twb-activate-gate${gate.blocking ? ' twb-blocking' : ''}`} role={gate.blocking ? 'alert' : 'note'}>
          <p>{gate.message}</p>
          {gate.blocking && <label><input type="checkbox" aria-label="已知晓高风险零覆盖门禁风险" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />我已确认该风险，仍然交给 Agent 启用</label>}
        </div>}
      </div>
      <div className="twb-project-actions"><button onClick={onClose}>取消</button><button className="twb-primary" disabled={!ready} onClick={submit}>{returned ? '交给 Agent 记录退回' : '交给 Agent 启用'}</button></div>
    </div>
  </div>
}
