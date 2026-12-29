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
import { ProjectInitPanel } from '../../src/client/modules/ProjectInitPanel.js'
it('shows a cancelled initialization as a record without inactive draft actions', () => {
  const status = { initId:'i', state:'cancelled', updatedAt:'2026-12-28T12:00:00Z', stages:[], stage:'cancelled' }
  const state = { projectInit:{initId:'i',sessionId:'s',brief:'订单系统',source:'existing',status},loading:[] }
  const store = { subscribe:()=>()=>{},getSnapshot:()=>state }
  const html=renderToStaticMarkup(<ProjectInitPanel immersive store={store as never} services={{} as never} sessionId="s"/>)
  expect(html).toContain('初始化概览')
  expect(html).toContain('订单系统')
  expect(html).toContain('已取消')
  expect(html).toContain('取消时间')
  expect(html).not.toMatch(/确认并初始化|仅继续分析|调整方案|初始化草稿|<textarea/)
})

it('folds the automatic first message and formats the actual conversation without active links',()=>{
  const entries = ['开发工作台 · 项目初始化会话\n初始化编号：init-1\n用户对项目的描述（原始内容）：订单系统',
    '## 检查结果\n**已核对** [示例](https://example.com) token=secretfixture\n- 保留正文'].map((text,i)=>({
    type:'event',event:{type:'user/message',surfaceOp:'append',seq:i+1,data:{id:String(i),source:{kind:'user'},content:[{type:'text',text}]}}
  }))
  const snapshot={entries,hasMore:false}
  const binding={sessionId:'s',eventSource:{subscribe:()=>()=>{},getSnapshot:()=>snapshot}}
  const html=renderToStaticMarkup(<ConversationSlotPanel {...({sessionId:'s',historyBinding:binding,readOnly:true} as any)}/>)
  expect(html).toContain('<summary>初始化请求原文</summary>')
  expect(html).toContain('订单系统')
  expect(html).toContain('<strong>已核对</strong>')
  expect(html).toContain('保留正文')
  expect(html).not.toMatch(/href=|<textarea|<input|secretfixture/)
})
