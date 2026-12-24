import React, { useEffect, useState } from 'react'
import type { RequirementVersion } from '../../shared/api.js'
import type { RequirementDeliveryTrace, RequirementTraceTicket } from '../../superagent/shared/requirement-trace.js'
import type { WorkbenchStore } from '../store.js'
import { value, errorText } from '../api.js'
import { formatTime } from '../ui.js'
import { STATUS_LABEL } from '../../superagent/client/labels.js'
import { ACCEPTANCE_STATUS_LABEL } from './agentCenter/AgentCenterCommon.js'
const VERSION_STATUS:Record<string,string>={active:'当前生效',draft:'草稿',review:'待评审',superseded:'已被替代'}
const PR_STATUS:Record<string,string>={OPEN:'待合并',MERGED:'已合并',CLOSED:'已关闭'}
const RUN_STATUS:Record<string,string>={unverified:'未核验','not-run':'未执行',blocked:'阻塞',failed:'失败',missing:'缺少证据',stale:'证据已过期',passed:'已通过'}

export function requirementTraceVersionLabel(row:RequirementTraceTicket,selected:string):string {
  if(!selected)return '未选定版本'
  if(row.verifiedVersions.some(item=>item.versionId===selected))return '该版本需求登记已核验'
  if(row.verifiedVersions.length)return '有其他版本需求登记，未核验所选版本'
  return '版本归属未核验'
}

export function RequirementTracePanel({store,projectId,requirementId,versions,initiallyOpen=false,onOpenTicket}:{store:WorkbenchStore;projectId:string;requirementId:string;versions:readonly RequirementVersion[];initiallyOpen?:boolean;onOpenTicket:(id:string)=>void}){
  const [open,setOpen]=useState(initiallyOpen)
  const [selected,setSelected]=useState('')
  const [page,setPage]=useState<RequirementDeliveryTrace>()
  const [cursor,setCursor]=useState<string>()
  const [previous,setPrevious]=useState<(string|undefined)[]>([])
  const [attempt,setAttempt]=useState(0)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  useEffect(()=>{
    if(!versions.some(row=>row.requirementVersionId===selected))setSelected(versions.find(row=>row.status==='active')?.requirementVersionId||versions[0]?.requirementVersionId||'')
  },[versions,selected])
  useEffect(()=>{
    if(!open)return
    let live=true
    setPage(undefined);setError('');setLoading(true)
    void value(store.api.requirementDeliveryTrace(projectId,requirementId,cursor,20)).then(result=>{
      if(!live)return
      if(result.projectId!==projectId||result.requirementId!==requirementId||store.getSnapshot().filters.projectId!==projectId){setError('追溯项目范围已变化，请重新打开。');return}
      setPage(result)
    }).catch(cause=>{if(live)setError(errorText(cause))}).finally(()=>{if(live)setLoading(false)})
    return()=>{live=false}
  },[store,projectId,requirementId,open,cursor,attempt])
  function navigate(id:string){if(store.getSnapshot().filters.projectId!==projectId)return;onOpenTicket(id)}
  return <details className="twb-requirement-trace" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>交付追溯（任务、验收、正式测试、PR）</summary>
    {open&&<>
      <label>查看需求版本 <select aria-label="追溯需求版本" value={selected} onChange={event=>setSelected(event.target.value)}>{!versions.length&&<option value="">尚无版本记录</option>}{versions.map(row=><option key={row.requirementVersionId} value={row.requirementVersionId}>{row.requirementVersionId} · {VERSION_STATUS[row.status]||row.status}</option>)}</select></label>
      <p className="twb-muted">需求登记版本证据与任务验收、测试、PR 分开显示；任务关联不等于同一需求版本已交付。</p>
      {loading&&<p role="status">正在读取交付追溯…</p>}
      {error&&<div role="alert"><p>{error}</p><button onClick={()=>setAttempt(v=>v+1)}>重试</button></div>}
      {page&&<>{!!page.assetDiagnosticsCount&&<p className="twb-tone-amber" role="status">当前项目还有 {page.assetDiagnosticsCount} 项资产诊断；下列关联不代表资产校验或交付已通过。</p>}<p>关联任务 {page.total} 项</p>{!page.tickets.length&&<p className="twb-muted">暂无明确关联的任务。</p>}{page.tickets.map(row=><article className="twb-req-version" key={row.ticketId}>
        <div className="twb-inline-actions"><button onClick={()=>navigate(row.ticketId)}>{row.ticketId} · {row.title}</button><span>{STATUS_LABEL[row.status]||row.status}</span></div>
        <p>{requirementTraceVersionLabel(row,selected)}</p>
        {row.verifiedVersions.length>0&&<ul>{row.verifiedVersions.map(receipt=><li key={`${receipt.versionId}:${receipt.evalId}`}><code>{receipt.versionId}</code> · {receipt.evalId} · {formatTime(receipt.recordedAt)}</li>)}</ul>}
        {row.reportedVersions.length>0&&<p className="twb-muted">报告声明版本（非核验）：{row.reportedVersions.join('、')}</p>}
        {!!row.assignmentVersions?.length&&<><p>执行分派固定版本（未等同于运行归档通过）</p>{row.assignmentVersions.map(item=><details key={`${item.assignmentId}:${item.versionId}`} className="twb-identity"><summary>{item.versionId===selected?'所选版本':'其他版本'} · {item.versionId} · {item.assignmentId}</summary><p>分派时间：{formatTime(item.recordedAt)}</p><p>内容指纹 <code>{item.contentHash}</code></p><p>验收标准 {item.acIds.join('、')||'未登记'}</p></details>)}</>}
        <p>任务验收（非所选版本独立证明）</p>{row.acceptance.map(ac=><div key={ac.acId}><code>{ac.acId}</code> {ac.text} · {ACCEPTANCE_STATUS_LABEL[ac.status]||ac.status}</div>)}
        <p>测试记录</p>{row.runs.length?row.runs.map((run,index)=><div key={`${run.reference}:${run.evalId??index}`}><code>{run.reference}</code> · {run.kind==='formal-task'?'正式测试任务':'任务关联运行'} · {RUN_STATUS[run.status]||run.status} · {run.requirementVersion?`${run.requirementVersion.versionId===selected?'所选版本':'历史/其他版本'} ${run.requirementVersion.versionId}（核验 AC ${run.requirementVersion.acIds.join('、')}）`:'版本归属未核验'}{run.acIds.length?` · ${run.acIds.join('、')}`:''}{run.sourceAssignmentId&&<div>复用已核验运行 · 原分派 <code>{run.sourceAssignmentId}</code></div>}{run.sourceCommit&&<div>源码提交 <code>{run.sourceCommit}</code></div>}</div>):<p className="twb-muted">暂无测试记录</p>}
        <p>PR：{row.pullRequest?<>{row.pullRequest.url?<a href={row.pullRequest.url} target="_blank" rel="noreferrer noopener">#{row.pullRequest.number}</a>:<code>#{row.pullRequest.number}</code>} · {row.pullRequest.branch} → {row.pullRequest.base} · {PR_STATUS[row.pullRequest.state||'']||'状态未知'} · {row.pullRequest.versionBinding==='verified'?'含已核验版本测试证据（非整需求交付）':'版本归属未核验'}</>:'暂无记录'}</p>
        {row.pullRequest&&<details className="twb-identity"><summary>PR 源码与合并证据</summary><p>创建时源提交 <code>{row.pullRequest.createdSourceCommit||'未记录'}</code></p><p>创建时基线 <code>{row.pullRequest.createdBaseCommit||'未记录'}</code></p>{row.pullRequest.createdRequirementVersion&&<p>创建时已核验版本 {row.pullRequest.createdRequirementVersion.versionId} · AC {row.pullRequest.createdRequirementVersion.acIds.join('、')}</p>}{row.pullRequest.state==='MERGED'&&<><p>合并时源提交 <code>{row.pullRequest.mergedSourceCommit||'未记录'}</code></p><p>合并时基线 <code>{row.pullRequest.mergedBaseCommit||'未记录'}</code></p>{row.pullRequest.mergedRequirementVersion&&<p>合并时已核验版本 {row.pullRequest.mergedRequirementVersion.versionId} · AC {row.pullRequest.mergedRequirementVersion.acIds.join('、')}</p>}<p>合并提交 <code>{row.pullRequest.mergeCommit||'未记录'}</code></p><p>GitHub 合并人：{row.pullRequest.mergedBy||'未核验'}</p></>}</details>}
      </article>)}<div className="twb-inline-actions"><button disabled={!previous.length} onClick={()=>{setCursor(previous.at(-1));setPrevious(rows=>rows.slice(0,-1))}}>上一页</button><button disabled={!page.nextCursor} onClick={()=>{setPrevious(rows=>[...rows,cursor]);setCursor(page.nextCursor)}}>下一页</button><button onClick={()=>{setPrevious([]);setCursor(undefined);setAttempt(v=>v+1)}}>刷新</button></div></>}
    </>}
  </details>
}
