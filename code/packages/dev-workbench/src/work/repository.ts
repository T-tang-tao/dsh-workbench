import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { WORK_INLINE_RUNS, WORK_INLINE_STATUS_HISTORY, workDomain } from './model.ts'
import type { ArchivedRun, ArchivedStatusHistory, WorkRecord, WorkStatusHistoryEntry, Run } from './model.ts'

export interface WorkRepositoryPort {
  /** 热行：只含内嵌窗口内的 Run 与状态历史。 */
  get(workId: string): WorkRecord | undefined
  /** 热行 + 归档合并；需要完整执行历史的用例走这里。 */
  getWithArchive?(workId: string): WorkRecord | undefined
  all(): WorkRecord[]
  findByCreationKeyHash(hash: string): WorkRecord | undefined
  put(record: WorkRecord): Promise<unknown>
  update(workId: string, updater: (current: WorkRecord) => WorkRecord): Promise<WorkRecord>
  delete(workId: string): Promise<boolean>
  archivedRuns?(workId: string): Run[]
  archivedStatusHistory?(workId: string): WorkStatusHistoryEntry[]
}

export interface WorkCompaction {
  row: WorkRecord
  archivedRuns: Run[]
  archivedHistory: WorkStatusHistoryEntry[]
}

/**
 * 把聚合行压到内嵌窗口内：终态且非最新、未被 Step 验收引用的 Run 与更早的状态历史
 * 让位给归档表。保留被引用的 Run，避免 Step 的 acceptedRunId 指向一条读不到的记录。
 * 返回需要落归档的冷数据，由调用方按需写入，保证「压缩」本身是纯函数、可单测。
 */
export function compactWorkRecord(row: WorkRecord): WorkCompaction {
  const keep = new Set<string>()
  for (const step of row.steps ?? []) if (step.acceptedRunId) keep.add(step.acceptedRunId)
  const runs = row.runs ?? []
  const latestPerStep = new Map<string, string>()
  for (const run of runs) if (run.stepId) latestPerStep.set(run.stepId, run.runId)
  for (const runId of latestPerStep.values()) keep.add(runId)

  const archivedRuns: Run[] = []
  let hotRuns = runs
  if (runs.length > WORK_INLINE_RUNS) {
    const window = runs.slice(-WORK_INLINE_RUNS)
    for (const run of window) keep.add(run.runId)
    hotRuns = []
    for (const run of runs) {
      if (keep.has(run.runId)) hotRuns.push(run)
      else archivedRuns.push(run)
    }
  }

  const history = row.statusHistory ?? []
  const archivedHistory = history.length > WORK_INLINE_STATUS_HISTORY
    ? history.slice(0, history.length - WORK_INLINE_STATUS_HISTORY)
    : []
  const hotHistory = archivedHistory.length ? history.slice(history.length - WORK_INLINE_STATUS_HISTORY) : history

  return {
    row: archivedRuns.length || archivedHistory.length
      ? { ...row, runs: hotRuns, statusHistory: hotHistory }
      : row,
    archivedRuns,
    archivedHistory,
  }
}

/** Persistence adapter for the dedicated Work domain; it never reads or writes SuperAgent Tickets. */
export class WorkRepository implements WorkRepositoryPort {
  constructor(private readonly domain: Domain<typeof workDomain>) {}

  private get table(): KvTable<string, WorkRecord> {
    return this.domain.table('works')
  }

  private get runTable(): KvTable<string, ArchivedRun> {
    return this.domain.table('work_runs')
  }

  private get historyTable(): KvTable<string, ArchivedStatusHistory> {
    return this.domain.table('work_status_history')
  }

  get(workId: string): WorkRecord | undefined {
    return this.table.get(workId)
  }

  getWithArchive(workId: string): WorkRecord | undefined {
    const row = this.table.get(workId)
    if (!row) return undefined
    const archivedRuns = this.archivedRuns(workId)
    const archivedHistory = this.archivedStatusHistory(workId)
    if (!archivedRuns.length && !archivedHistory.length) return row
    // 归档行按写入顺序追加，与内嵌窗口拼接后仍是原来的追加顺序。
    return {
      ...row,
      runs: [...archivedRuns, ...(row.runs ?? [])],
      statusHistory: [...archivedHistory, ...(row.statusHistory ?? [])],
    }
  }

  all(): WorkRecord[] {
    return [...this.table.entries()].map(([, record]) => record)
  }

  findByCreationKeyHash(hash: string): WorkRecord | undefined {
    return this.all().find(record => record.creationKeyHash === hash)
  }

  async put(record: WorkRecord): Promise<unknown> {
    const compaction = compactWorkRecord(record)
    await this.archive(record.workId, compaction)
    return this.table.put(record.workId, compaction.row)
  }

  update(workId: string, updater: (current: WorkRecord) => WorkRecord): Promise<WorkRecord> {
    // KvTable.update applies the compare-and-swap callback against the current stored row.
    // 回调用完整视图执行（归档先并回），落盘前再压回内嵌窗口。
    let compacted: WorkCompaction | undefined
    let next: WorkRecord | undefined
    return this.table.update(workId, current => {
      const logical = this.getWithArchive(workId) ?? current
      next = updater(logical)
      compacted = compactWorkRecord(next)
      return compacted.row
    }).then(async stored => {
      if (compacted) await this.archive(workId, compacted)
      return next ?? stored
    })
  }

  async delete(workId: string): Promise<boolean> {
    await this.purgeArchive(workId)
    return this.table.delete(workId)
  }

  archivedRuns(workId: string): Run[] {
    const prefix = `${workId}/`
    return [...this.runTable.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, row]) => row.run)
  }

  archivedStatusHistory(workId: string): WorkStatusHistoryEntry[] {
    const prefix = `${workId}/`
    return [...this.historyTable.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, row]) => row.entry)
  }

  private async archive(workId: string, compaction: WorkCompaction): Promise<void> {
    for (const run of compaction.archivedRuns) {
      await this.runTable.put(`${workId}/${run.runId}`, { workId, run })
    }
    for (const entry of compaction.archivedHistory) {
      await this.historyTable.put(`${workId}/${entry.eventId}`, { workId, entry })
    }
  }

  private async purgeArchive(workId: string): Promise<void> {
    const prefix = `${workId}/`
    for (const [key] of [...this.runTable.entries()]) if (key.startsWith(prefix)) await this.runTable.delete(key)
    for (const [key] of [...this.historyTable.entries()]) if (key.startsWith(prefix)) await this.historyTable.delete(key)
  }
}
