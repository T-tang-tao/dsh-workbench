import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { workDomain } from './model.ts'
import type { WorkRecord } from './model.ts'

export interface WorkRepositoryPort {
  get(workId: string): WorkRecord | undefined
  all(): WorkRecord[]
  findByCreationKeyHash(hash: string): WorkRecord | undefined
  put(record: WorkRecord): Promise<unknown>
  update(workId: string, updater: (current: WorkRecord) => WorkRecord): Promise<WorkRecord>
  delete(workId: string): Promise<boolean>
}

/** Persistence adapter for the dedicated Work domain; it never reads or writes SuperAgent Tickets. */
export class WorkRepository implements WorkRepositoryPort {
  constructor(private readonly domain: Domain<typeof workDomain>) {}

  private get table(): KvTable<string, WorkRecord> {
    return this.domain.table('works')
  }

  get(workId: string): WorkRecord | undefined {
    return this.table.get(workId)
  }

  all(): WorkRecord[] {
    return [...this.table.entries()].map(([, record]) => record)
  }

  findByCreationKeyHash(hash: string): WorkRecord | undefined {
    return this.all().find(record => record.creationKeyHash === hash)
  }

  put(record: WorkRecord): Promise<unknown> {
    return this.table.put(record.workId, record)
  }

  update(workId: string, updater: (current: WorkRecord) => WorkRecord): Promise<WorkRecord> {
    // KvTable.update applies the compare-and-swap callback against the current stored row.
    return this.table.update(workId, updater)
  }

  delete(workId: string): Promise<boolean> {
    return this.table.delete(workId)
  }
}
