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
  /** 归档表里出现过的 Work id，供启动核对只扫有归档的 Work。 */
  archivedWorkIds?(): string[]
  /** 启动恢复：消掉崩溃窗口留下的重复与孤儿，返回修复后的一致性结果。 */
  reconcile?(workId: string): Promise<WorkArchiveCheck>
}

export interface WorkCompaction {
  row: WorkRecord
  archivedRuns: Run[]
  archivedHistory: WorkStatusHistoryEntry[]
}

/** 归档一致性检查结果：崩溃窗口只会留下重复，不会留下缺口。 */
export interface WorkArchiveCheck {
  workId: string
  /** 归档里已有、热行里还留着的重复 Run（“归档写完、热行没切换”之间崩溃的痕迹）。 */
  duplicatedRuns: string[]
  /** 同上，状态历史。 */
  duplicatedHistory: string[]
  /** 热行已不存在，但归档里还留着这个 Work 的冷数据（删除中断后待回收的孤儿）。 */
  orphaned: boolean
  clean: boolean
}

/** CAS 期间的内部信号：归档已写好，但热行被别人改过，需要按新版本重算。 */
class ArchiveRaceError extends Error {}

/** 归档与热行切换之间最多重试的次数；超过就让调用方看到冲突，而不是无限自旋。 */
const ARCHIVE_WRITE_ATTEMPTS = 5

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

/**
 * 归档写入协议（不丢、不重）：
 *
 * 1. 归档条目以 `workId/runId`、`workId/eventId` 为键，重复写入天然幂等，所以「重放」永远安全；
 * 2. **先写归档并回读校验，再切换热行**：只要热行还没丢掉冷数据，归档写失败最多是白跑一次，
 *    历史仍完整地留在热行里；反过来（先切热行）一旦中途失败，被移出窗口的 Run 就永久消失；
 * 3. 崩溃若发生在「归档写完、热行未切」之间，只会留下**重复**（同一 Run 既在归档又在热行），
 *    合并读取按 id 去重；{@link WorkRepository.reconcile} 在启动时重压一遍热行即可消掉重复。
 */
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
    // 归档按写入顺序追加，拼在内嵌窗口前面仍是原来的追加顺序。
    // 崩溃窗口里同一 Run 可能两边都有：以热行为准去重，保证“不重”，也不会因为重复写入而翻倍。
    const hotRunIds = new Set((row.runs ?? []).map(run => run.runId))
    const hotHistoryIds = new Set((row.statusHistory ?? []).map(entry => entry.eventId))
    return {
      ...row,
      runs: [...archivedRuns.filter(run => !hotRunIds.has(run.runId)), ...(row.runs ?? [])],
      statusHistory: [
        ...archivedHistory.filter(entry => !hotHistoryIds.has(entry.eventId)),
        ...(row.statusHistory ?? []),
      ],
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
    // 先归档、后落热行：顺序反了，一旦热行写入后归档失败，被压缩掉的 Run 就再也找不回来。
    await this.writeArchive(record.workId, compaction)
    return this.table.put(record.workId, compaction.row)
  }

  async update(workId: string, updater: (current: WorkRecord) => WorkRecord): Promise<WorkRecord> {
    for (let attempt = 1; ; attempt += 1) {
      const logical = this.getWithArchive(workId)
      if (!logical) throw new Error(`Work ${workId} 的热行不存在，无法更新`)
      // updater 必须是纯函数：CAS 冲突时整段会按新版本重放一次。
      const next = updater(logical)
      const compaction = compactWorkRecord(next)
      // 阶段一：先把这一版算出来的冷数据幂等写进归档，并回读确认。
      await this.writeArchive(workId, compaction)
      try {
        // 阶段二：CAS 切换热行。存档期间被别人改过就整段重来，绝不覆盖别人的新版本。
        await this.table.update(workId, current => {
          if (current.revision !== logical.revision) throw new ArchiveRaceError('work row changed while archiving')
          return compaction.row
        })
        return next
      } catch (error) {
        if (error instanceof ArchiveRaceError && attempt < ARCHIVE_WRITE_ATTEMPTS) continue
        throw error
      }
    }
  }

  async delete(workId: string): Promise<boolean> {
    // 顺序与写入相反：先摘掉热行，再清归档。
    // 反过来（先清归档）一旦删热行失败，Work 还在但历史已经被抹掉；这个顺序最坏只是留下孤儿归档，
    // 重跑一次 delete（或启动时的 reconcile）就能收干净，且整个过程可重入。
    const removed = await this.table.delete(workId)
    await this.purgeArchive(workId)
    return removed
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

  /** 归档表里出现过的 Work id，用于启动时只核对真正有归档的 Work，而不是全表扫一遍。 */
  archivedWorkIds(): string[] {
    const ids = new Set<string>()
    for (const [key] of this.runTable.entries()) ids.add(key.split('/')[0])
    for (const [key] of this.historyTable.entries()) ids.add(key.split('/')[0])
    return [...ids]
  }

  /** 只读核对：热行里是否还留着归档里已有的条目，或删除中断后留下的孤儿归档。 */
  check(workId: string): WorkArchiveCheck {
    const row = this.table.get(workId)
    const archivedRuns = this.archivedRuns(workId)
    const archivedHistory = this.archivedStatusHistory(workId)
    if (!row) {
      const orphaned = archivedRuns.length > 0 || archivedHistory.length > 0
      return { workId, duplicatedRuns: [], duplicatedHistory: [], orphaned, clean: !orphaned }
    }
    const archivedRunIds = new Set(archivedRuns.map(run => run.runId))
    const archivedHistoryIds = new Set(archivedHistory.map(entry => entry.eventId))
    const duplicatedRuns = (row.runs ?? []).map(run => run.runId).filter(runId => archivedRunIds.has(runId))
    const duplicatedHistory = (row.statusHistory ?? []).map(entry => entry.eventId).filter(eventId => archivedHistoryIds.has(eventId))
    return {
      workId,
      duplicatedRuns,
      duplicatedHistory,
      orphaned: false,
      clean: duplicatedRuns.length === 0 && duplicatedHistory.length === 0,
    }
  }

  /**
   * 启动恢复：把每个留有归档的 Work 重压一遍。重复的条目被挤出热行，孤儿归档被回收，
   * 已经一致的行不改动。任一步失败都只影响这个 Work，调用方按 Work 粒度隔离错误。
   */
  async reconcile(workId: string): Promise<WorkArchiveCheck> {
    const before = this.check(workId)
    if (before.clean) return before
    if (before.orphaned) {
      await this.purgeArchive(workId)
      return this.check(workId)
    }
    const logical = this.getWithArchive(workId)
    if (!logical) return this.check(workId)
    const compaction = compactWorkRecord(logical)
    await this.writeArchive(workId, compaction)
    await this.table.put(workId, compaction.row)
    return this.check(workId)
  }

  /**
   * 幂等写归档 + 回读校验。逐条写不会构成事务，但键是确定的、写入是覆盖式的：
   * 半途失败只是「还差几条没写」，热行仍然持有全部冷数据，下一次写入会补齐。
   * 回读是关键的一步——它把「以为写成功」变成「确认可读」，之后才允许热行丢掉这批数据。
   */
  private async writeArchive(workId: string, compaction: WorkCompaction): Promise<void> {
    const runKeys: string[] = []
    for (const run of compaction.archivedRuns) {
      const key = `${workId}/${run.runId}`
      await this.runTable.put(key, { workId, run })
      runKeys.push(key)
    }
    const historyKeys: string[] = []
    for (const entry of compaction.archivedHistory) {
      const key = `${workId}/${entry.eventId}`
      await this.historyTable.put(key, { workId, entry })
      historyKeys.push(key)
    }
    for (const key of runKeys) {
      if (!this.runTable.get(key)) throw new Error(`Run 归档写入后回读失败：${key}`)
    }
    for (const key of historyKeys) {
      if (!this.historyTable.get(key)) throw new Error(`状态历史归档写入后回读失败：${key}`)
    }
  }

  private async purgeArchive(workId: string): Promise<void> {
    const prefix = `${workId}/`
    for (const [key] of [...this.runTable.entries()]) if (key.startsWith(prefix)) await this.runTable.delete(key)
    for (const [key] of [...this.historyTable.entries()]) if (key.startsWith(prefix)) await this.historyTable.delete(key)
  }
}
