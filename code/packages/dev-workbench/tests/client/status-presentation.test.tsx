import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { presentStatus, Status } from '../../src/client/ui.js'
import { WorkStatusBadge } from '../../src/client/WorkCenter.js'
import { toneOf } from '../../src/client/modules/agentCenter/AgentCenterCommon.js'
describe('namespaced status presentation',()=>{
  it('distinguishes business completion from process success and formal acceptance',()=>{
    expect(presentStatus('completed','work')).toEqual({label:'已完成',tone:'green'})
    expect(presentStatus('succeeded','execution')).toEqual({label:'执行成功',tone:'blue'})
    expect(presentStatus('PASS','acceptance')).toEqual({label:'已验收',tone:'green'})
    expect(presentStatus('future_state','work')).toEqual({label:'未知状态',tone:'gray'})
    expect(renderToStaticMarkup(<WorkStatusBadge status="completed"/>)).toBe(renderToStaticMarkup(<Status value="completed" namespace="work"/>))
    expect(toneOf('SUCCEEDED')).toBe('blue');expect(toneOf('CANCELLED')).toBe('gray')
  })
  it('keeps waiting and failure separate and unknown states neutral',()=>{
    expect(presentStatus('REVIEW','ticket').tone).toBe('amber')
    expect(presentStatus('FAILED','ticket').tone).toBe('red')
    expect(presentStatus('unknown','execution')).toEqual({label:'未知状态',tone:'gray'})
  })
})
