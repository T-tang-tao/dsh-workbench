import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AgentRecords } from '../../src/client/modules/AgentRecords.js'
import { recordedTickets, recordedSessions } from '../../src/client/modules/agentCenter/SuperagentExecutionRecords.js'
import type { RunCenterView, TicketDetailView } from '../../src/superagent/shared/api.js'
import { WorkbenchStore } from '../../src/client/store.js'
import type { AgentServices } from '../../src/client/agent.js'
import type { ModuleProps } from '../../src/client/ui.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { TaskView } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })

const task = (taskId: string, createdAt: string, status: string, sessionId?: string): TaskView => ({
  taskId, runId: 'run-' + taskId, projectId: 'demo', env: 'test', suite: 'api', status, createdAt, finishedAt: '',
  outputDir: 'out', workspaceRoot: 'C:/workspace', archiveComplete: true, effectivePass: status === 'completed',
  message: '', exitCode: 0, command: { executable: 'python', argv: [], cwd: 'C:/workspace/demo', display: 'pytest' },
  ...(sessionId ? { sessionId } : {}),
})

async function fixture(tasks: TaskView[]) {
  const openSession = vi.fn()
  const store = new WorkbenchStore({
    workspace: () => ok({ configured: true, workspaceRoot: 'C:/workspace', pythonExecutable: 'python', runtimeRoot: 'runtime', message: '', projects: [{ id: 'demo', path: 'C:/workspace/demo', name: '示例' }] }),
    project: () => ok({ project: { id: 'demo', path: 'C:/workspace/demo', name: '示例' }, environments: [{ id: 'test', address: 'localhost' }], cases: [], defaultEnv: 'test', defaultSuite: 'all', defaultLevel: 'all', defaultReport: 'json' }),
    tasks: () => ok(tasks),
  } as unknown as WorkbenchRemote)
  await store.loadWorkspace()
  await store.loadTasks()
  const services = { uiWorkspace: { openSession } } as unknown as AgentServices
  const props: ModuleProps = { store, state: store.getSnapshot(), navigate: () => {}, onAgent: () => {}, services }
  return { store, props, openSession }
}

describe('agent execution records', () => {
  it('distinguishes SuperAgent execution history from the empty formal-test ledger', async () => {
    const { props } = await fixture([])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, { ...props, services: { ...props.services!, agentCenter: {} } as unknown as AgentServices }))
    expect(html).toContain('SuperAgent 执行记录')
    expect(html).toContain('正式测试 Agent 任务')
    expect(html).not.toContain('工作区尚无 Agent 任务记录')
  })

  it('groups only actual assignments and refuses cross-project run-center responses', () => {
    const runs = [
      { projectId: 'demo', ticketId: 'ticket', assignmentId: 'first', ticketStatus: 'PAUSED' },
      { projectId: 'demo', ticketId: 'ticket', assignmentId: 'first', ticketStatus: 'PAUSED' },
      { projectId: 'demo', ticketId: 'ticket', assignmentId: 'second', ticketStatus: 'PAUSED' },
      { projectId: 'demo', ticketId: 'never-dispatched' },
    ]
    const view = { project: { id: 'demo' }, runs } as unknown as RunCenterView
    expect(recordedTickets(view, 'demo').map(item=>[item.ticketId,item.runs.length])).toEqual([['ticket',2]])
    expect(()=>recordedTickets(view,'other')).toThrow()
    expect(()=>recordedTickets({ ...view,runs:[{ ...view.runs[0], projectId:'other' }] }, 'demo')).toThrow()
  })

  it('keeps old attempts under their assignment, without fabricating missing tool evidence', () => {
    const detail = { ticket: { ticketId: 'ticket', projectId: 'demo' }, assignments: [{ticketId:'ticket',assignmentId:'a',stage:'requirements'}], sessions:[
      {ticketId:'ticket',assignmentId:'a',sessionId:'old',status:'FAILED',startedAt:'2026-12-23T00:00:00Z'},
      {ticketId:'ticket',assignmentId:'a',sessionId:'new',status:'INTERRUPTED',startedAt:'2026-12-24T00:00:00Z',toolEvidence:[]},
      {ticketId:'ticket',assignmentId:'a',sessionId:'old',status:'FAILED',startedAt:'2026-12-23T00:00:00Z'},
    ] } as unknown as TicketDetailView
    const rows = recordedSessions(detail,'demo','ticket')
    expect(rows.map(row=>[row.session.sessionId,row.session.status,row.session.toolEvidence?.length])).toEqual([['new','INTERRUPTED',0],['old','FAILED',undefined]])
    expect(()=>recordedSessions(detail,'other','ticket')).toThrow()
    expect(()=>recordedSessions({...detail,sessions:[{...detail.sessions[0],assignmentId:'unlinked'}]},'demo','ticket')).toThrow()
  })

  it('lists the workbench task ledger with status and effective pass', async () => {
    const { props } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'completed'), task('bbbbbbbb-2', '2026-10-25T10:00:00', 'cancelled')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('Agent 任务 (2)')
    expect(html).toContain('aaaaaaaa')
    expect(html).toContain('run-aaaaaaaa-1')
    expect(html).toContain('有效通过')
    expect(html).toContain('取消或中断不代表通过')
  })

  it('only offers stopping for tasks the workbench still runs', async () => {
    const { props } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'running')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('停止')
    expect(html).toContain('有 1 个任务正在处理')
  })

  it('never renders a host session list, because archiving hides those sessions anyway', async () => {
    const { props } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'completed')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).not.toContain('最近对话')
    expect(html).not.toContain('宿主会话')
  })

  it('offers opening the session only for records that carry one', async () => {
    const { props, openSession } = await fixture([task('aaaaaaaa-1', '2026-10-26T10:00:00', 'completed', 'session-1'), task('bbbbbbbb-2', '2026-10-25T10:00:00', 'completed')])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect((html.match(/>打开会话</g) || []).length).toBe(1)
    expect(openSession).not.toHaveBeenCalled()
  })

  it('states the empty ledger instead of implying history exists', async () => {
    const { props } = await fixture([])
    const html = renderToStaticMarkup(React.createElement(AgentRecords, props))
    expect(html).toContain('工作区尚无 Agent 任务记录')
    expect(html).not.toContain('最近对话')
  })
})
