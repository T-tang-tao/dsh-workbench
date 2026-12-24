import { describe, expect, it, vi } from 'vitest'
import { readNativeToolAudit } from '../../src/superagent/host/tool-audit.js'

const event=(seq:number,type:string,data:unknown)=>({type:'event',event:{seq,type,data}})
describe('passive native tool audit',()=>{
  it('pins the native cut and pairs calls across backward pages without exposing payloads or call IDs',async()=>{
    const read=vi.fn(async (request: {beforeSeq?:number})=>request.beforeSeq===undefined
      ? {cursor:9,hasMore:true,records:[event(7,'tool/result',{message:{toolCallId:'private-a',isError:true,content:'sensitive result'}}),event(8,'tool/call',{callId:'private-b',name:'read_file',args:{path:'C:/secret.txt'}}),event(9,'tool/result',{message:{toolCallId:'private-b',isError:false}})]}
      : {cursor:9,hasMore:false,records:[event(2,'tool/call',{callId:'private-a',name:'dsh_dev_read'}),event(3,'assistant/message',{text:'secret prompt'})]})
    const result=await readNativeToolAudit('s1',2,read)
    expect(result).toMatchObject({sessionId:'s1',state:'complete',observedCalls:2,metricsCalls:2,rows:[{tool:'dsh_dev_read',callSeq:2,resultSeq:7,outcome:'error'},{tool:'read_file',callSeq:8,resultSeq:9,outcome:'returned'}]})
    expect(read.mock.calls[1]?.[0]).toMatchObject({address:{kind:'session',sessionId:'s1'},throughSeq:9,beforeSeq:7})
    expect(JSON.stringify(result)).not.toMatch(/private-a|private-b|secret|sensitive|prompt/)
  })
  it('marks missing/malformed evidence partial, never promotes it to returned',async()=>{
    const result=await readNativeToolAudit('s2',2,async()=>({cursor:3,hasMore:false,records:[event(2,'tool/call',{callId:'private-a',name:'C:/private/key'}),event(3,'tool/result',{message:{toolCallId:'foreign'}})]}))
    expect(result).toMatchObject({state:'partial',observedCalls:1,rows:[{tool:'未上报',callSeq:2,outcome:'unknown'}]})
    expect(JSON.stringify(result)).not.toContain('C:/private')
  })
  it('reports unavailable native history explicitly rather than false zero completion',async()=>{
    const result=await readNativeToolAudit('premodel',0,async()=>{throw Error('C:/private missing')})
    expect(result).toMatchObject({state:'unavailable',observedCalls:null,rows:[]})
    expect(JSON.stringify(result)).not.toContain('C:/private')
  })
  it('stops at non-progressing pages instead of looping or declaring completeness',async()=>{
    const read=vi.fn(async()=>({cursor:10,hasMore:true,records:[event(8,'tool/call',{callId:'same',name:'read_file'})]}))
    const result=await readNativeToolAudit('s3',1,read)
    expect(result.state).toBe('partial')
    expect(read.mock.calls.length).toBe(2)
  })
})
