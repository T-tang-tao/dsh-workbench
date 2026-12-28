import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ConversationSlotPanel } from '../../src/superagent/client/ChatTab.js'

it('renders the history slot only, without constructing the input factory, when initialization is closed', () => {
 const renderFactorySlot=vi.fn(()=> <textarea data-native-composer/>)
 const renderSlot=vi.fn(()=> <article>preserved history</article>)
 // Existing slot data is retained; only its presentation changes.
 const props={sessionId:'init-session',useSession:(f:(v:any)=>unknown)=>f({blank:false}),useConversation:(f:(v:any)=>unknown)=>f({activeTargets:new Set()}),useSessions:(f:(v:any)=>unknown)=>f({byId:{}}),renderFactorySlot,renderSlot,readOnly:true}
 const html=renderToStaticMarkup(<ConversationSlotPanel {...props}/>)
 expect(html).toContain('preserved history')
 expect(html).not.toContain('data-native-composer')
 expect(renderSlot).toHaveBeenCalledWith('conversation.session',{view:'chat'})
 expect(renderFactorySlot).not.toHaveBeenCalled()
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
