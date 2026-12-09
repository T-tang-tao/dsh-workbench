import React, { useRef, useState } from 'react'
import type { WorkScenarioDraft } from '../superagent/shared/api.js'
import { STAGE_LABEL } from '../superagent/client/labels.js'
import { scenarioRegistry } from '../scenarios/builtins.js'
import type { SuperagentWorkControl } from './agent.js'
import { errorText } from './api.js'

const sceneLabel = (id: string) => scenarioRegistry.get(id)?.label ?? id

export function WorkScenarioConfirmation({ workId, service, onCreated }: {
  workId: string; service: SuperagentWorkControl; onCreated: () => void
}) {
  const [draft, setDraft] = useState<WorkScenarioDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const pending = useRef(false)

  async function act(confirm: boolean) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (confirm && draft && service.confirmScenarioDraft) {
        const ticket = await service.confirmScenarioDraft(workId, draft.draftId)
        setDraft(undefined)
        setNotice('已创建任务单 ' + ticket.ticketId)
        onCreated()
      } else if (service.scenarioDraft) {
        setDraft(undefined)
        const result = await service.scenarioDraft(workId)
        if (result) setDraft(result)
        else setNotice('当前没有待确认的场景草稿。')
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <section className="twb-work-detail-description" aria-label="场景草稿确认">
    <div className="twb-inline-actions"><button type="button" disabled={busy} onClick={() => { void act(false) }}>
      读取待确认场景草稿
    </button></div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {draft && <>
      <h3>{draft.title}</h3>
      <p>{draft.goal}</p>
      <p>执行项目 · {draft.projectId}</p>
      <p>涉及场景 · {draft.preview.requiredScenarioIds.map(sceneLabel).join('、')}</p>
      <ul className="twb-plain-list">{draft.preview.diagnostics.filter(item => item.severity !== 'info')
        .map((item, index) => <li key={index}>{item.message}</li>)}</ul>
      {draft.acceptance.length > 0 && <><h4>验收条件</h4>
        <ul className="twb-plain-list">{draft.acceptance.map((text, index) => <li key={index}>{text}</li>)}</ul></>}
      <h4>计划步骤</h4>
      <ol className="twb-plain-list">{draft.preview.steps?.map(step => <li key={step.stepId}>
        {step.title} · {STAGE_LABEL[step.stage]} · {step.scenarioIds.map(sceneLabel).join('、')} · {step.agentId}
        {draft.instructions.filter(item => item.stepId === step.stepId).map(item => <details key={item.stepId}>
          <summary>步骤说明</summary><p className="twb-preserve">{item.text}</p>
          {!!item.dependsOn?.length && <p>前置 · {item.dependsOn.map(id => draft.preview.steps?.find(step => step.stepId === id)?.title ?? id).join('、')}</p>}
        </details>)}
      </li>)}</ol>
      <button className="twb-primary" type="button" disabled={busy} onClick={() => { void act(true) }}>确认此草稿并建单</button>
    </>}
  </section>
}
