import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BoardView } from '../../src/superagent/shared/api.js'
import { CurrentProjectOverview } from '../../src/client/modules/CurrentProjectOverview.js'

const action=()=>{}
const empty: BoardView={project:{id:'A'},stats:{total:0},tickets:[],updatedAt:'2026-12-24T00:00:00Z'} as BoardView
describe('current project overview rendering',()=>{
  it('opens on pending deliveries when nothing is blocked and counts accepted tasks only', () => {
    const board = { ...empty, stats: { total: 1 }, tickets: [{ ticket: {
      projectId: 'A', ticketId: 'T-1', title: '巡检提醒', status: 'REVIEW', stage: 'delivery',
      acceptance: [{ status: 'met' }], priority: 'P1',
    } }] } as unknown as BoardView
    const html = renderToStaticMarkup(<CurrentProjectOverview projectId="A" name="巡检" board={board} loading={false} readError={false} onOpen={action}/>)
    expect(html).toContain('待验收明细')
    expect(html).toContain('aria-label="查看任务：巡检提醒"')
    expect(html).toContain('验收标准 1 / 1 项达标')
    expect(html).toContain('已验收 / 纳入验收：0 / 1')
  })
  it('shows unknown owner/date and zero without a fake completion percentage',()=>{
    const html=renderToStaticMarkup(<CurrentProjectOverview projectId="A" name="Project A" board={empty} loading={false} readError={false} onOpen={action}/>)
    expect(html).toContain('Project A'); expect(html).toContain('负责人：未设置'); expect(html).toContain('目标交付日：未设置')
    expect(html).toContain('纳入验收</span><strong>0'); expect(html).not.toContain('已验收 / 纳入验收：'); expect(html).not.toContain('%')
  })
  it('shows the authoritative read time if an empty board has no mutation timestamp',()=>{
    const html=renderToStaticMarkup(<CurrentProjectOverview projectId="A" name="Project A" board={{...empty,updatedAt:''}} checkedAt="2026-12-24T00:00:00Z" loading={false} readError={false} onOpen={action}/>)
    expect(html).toContain('数据读取')
    expect(html).toContain('不含尚未建单的工作')
    expect(html).not.toContain('任务更新 —')
  })
  it('does not render previous project or stale metrics during load or error',()=>{
    const render=(loading:boolean,readError:boolean)=>renderToStaticMarkup(<CurrentProjectOverview projectId="B" name="Project B" board={empty} loading={loading} readError={readError} onOpen={action}/>)
    expect(render(true,false)).toContain('正在读取项目任务')
    expect(render(false,true)).toContain('任务数据读取失败')
    expect(render(false,false)).toContain('暂无完整可核对')
    expect(render(false,true)).not.toContain('纳入验收</span>')
    expect(render(true,false)).not.toContain('Project A')
  })
  it('hides an otherwise valid same-project snapshot while a refresh is in flight',()=>{
    const html=renderToStaticMarkup(<CurrentProjectOverview projectId="A" name="Project A" board={empty} loading={true} readError={false} onOpen={action}/>)
    expect(html).toContain('正在读取项目任务…')
    expect(html).not.toContain('twb-project-metrics')
    expect(html).not.toContain('任务更新')
  })

})
