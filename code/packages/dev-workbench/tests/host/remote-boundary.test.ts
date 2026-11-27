import { describe, expect, it } from 'vitest'
import { TestWorkbench } from '../../src/host/index.ts'
import { withCallerSession, withRemoteCaller } from '../../src/host/call-session.ts'
import { WorkService } from '../../src/work/service.ts'
import type { WorkRepositoryPort } from '../../src/work/repository.ts'
import type { WorkRecord } from '../../src/work/model.ts'

function host(): TestWorkbench {
  const records = new Map<string, WorkRecord>()
  const repository: WorkRepositoryPort = {
    get: id => records.get(id),
    all: () => [...records.values()],
    findByCreationKeyHash: hash => [...records.values()].find(record => record.creationKeyHash === hash),
    put: async record => { records.set(record.workId, structuredClone(record)) },
    update: async (id, updater) => {
      const current = records.get(id)
      if (!current) throw new Error('missing row')
      const next = updater(structuredClone(current))
      records.set(id, structuredClone(next))
      return next
    },
    delete: async id => { records.delete(id) },
  }
  return Object.assign(Object.create(TestWorkbench.prototype), {
    initialization: Promise.resolve(),
    workService: new WorkService(repository),
  }) as TestWorkbench
}

const createInput = (key: string) => ({ idempotencyKey: key, title: '远程边界', goal: '验证 Agent 不得直调 Remote' })

describe('Workbench Remote 调用边界', () => {
  it('rejects an Agent Session calling a Work Remote directly', async () => {
    const service = host()
    await expect(withRemoteCaller('sa-agent-1', () => service.getWork('missing'))).rejects.toThrow(/不得直接调用 Work Remote getWork/)
    await expect(withRemoteCaller('sa-agent-1', () => service.createWork(createInput('remote-boundary-01'))))
      .rejects.toThrow(/不得直接调用 Work Remote createWork/)
  })

  it('keeps the registered tool bridge working for the same session', async () => {
    const service = host()
    // 这里只验证工具桥未被边界检查误伤；createdBy 的可信来源由 createWork 授权修复单独覆盖。
    const created = await withCallerSession('sa-agent-1', () => service.createWork(createInput('remote-boundary-02')))
    expect(created.work.workId).toBeTruthy()
    expect(await service.getWork(created.work.workId)).not.toBeNull()
  })

  it('keeps the human UI path working without a caller session', async () => {
    const service = host()
    const created = await service.createWork(createInput('remote-boundary-03'))
    expect(created.work.createdBy).toBe('user')
    expect(await service.getWork(created.work.workId)).not.toBeNull()
  })

  it('does not persist anything when the Remote call is rejected', async () => {
    const service = host()
    const rejected = await withRemoteCaller('sa-agent-2', () => service.createWork(createInput('remote-boundary-04')))
      .catch((error: Error) => error)
    expect(rejected).toBeInstanceOf(Error)
    expect(await service.listWorks({})).toEqual([])
  })
})
