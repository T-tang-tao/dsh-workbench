import React, { useState } from 'react'
import type { TicketView, VersionHandoffInput } from '../../../../superagent/shared/api.js'
import { Facts } from '../AgentCenterCommon.js'
import { formatTime } from '../../../ui.js'

/** Human attestation is not remote host telemetry. Confirm records only a
 * checkpoint and never starts a worker. All eligibility is rechecked on Host. */
export function VersionHandoffPanel({ticket,readOnly,busy,onConfirm}:{
  ticket: TicketView; readOnly: boolean; busy: boolean
  onConfirm?: (input:VersionHandoffInput)=>void
}) {
  const prior=ticket.versionHandoff
  const [checkpoint,setCheckpoint]=useState(prior?.checkpoint??'')
  const [previousWriter,setPreviousWriter]=useState(prior?.previousWriter??'')
  const [receivingHost,setReceivingHost]=useState(prior?.receivingHost??'')
  const [stopped,setStopped]=useState(false)
  const [replace,setReplace]=useState(false)
  const canEdit=!readOnly && !!onConfirm && ['READY','BLOCKED','PAUSED'].includes(ticket.status)
  const changed=prior?.state==='pending' && (checkpoint.trim()!==prior.checkpoint || previousWriter.trim()!==prior.previousWriter || receivingHost.trim()!==prior.receivingHost)
  const valid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(checkpoint.trim()) && !!previousWriter.trim() && !!receivingHost.trim() &&
    previousWriter.trim()!==receivingHost.trim() && stopped && (!changed||replace)
  return <div className="twb-ac-version-handoff">
    {prior && <div role="status">
      <strong>{prior.state==='confirmed'?'交接检查点已确认':'交接待确认，禁止派发'}</strong>
      <Facts items={[
        {label:'远端检查点',value:<code title={prior.checkpoint}>{prior.checkpoint.slice(0,12)}</code>},
        {label:'旧写入者（人工确认停止）',value:prior.previousWriter},
        {label:'接手身份',value:prior.receivingHost},
        {label:'接收 Host',value:prior.hostEpoch?<code title={prior.hostEpoch}>{prior.hostEpoch.slice(0,12)}</code>:'未记录'},
        {label:'回执时间',value:formatTime(prior.confirmedAt||prior.requestedAt)}
      ]}/>
      {prior.state==='confirmed'&&<p className="twb-ac-muted">仅确认检查点，尚未启动任务；接手时 Host 会再次核对远端。</p>}
    </div>}
    {canEdit && <details open={prior?.state==='pending'||undefined}>
      <summary>跨设备交接</summary>
      <p className="twb-ac-muted">确认旧设备已停止写入，再核对远端任务分支的完整提交 SHA。不自动启动、不切换原工作区，也不推送远端。</p>
      <form className="twb-ac-handoff-form" onSubmit={event=>{
        event.preventDefault()
        if(!valid||busy||!onConfirm)return
        onConfirm({ticketId:ticket.ticketId,expectedRevision:ticket.revision,checkpoint:checkpoint.trim(),previousWriter:previousWriter.trim(),
          receivingHost:receivingHost.trim(),previousWriterStopped:true,...(changed?{replacePending:true}:{})})
      }}>
        <label>远端检查点 SHA<input aria-label="远端检查点 SHA" maxLength={64} value={checkpoint} disabled={busy} onChange={e=>{setCheckpoint(e.target.value);setReplace(false)}} required/></label>
        <label>旧写入者<input aria-label="旧写入者" value={previousWriter} maxLength={256} disabled={busy} onChange={e=>{setPreviousWriter(e.target.value);setStopped(false);setReplace(false)}} required/></label>
        <label>接手身份<input aria-label="接手身份" value={receivingHost} maxLength={256} disabled={busy} onChange={e=>{setReceivingHost(e.target.value);setReplace(false)}} required/></label>
        <label className="twb-ac-handoff-check"><input type="checkbox" checked={stopped} disabled={busy} onChange={e=>setStopped(e.target.checked)}/>我已确认旧写入者停止，不会继续提交或推送。</label>
        {changed&&<label className="twb-ac-handoff-check"><input type="checkbox" checked={replace} disabled={busy} onChange={e=>setReplace(e.target.checked)}/>明确替换上一未完成的交接检查点或接手身份。</label>}
        <button type="submit" className="twb-primary" disabled={!valid||busy}>{busy?'处理中…':'确认远端检查点'}</button>
      </form>
    </details>}
  </div>
}
