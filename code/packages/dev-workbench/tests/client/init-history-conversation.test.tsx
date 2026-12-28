import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ConversationSlotPanel } from '../../src/superagent/client/ChatTab.js'

it('renders durable history even when the native transcript slot is empty, excluding hidden content and duplicate replay', () => {
 const renderFactorySlot=vi.fn(()=> <textarea data-native-composer/>)
 const renderSlot=vi.fn(()=> null)
 const events=[
  {type:'event',event:{type:'user/message',surfaceOp:'append',seq:1,data:{id:'u1',source:{kind:'user'},content:[{type:'text',text:'recorded question'}]}}},
  {type:'event',event:{type:'user/message',surfaceOp:'append',seq:2,data:{id:'ctx',source:{kind:'system'},content:[{type:'text',text:'internal context'}]}}},
  {type:'event',event:{type:'assistant/message',surfaceOp:'append',seq:3,data:{message:{id:'a1',content:[{type:'text',text:'preserved history'},{type:'reasoning',text:'internal reasoning'},{type:'tool-call',argsRaw:'tool secret'}]}}}},
  {type:'event',event:{type:'assistant/message',surfaceOp:'append',seq:3,data:{message:{id:'a1',content:[{type:'text',text:'preserved history'}]}}}},
  {type:'transient',event:{type:'assistant/live-chunk',seq:4,data:{chunk:{text:'unsaved partial'}}}}
 ]
 const window={entries:events,hasMore:true,revision:1,change:{kind:'replace',entries:events}}
 const binding={sessionId:'init-session',eventSource:{subscribe:()=>()=>{},getSnapshot:()=>window},session:{loadOlder:vi.fn()}} as any
 const props={sessionId:'init-session',useSession:(f:(v:any)=>unknown)=>f({blank:false}),useConversation:(f:(v:any)=>unknown)=>f({activeTargets:new Set()}),useSessions:(f:(v:any)=>unknown)=>f({byId:{}}),renderFactorySlot,renderSlot,readOnly:true,historyBinding:binding}
 const html=renderToStaticMarkup(<ConversationSlotPanel {...props}/>)
 expect(html).toContain('recorded question')
 expect(html.match(/preserved history/g)).toHaveLength(1)
 expect(html).not.toMatch(/data-native-composer|internal context|internal reasoning|tool secret|unsaved partial/)
 expect(html).toContain('加载更早记录')
 expect(renderFactorySlot).not.toHaveBeenCalled()
 expect(binding.session.loadOlder).not.toHaveBeenCalled()
})

import { canComposeProjectInitialization } from '../../src/client/store.js'
import type { ProjectInitProgress } from '../../src/shared/api.js'
it('requires the matching live prepared state or an explicitly newly started session',()=>{
 const base={initId:'current',error:''}
 const state=(value:ProjectInitProgress['state'],initId='current',cancelRequested=false)=>({initId,state:value,cancelRequested} as ProjectInitProgress)
 expect(canComposeProjectInitialization(base)).toBe(false)
 expect(canComposeProjectInitialization({...base,newlyStarted:true})).toBe(true)
 expect(canComposeProjectInitialization({...base,status:state('prepared')})).toBe(true)
 for(const terminal of ['running','completed','failed','cancelled','interrupted'] as const)expect(canComposeProjectInitialization({...base,newlyStarted:true,status:state(terminal)})).toBe(false)
 expect(canComposeProjectInitialization({...base,status:state('prepared','foreign')})).toBe(false)
 expect(canComposeProjectInitialization({...base,status:state('prepared','current',true)})).toBe(false)
 expect(canComposeProjectInitialization({...base,status:state('prepared'),error:'offline'})).toBe(false)
})
