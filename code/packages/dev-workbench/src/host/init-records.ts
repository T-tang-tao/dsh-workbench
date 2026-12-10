/**
 * 初始化任务账：与测试运行任务分域存储，页面并列展示。
 *
 * 每次 execute 一个新 attempt 一条记录；运行期间不占测试运行执行槽。
 */
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const initRecordSchema = z.object({
  recordId: z.string(),
  initId: z.string(),
  attempt: z.number(),
  projectId: z.string(),
  projectName: z.string(),
  projectRoot: z.string(),
  workspaceRoot: z.string(),
  state: z.enum(['starting', 'running', 'completed', 'failed', 'cancelled', 'interrupted']),
  stage: z.string(),
  startedAt: z.string(),
  finishedAt: z.string(),
  error: z.string(),
  sessionId: z.string(),
})

export type InitRecord = z.infer<typeof initRecordSchema>

export const initRecordsDomain = defineDomain({
  name: 'dev_workbench_project_init_records',
  version: 1,
  tables: { records: domainTable(initRecordSchema) },
})

export interface InitRecordStore {
  entries(): Iterable<[string, InitRecord]>
  get(key: string): InitRecord | undefined
  put(key: string, value: InitRecord): Promise<unknown>
}

const LIMIT = 200

export class InitRecords {
  constructor(private readonly store: InitRecordStore) {}

  async put(record: InitRecord): Promise<void> {
    await this.store.put(record.recordId, record)
  }

  list(): InitRecord[] {
    return [...this.store.entries()]
      .map(([, value]) => value)
      // Historical v1 records retained preparation as attempt zero. They are not executions.
      .filter(record => record.attempt > 0)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, LIMIT)
  }

  /** 宿主启动对账：心跳过期的 running/starting 记录标 interrupted。 */
  async reconcile(lookup: (record: InitRecord) => Promise<string>): Promise<void> {
    for (const record of this.list().filter(item => item.state === 'running' || item.state === 'starting')) {
      const next = await lookup(record)
      if (next === 'interrupted') {
        await this.put({
          ...record,
          state: 'interrupted',
          finishedAt: new Date().toISOString(),
          error: record.error || '宿主重启时初始化未完成',
        })
      }
    }
  }
}
