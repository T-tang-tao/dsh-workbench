import { describe, expect, it } from 'vitest'
import type { BoardView, BoardTicketView } from '../../src/superagent/shared/api.js'
import { projectAcceptanceMetrics } from '../../src/client/modules/project-overview-metrics.js'

function row(id: string, status: string, stage = 'delivery', ac: string[] = ['met'], projectId = 'A'): BoardTicketView {
  return { ticket: { ticketId: id, projectId, status, stage, acceptance: ac.map((state,i)=>({acId: String(i),text:'AC',status:state})), priority: 'P1' } } as BoardTicketView
}
const board = (tickets: BoardTicketView[], id = 'A', total = tickets.length): BoardView =>
  ({ project: { id }, stats: {total}, tickets, updatedAt:'2026-12-24T00:00:00Z' } as BoardView)
describe('current project acceptance metrics',()=>{
  it('uses traceable separate buckets without treating completion or cancellation as acceptance',()=>{
    const rows = [row('done','COMPLETED'),row('running','IN_PROGRESS'),row('failed','FAILED'),row('wait','REVIEW'),row('cancel','CANCELLED'),row('empty','COMPLETED','delivery',[]),row('unmet','COMPLETED','delivery',['unmet']),row('design','REVIEW','design'),row('blocked','BLOCKED')]
    const m=projectAcceptanceMetrics(board(rows),'A')!
    expect(m.eligible.map(r=>r.ticket.ticketId)).toEqual(['done','running','failed','wait','unmet','design','blocked'])
    expect(m.accepted.map(r=>r.ticket.ticketId)).toEqual(['done'])
    expect(m.pending.map(r=>r.ticket.ticketId)).toEqual(['wait'])
    expect(m.blocked.map(r=>r.ticket.ticketId)).toEqual(['failed','blocked'])
    expect(m.otherReview.map(r=>r.ticket.ticketId)).toEqual(['design'])
  })
  it('distinguishes empty from wrong project, incomplete, duplicates, and unknown status',()=>{
    expect(projectAcceptanceMetrics(board([]),'A')?.eligible).toEqual([])
    expect(projectAcceptanceMetrics(undefined,'A')).toBeNull()
    expect(projectAcceptanceMetrics(board([],'B'),'A')).toBeNull()
    expect(projectAcceptanceMetrics(board([row('foreign','READY','delivery',['met'],'B')]),'A')).toBeNull()
    expect(projectAcceptanceMetrics(board([row('one','READY')],'A',2),'A')).toBeNull()
    expect(projectAcceptanceMetrics(board([row('one','READY'),row('one','READY')]),'A')).toBeNull()
    expect(projectAcceptanceMetrics(board([row('one','FUTURE')]),'A')).toBeNull()
  })
})
