import { describe, expect, it } from 'vitest'
import type { DeliverableRecord, ReportRecord, SessionRecord } from '../../src/superagent/host/schema.js'
import { projectDeliverables } from '../../src/superagent/host/views.js'

const delivered=(id:string,assignmentId='a'):DeliverableRecord=>({deliverableId:id,ticketId:'t',assignmentId,name:id,kind:'text',version:1,createdAt:'at'})
const session=(id:string,assignmentId='a')=>({sessionId:id,ticketId:'t',assignmentId}) as SessionRecord
const receipt=(id:string,sessionId:string,artifacts:DeliverableRecord[],complete=true)=>({reportId:id,ticketId:'t',assignmentId:'a',sessionId,receipt:{complete,artifacts}}) as unknown as ReportRecord

describe('report deliverable provenance',()=>{
  it('uses the applied receipt and exact session, not shared assignment, to attribute delivery',()=>{
    const old=delivered('old'),revised=delivered('revised'),unbound=delivered('legacy')
    const projected=projectDeliverables([old,revised,unbound],[receipt('r1','s1',[old]),receipt('r2','s2',[revised])],[session('s1'),session('s2')])
    expect(projected).toEqual([{...old,sourceReportId:'r1',sourceSessionId:'s1'},{...revised,sourceReportId:'r2',sourceSessionId:'s2'},unbound])
  })
  it('does not invent provenance for pending, ambiguous, cross-assignment or wrong-version receipts',()=>{
    const pending=delivered('pending'),dup=delivered('dup'),foreign=delivered('foreign'),version=delivered('version')
    const reports=[receipt('r1','s1',[pending],false),receipt('r2','s1',[dup]),receipt('r3','s2',[dup]),receipt('r4','s3',[foreign]),receipt('r5','s1',[{...version,version:2}])]
    expect(projectDeliverables([pending,dup,foreign,version],reports,[session('s1'),session('s2'),session('s3','other')])).toEqual([pending,dup,foreign,version])
  })
})

