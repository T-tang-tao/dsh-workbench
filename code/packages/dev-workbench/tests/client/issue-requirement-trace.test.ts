import { describe, expect, it } from 'vitest'
import type { FeedbackRow, RequirementRow } from '../../src/shared/api.js'
import { filterFeedback, filterRequirements, githubIssueUrl, linkedFeedback } from '../../src/client/projections.js'
const base={query:'',module:'',status:'',priority:''}
const req=(id:string):RequirementRow=>({id,title:'same title',description:'',module:'',risk:'medium',status:'active',source:'',caseIds:[],acceptanceCriteria:[]})
const feedback=(id:string,linkedRequirementId:string,externalKey?:string):FeedbackRow=>({id,title:'same description',description:'',module:'',severity:'medium',status:'converted',source:'',linkedRequirementId,created:'',externalKey})
describe('external Issue to requirement trace navigation',()=>{
  it('finds canonical external key and exact requirement reference',()=>{
    const rows=[feedback('F-1','REQ-1','github:owner/repo#42'),feedback('F-10','REQ-10','github:owner/repo#43')]
    expect(filterFeedback(rows,{...base,query:'github:owner/repo#42'})).toEqual([rows[0]])
    expect(linkedFeedback(rows,'REQ-1')).toEqual([rows[0]])
    expect(filterFeedback(rows,{...base,query:'REQ-1'})).toContain(rows[0])
    expect(filterFeedback(rows,{...base,query:'F-1'})).toEqual([rows[0]])
  })
  it('an exact navigation target never disappears behind 30 partial ID results',()=>{
    const target=req('REQ-1'), rows=[...Array.from({length:40},(_,i)=>req('REQ-1'+i)),target]
    expect(filterRequirements(rows,{...base,query:target.id})).toEqual([target])
  })
  it('creates links only for an explicit canonical GitHub issue ID',()=>{
    expect(githubIssueUrl('github:owner/repo#42')).toBe('https://github.com/owner/repo/issues/42')
    for(const raw of ['https://external.invalid/a','github:owner/repo#0','github:owner/repo#1?x=2','github:../repo#5','github:owner/..#5','github:owner/repo#42\nhttps://x.invalid'])expect(githubIssueUrl(raw)).toBeUndefined()
  })
})
