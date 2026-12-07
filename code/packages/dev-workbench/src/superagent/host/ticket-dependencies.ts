import type { TicketRecord } from './schema.ts'

type DependencyTicket = Pick<TicketRecord, 'ticketId' | 'projectId' | 'dependsOn'>
type Lookup = (id: string) => Pick<TicketRecord, 'projectId' | 'status'> | undefined

/** New tickets may only reference already existing tickets in the same project. */
export function normalizeTicketDependencies(input: unknown, projectId: string, lookup: Lookup): string[] {
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > 32 || input.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('前置 Ticket 必须是最多 32 个非空 ID')
  }
  const ids = input.map((id: string) => id.trim())
  if (new Set(ids).size !== ids.length) throw new Error('前置 Ticket ID 不能重复')
  for (const id of ids) {
    if (lookup(id)?.projectId !== projectId) throw new Error(`前置 Ticket 不存在或不属于当前项目：${id}`)
  }
  return ids
}

export function assertTicketDependenciesCompleted(ticket: DependencyTicket, lookup: Lookup): void {
  for (const id of ticket.dependsOn) {
    const dependency = id === ticket.ticketId ? undefined : lookup(id)
    if (!dependency || dependency.projectId !== ticket.projectId) {
      throw new Error(`前置 Ticket 不存在或不属于当前项目：${id}`)
    }
    if (dependency.status !== 'COMPLETED') {
      throw new Error(`前置 Ticket ${id} 尚未完成（${dependency.status}）`)
    }
  }
}
