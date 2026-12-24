import { expect, it } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { releasedVersionRunSource } from '../../src/superagent/host/version-formal-source.ts'
import type { AssignmentRecord, EvalRecord, IsolationRecord, SessionRecord, TicketRecord } from '../../src/superagent/host/schema.ts'

it('revalidates only a confirmed released version worktree with exact assignment, repository and current task commit',()=>{
  const projectRoot=join(tmpdir(),'fixture-assets'),repoRoot=join(tmpdir(),'fixture-source'),executionRoot=join(tmpdir(),'fixture-lease'),commit='a'.repeat(40)
  const ticket={ticketId:'T',projectRoot,versionTarget:{repository:'fixture/repo'}} as TicketRecord
  const assignment={assignmentId:'A',ticketId:'T',currentSessionId:'S',isolationId:'I',status:'ENDED',endReason:'COMPLETED'} as AssignmentRecord
  const session={sessionId:'S',ticketId:'T',assignmentId:'A',isolationId:'I',status:'SUCCEEDED',executionRoot} as SessionRecord
  const lease={isolationId:'I',ticketId:'T',assignmentId:'A',sessionId:'S',projectRoot,repoRoot,executionRoot,worktreePath:executionRoot,seedCommit:commit,gitRepository:'fixture/repo',mode:'worktree',status:'released',releasedAt:'x',stop:{state:'stop-confirmed'}} as IsolationRecord
  const evaluation={ticketId:'T',assignmentId:'A',gate:'PASS',formalQuality:{source:'workbench-run',status:'passed',records:[{locator:'run:fixture',status:'passed',acIds:['AC-1']}],sourceRevision:{root:executionRoot,commit}}} as EvalRecord
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,lease,repoRoot,commit)).toEqual({root:executionRoot,commit})
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,lease,repoRoot,'b'.repeat(40))).toBeUndefined()
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,{...lease,gitRepository:'fixture/other'},repoRoot,commit)).toBeUndefined()
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,{...lease,status:'leased'},repoRoot,commit)).toBeUndefined()
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,{...lease,stop:undefined},repoRoot,commit)).toBeUndefined()
  expect(releasedVersionRunSource(ticket,evaluation,assignment,{...session,assignmentId:'old'},lease,repoRoot,commit)).toBeUndefined()
  expect(releasedVersionRunSource(ticket,evaluation,assignment,session,lease,join(tmpdir(),'other-source'),commit)).toBeUndefined()
  expect(releasedVersionRunSource(ticket,{...evaluation,formalQuality:{...evaluation.formalQuality!,sourceRevision:{root:repoRoot,commit}}},assignment,session,lease,repoRoot,commit)).toBeUndefined()
})
