import { isAbsolute, relative } from 'node:path'
import { readSourceRevision, type SourceRevision } from '../../shared/source-revision.ts'
import type { AssignmentRecord, EvalRecord, IsolationRecord, SessionRecord, TicketRecord } from './schema.ts'

/** A released version lease can verify the historical checkout identity without
 * pretending the deleted worktree remains accessible. A fresh task ref must
 * match the captured source exactly; an arbitrary repository with the same SHA
 * or a legacy run against the original checkout is not acceptable. */
export function releasedVersionRunSource(ticket:Pick<TicketRecord,'ticketId'|'projectRoot'|'versionTarget'>, evaluation:EvalRecord|undefined,
  assignment:AssignmentRecord|undefined, session:SessionRecord|undefined, lease:IsolationRecord|undefined,
  registeredSourceRoot:string|undefined, currentCommit:string|undefined):SourceRevision|undefined {
  const recorded=readSourceRevision(evaluation?.formalQuality?.sourceRevision)
  if(!ticket.versionTarget||!recorded||!isAbsolute(recorded.root)||recorded.kind==='directory'||recorded.commit!==currentCommit||!registeredSourceRoot||!isAbsolute(registeredSourceRoot)||
    !evaluation||evaluation.ticketId!==ticket.ticketId||evaluation.gate!=='PASS'||evaluation.formalQuality?.status!=='passed'||evaluation.formalQuality?.source!=='workbench-run'||!evaluation.formalQuality.records.length||evaluation.formalQuality.records.some(row=>row.status!=='passed'||!row.acIds?.length)||(evaluation.formalQuality.sourceCommit&&evaluation.formalQuality.sourceCommit!==recorded.commit)||
    !assignment||assignment.assignmentId!==evaluation.assignmentId||assignment.ticketId!==ticket.ticketId||assignment.status!=='ENDED'||assignment.endReason!=='COMPLETED'||
    !session||session.sessionId!==assignment.currentSessionId||session.assignmentId!==assignment.assignmentId||session.ticketId!==ticket.ticketId||session.status!=='SUCCEEDED'||!session.executionRoot||
    !lease||lease.isolationId!==assignment.isolationId||session.isolationId!==lease.isolationId||lease.assignmentId!==assignment.assignmentId||lease.sessionId!==session.sessionId||lease.ticketId!==ticket.ticketId||
    lease.status!=='released'||lease.stop?.state!=='stop-confirmed'||!lease.releasedAt||lease.mode!=='worktree'||!lease.seedCommit||lease.gitRepository!==ticket.versionTarget.repository||
    !lease.repoRoot||!isAbsolute(lease.repoRoot)||!isAbsolute(lease.executionRoot)||relative(lease.repoRoot,registeredSourceRoot)!==''||relative(lease.projectRoot,ticket.projectRoot)!==''||!lease.worktreePath||relative(lease.worktreePath,lease.executionRoot)!==''||
    relative(session.executionRoot,lease.executionRoot)!==''||relative(recorded.root,lease.executionRoot)!=='')return undefined
  return recorded
}
