import { describe, expect, it } from 'vitest'
import { resolveWorkerEvidence, workSessionDirectory } from '../../src/superagent/client/readonlyEvidence.js'
import type { SuperagentSnapshot } from '../../src/superagent/client/store.js'

const workId = '1f2947de-9650-4a40-af45-97e30b62b12c'
const controllerSessionId = 'sa-work-' + workId
const targetSessionId = 'old-session'
const ticket = { ticketId: 'T1', projectId: 'P', projectRoot: '/project', links: [{kind:'work',id:workId}], revision: 7, title: 'Task' }
const attempt = { assignmentId:'A1', sessionId:targetSessionId, roleLabel:'Development', agentId:'DEV', attempt:1, status:'FAILED' }
const node = { nodeId:'N1', kind:'stage', title:'Development', sessionId:'new-session', summary:'NEW SUMMARY', attempts:[attempt,{...attempt,assignmentId:'A2',sessionId:'new-session',attempt:2,status:'RUNNING'}] }
const report = { reportId:'R1',ticketId:'T1',assignmentId:'A1',sessionId:targetSessionId,summary:'OLD VERIFIED',state:'COMPLETE',evidence:[{acId:'AC-1',kind:'test',locator:'proof.txt',note:'passed'}],deliverables:[],unresolved:[],createdAt:'2026-12-28' }
function snapshot(overrides: Record<string,unknown>={}): SuperagentSnapshot {
  return { projectId:'P',selectedTicketId:'T1',workflow:{project:{id:'P'},tasks:[{ticket,nodes:[node]}]},detail:{ticket,assignments:[{ticketId:'T1',assignmentId:'A1',sessionIds:[targetSessionId],agentId:'DEV',status:'FAILED',expectedOutput:'Expected'}],sessions:[{ticketId:'T1',assignmentId:'A1',sessionId:targetSessionId,status:'FAILED',agentId:'DEV'}],reports:[report,{...report,reportId:'R2',assignmentId:'A2',sessionId:'new-session',summary:'NEW SECRET'}]},...overrides } as unknown as SuperagentSnapshot
}
const read = (s:SuperagentSnapshot) => resolveWorkerEvidence({controllerSessionId,targetSessionId,activeTicketId:'T1',snapshot:s})
describe('read-only evidence is exact to a Work/Ticket/attempt',()=>{
  it('shows only archived matching assignment/session report; never substitutes the latest attempt',()=>{
    const evidence=read(snapshot())
    expect(evidence).toMatchObject({ticketId:'T1',assignmentId:'A1',sessionId:targetSessionId,attempt:1,expectedOutput:'Expected',reports:[{reportId:'R1',summary:'OLD VERIFIED'}]})
    expect(JSON.stringify(evidence)).not.toContain('NEW SECRET')
    expect(JSON.stringify(evidence)).not.toContain('NEW SUMMARY')
  })
  it('does not show stale detail or mismatched scope',()=>{
    const s=snapshot()
    expect(read(snapshot({selectedTicketId:'T2'}))).toBeUndefined()
    expect(read(snapshot({projectId:'Q'}))).toBeUndefined()
    const stale={...s.detail!,ticket:{...s.detail!.ticket,revision:6}}
    expect(read(snapshot({detail:stale}))).toMatchObject({reports:[],availability:'unverified'})
    const foreign={...s.detail!,sessions:[{...s.detail!.sessions[0],ticketId:'T2'}]}
    expect(read(snapshot({detail:foreign}))).toMatchObject({reports:[],availability:'unverified'})
  })
  it('rejects duplicate attempt ownership and controller/foreign session targets',()=>{
    const duplicated={...node,attempts:[...node.attempts,{...attempt,assignmentId:'duplicate'}]}
    expect(read(snapshot({workflow:{project:{id:'P'},tasks:[{ticket,nodes:[duplicated]}]}}))).toBeUndefined()
    expect(resolveWorkerEvidence({controllerSessionId,targetSessionId:controllerSessionId,activeTicketId:'T1',snapshot:snapshot()})).toBeUndefined()
  })
})

it('searches the work execution directory across exact tasks and refuses ambiguous session owners',()=>{
  const one=snapshot()
  const otherTicket={...ticket,ticketId:'T2',title:'Review'}
  const reviewer={...node,nodeId:'N2',sessionId:'review-session',title:'Review',attempts:[{...attempt,sessionId:'review-session',assignmentId:'A3',roleLabel:'Review'}]}
  const foreign={...otherTicket,ticketId:'T3',links:[{kind:'work',id:'other'}]}
  const source={...one,workflow:{project:{id:'P'},tasks:[{ticket,nodes:[node]},{ticket:otherTicket,nodes:[reviewer]},{ticket:foreign,nodes:[{...reviewer,sessionId:'foreign-session',attempts:[]}]}]}} as unknown as SuperagentSnapshot
  expect(workSessionDirectory(controllerSessionId,source,'review')).toMatchObject([{ticketId:'T2',sessionId:'review-session'}])
  expect(workSessionDirectory(controllerSessionId,source,'old-session')).toMatchObject([{ticketId:'T1',attempt:1,status:'FAILED'}])
  expect(workSessionDirectory(controllerSessionId,source,'foreign')).toEqual([])
  const duplicate={...source,workflow:{project:{id:'P'},tasks:[{ticket,nodes:[node]},{ticket:otherTicket,nodes:[{...reviewer,sessionId:targetSessionId,attempts:[]}]}]}} as unknown as SuperagentSnapshot
  expect(workSessionDirectory(controllerSessionId,duplicate,'old-session')).toEqual([])
})
