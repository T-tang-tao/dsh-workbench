import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TicketView } from '../../src/superagent/shared/api.js'
import { VersionHandoffPanel } from '../../src/client/modules/agentCenter/drawer/VersionHandoffPanel.js'
const ticket={ticketId:'SA-HANDOFF',status:'BLOCKED',revision:2,versionHandoff:{state:'pending',checkpoint:'a'.repeat(40),previousWriter:'old',receivingHost:'new',requestedAt:'2026-12-24T00:00:00Z',previousWriterStoppedByHuman:true}} as TicketView
describe('human handoff form',()=>{
  it('renders a pending receipt and disabled submit until human stop confirmation',()=>{
    const html=renderToStaticMarkup(<VersionHandoffPanel ticket={ticket} readOnly={false} busy={false} onConfirm={()=>{}}/>)
    expect(html).toContain('交接待确认，禁止派发')
    expect(html).toContain('我已确认旧写入者停止')
    expect(html).toMatch(/disabled=""[^>]*>确认远端检查点/)
  })
  it('keeps historical or unsupported handoff read only',()=>{
    for(const props of [{readOnly:true,onConfirm:()=>{}},{readOnly:false,onConfirm:undefined}]){
      const html=renderToStaticMarkup(<VersionHandoffPanel ticket={ticket} busy={false} {...props}/>)
      expect(html).toContain('交接待确认');expect(html).not.toContain('<form')
    }
  })
})
